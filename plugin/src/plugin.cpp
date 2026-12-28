#include "plugin.h"
#include "pluginInfo.h"

#include <atomic>
#include <chrono>
#include <condition_variable>
#include <format>
#include <mutex>
#include <stop_token>

#include "aimpHelper.h"
#include "apiMessages.h"
#include "apiPlayer.h"
#include "mainThreadRunner.h"

#include "webApi/accessController.h"
#include "webApi/connectionsController.h"
#include "webApi/eventsController.h"
#include "webApi/coversController.h"
#include "webApi/playerController.h"
#include "webApi/filesController.h"
#include "webApi/playlistsController.h"
#include "webApi/settingsController.h"
#include "webApi/queueController.h"
#include "webApi/searchController.h"
#include "webApi/timerController.h"
#include "webApi/effectsController.h"
#include "webApi/itemsController.h"

namespace
{
	// Whether the plugin is made for the system it runs on: Windows 10 or later. A Linux too old for it cannot load it.
	bool IsSupportedSystem()
	{
#ifdef _WIN32
		// Not GetVersionEx: it tells the version the player's manifest names, Windows 8 for a player that names none.
		using RtlGetVersionFunction = LONG(WINAPI *)(OSVERSIONINFOW *);
		const auto rtlGetVersion = reinterpret_cast<RtlGetVersionFunction>(GetProcAddress(GetModuleHandleW(L"ntdll.dll"), "RtlGetVersion"));
		OSVERSIONINFOW version = {sizeof(version)};
		return rtlGetVersion && rtlGetVersion(&version) == 0 && version.dwMajorVersion >= 10;
#else
		return true;
#endif
	}

	// How often the requests and the sessions are looked at for those that grew too old.
	constexpr std::chrono::seconds RequestSweepInterval{30};

	// A line in the player's own notification, on its thread.
	void ShowNotification(IAIMPCore *core, const std::string &text)
	{
		IAIMPServiceMessageDispatcher *dispatcher = nullptr;
		if (Failed(core->QueryInterface(IID_IAIMPServiceMessageDispatcher, reinterpret_cast<void **>(&dispatcher))) || !dispatcher)
			return;
		if (IAIMPString *s = StringToIAIMPString(core, text))
		{
			dispatcher->Send(AIMP_MSG_CMD_SHOW_NOTIFICATION, 0, s->GetData());
			s->Release();
		}
		dispatcher->Release();
	}

	bool HasService(IAIMPCore *core, REFIID iid)
	{
		IUnknown *service = nullptr;
		if (Failed(core->QueryInterface(iid, reinterpret_cast<void **>(&service))) || !service)
			return false;
		service->Release();
		return true;
	}
}

PChar WINAPI AIMPPlugin::InfoGet(INT32 Index)
{
	switch (Index)
	{
	case AIMP_PLUGIN_INFO_NAME:
		return const_cast<PChar>(TEXT(PLUGIN_NAME));
	case AIMP_PLUGIN_INFO_AUTHOR:
		return const_cast<PChar>(TEXT(PLUGIN_AUTHOR));
	case AIMP_PLUGIN_INFO_SHORT_DESCRIPTION:
		return const_cast<PChar>(TEXT(PLUGIN_DESCRIPTION));
	default:
		return nullptr;
	}
}

DWORD WINAPI AIMPPlugin::InfoGetCategories()
{
	return AIMP_PLUGIN_CATEGORY_ADDONS;
}

HRESULT WINAPI AIMPPlugin::Initialize(IAIMPCore *Core)
{
	if (!IsSupportedSystem() ||
		!player::IsSupportedPlayer(Core) ||
		!HasService(Core, IID_IAIMPServicePlayer) ||
		!HasService(Core, IID_IAIMPServicePlaylistManager) ||
		!HasService(Core, IID_IAIMPServiceMessageDispatcher) ||
		!HasService(Core, IID_IAIMPServiceThreads) ||
		!HasService(Core, IID_IAIMPServicePlayerEqualizer) ||
		!HasService(Core, IID_IAIMPServicePlayerEqualizerPresets))
		return E_FAIL;

	FCore = Core;
	FFeatures = player::DetectPlayerFeatures(Core);
	FSettings.Set(Settings::Load(Core));
	FAccess.SetRules(FSettings.Get().Rules());
	if (!FAccess.LoadSessions(LoadStoredSessions(Core)))
		PostToMainThread(Core, [core = Core]
						 { ShowNotification(core, Localize(core, "AIMPRemoteControlMessages\\SessionsUnreadable",
														 "Remote Control: the list of connected devices could not be read in full. Some devices have to be allowed again.")); });
	FNetworkWatcher.SetExcludedInterfaces(FSettings.Get().Network.ExcludedInterfaces);
	FHostNames = std::make_unique<OwnHostNames>();
	FOptionsFrame = new OptionsFrame(Core, FFeatures, FListenerStatus, *FHostNames, FUpdates, FAccess, [this](const Settings &s)
									 {
		FSettings.Set(s);
		FOldApp.ApplySettings(s);
		// Before the streams are told, which ask the rules what their devices may do.
		FAccess.SetRules(s.Rules());
		if (FNotifier)
			FNotifier->Update();
		FStateEvents.Notify(StateUpdateEvents::Settings);
		FUpdates.SetAutomatic(s.Updates.Check);
		FNetworkWatcher.SetExcludedInterfaces(s.Network.ExcludedInterfaces);
		FMdnsAnnouncer.Refresh(); });
	FOptionsFrame->AddRef();

	if (Failed(Core->RegisterExtension(IID_IAIMPServiceOptionsDialog, FOptionsFrame)))
	{
		FOptionsFrame->Release();
		FOptionsFrame = nullptr;
		return E_FAIL;
	}
	// The tasks hold the page: they may run after Finalize has let it go.
	FOptionsFrame->AddRef();
	const std::shared_ptr<OptionsFrame> page(FOptionsFrame, [](OptionsFrame *f)
											 { f->Release(); });
	FNotifier = std::make_shared<AccessNotifier>(Core, FAccess, [page]
												 { page->OpenConnections(); });
	// The handlers run on the thread of the change, a worker of the server as a rule; what shows the change runs
	// on the player's. A task holds what it uses: it may run after Finalize has let the plugin go.
	FAccess.OnSessionsChange([this, core = Core, page]
							 {
		// The streams tell their devices what they may do now.
		FStateEvents.Notify(StateUpdateEvents::Settings);
		FStateEvents.Notify(StateUpdateEvents::Connections);
		std::lock_guard order(FSessionSaveOrder);
		PostToMainThread(core, [core, page, sessions = FAccess.StoredSessions()]
						 {
			SaveStoredSessions(core, sessions);
			page->ShowConnections(); }); });
	// One task waits at a time, however fast the requests come: anyone in the network may make them.
	FAccess.OnRequestsChange([this, core = Core, page, notifier = FNotifier, waiting = std::make_shared<std::atomic<bool>>(false)]
							 {
		FStateEvents.Notify(StateUpdateEvents::Connections);
		if (waiting->exchange(true))
			return;
		PostToMainThread(core, [page, notifier, waiting]
						 {
			waiting->store(false);
			page->ShowConnections();
			notifier->Update(); }); });
	FRequestSweep = std::jthread([this](std::stop_token stop)
								 {
		std::mutex mutex;
		std::condition_variable_any wake;
		std::unique_lock lock(mutex);
		while (!wake.wait_for(lock, stop, RequestSweepInterval, [&]
							  { return stop.stop_requested(); }))
			FAccess.Sweep(); });
	FListenerStatus.OnChange([core = Core, page]
						   { PostToMainThread(core, [page]
											  { page->ShowTakenAddresses(); }); });
	FHostNames->OnChange([core = Core, page]
						 { PostToMainThread(core, [page]
											{ page->ShowHostNames(); }); });
	FUpdates.OnChange([core = Core, page, &events = FStateEvents]
					  {
		events.Notify(StateUpdateEvents::About);
		PostToMainThread(core, [page]
						 { page->ShowUpdateStatus(); }); });
	FUpdates.Start(Core, FSettings.Get().Updates.Check);
	
	FStateEvents.Start(Core, FFeatures);
	FCoverIndex = std::make_unique<webapi::CoverIndex>(Core);
	FSleepTimer.Start(Core, FStateEvents);
	FOldApp.Start(Core, FFeatures, FSettings, FStateEvents, FSleepTimer, FNetworkWatcher);

	std::vector<std::unique_ptr<IApiController>> commands;
	commands.push_back(FOldApp.Routes());
	commands.push_back(std::make_unique<webapi::PlaylistsController>(Core, FFeatures, FStateEvents, FSettings));
	commands.push_back(std::make_unique<webapi::FilesController>(Core));
	commands.push_back(std::make_unique<webapi::SettingsController>());
	commands.push_back(std::make_unique<webapi::QueueController>(Core, FFeatures, FStateEvents));
	commands.push_back(std::make_unique<webapi::SearchController>(Core, FFeatures, FStateEvents));
	commands.push_back(std::make_unique<webapi::PlayerController>(Core, FFeatures, FStateEvents, *FCoverIndex));
	commands.push_back(std::make_unique<webapi::CoversController>(Core, FStateEvents, *FCoverIndex));
	commands.push_back(std::make_unique<webapi::TimerController>(FSleepTimer));
	commands.push_back(std::make_unique<webapi::EffectsController>(Core, FFeatures, FStateEvents));
	commands.push_back(std::make_unique<webapi::ItemsController>(Core, FFeatures, FStateEvents));
	commands.push_back(std::make_unique<webapi::AccessController>(FAccess));
	commands.push_back(std::make_unique<webapi::ConnectionsController>(FAccess));
	commands.push_back(std::make_unique<webapi::EventsController>(Core, FFeatures, FStateEvents, *FCoverIndex, FSettings, FSleepTimer, FUpdates, FAccess));
	FRemoteControlServer = std::make_unique<AIMPRemoteControlServer>(std::move(commands), FAccess, *FHostNames, FNetworkWatcher, FListenerStatus,
		[core = FCore](const std::string &keyPath)
		{
			return RunOnMainThread(core, [&]
								   { return Localize(core, keyPath, keyPath); });
		});
	FRemoteControlServer->OnBindFailure([core = FCore](const std::string &address, unsigned short port)
		{
			PostToMainThread(core, [core, endpoint = address + ":" + std::to_string(port)]
							 {
				const std::string text = std::vformat(
					Localize(core, "AIMPRemoteControlMessages\\PortInUse",
							 "Remote Control: cannot listen on {0} - the port is in use by another program"),
					std::make_format_args(endpoint));
				ShowNotification(core, text); }); });
	FRemoteControlServer->Start();
	FMdnsAnnouncer.Start(FNetworkWatcher, FListenerStatus, FSettings, AIMPRemoteControlServer::DefaultPort);
	FNetworkWatcher.Start();
	return S_OK;
}

HRESULT WINAPI AIMPPlugin::Finalize()
{
	if (FRequestSweep.joinable())
	{
		FRequestSweep.request_stop();
		FRequestSweep.join();
	}
	if (FNotifier)
		FNotifier->Stop();
	FUpdates.Stop();
	FNetworkWatcher.Stop();
	FListenerStatus.OnChange(nullptr);
	if (FHostNames)
		FHostNames->OnChange(nullptr);
	FSleepTimer.Stop();
	FStateEvents.Stop();
	// The handlers use the cover index until the server has joined its workers.
	if (FRemoteControlServer)
	{
		FRemoteControlServer->Stop();
		FRemoteControlServer.reset();
	}
	// No request changes the sessions any more; saved for the times of their last use.
	FAccess.OnSessionsChange(nullptr);
	FAccess.OnRequestsChange(nullptr);
	SaveStoredSessions(FCore, FAccess.StoredSessions());
	FCoverIndex.reset();
	FOldApp.Stop();
	FMdnsAnnouncer.Stop();
	if (FOptionsFrame)
	{
		FCore->UnregisterExtension(FOptionsFrame);
		FOptionsFrame->Release();
		FOptionsFrame = nullptr;
	}
	FCore = nullptr;
	return S_OK;
}

void WINAPI AIMPPlugin::SystemNotification(INT32 NotifyID, IUnknown *Data)
{
	// no-op
}

// --- Export function ---

extern "C" PLUGIN_EXPORT HRESULT WINAPI AIMPPluginGetHeader(IAIMPPlugin **Header)
{
	*Header = new AIMPPlugin();
	(*Header)->AddRef();
	return S_OK;
}
