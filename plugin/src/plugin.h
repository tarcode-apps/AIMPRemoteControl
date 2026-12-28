#pragma once

#include "access/accessControl.h"
#include "apiPlugin.h"
#include "IUnknownImpl.h"
#include "networkWatcher.h"
#include "oldApp/oldApp.h"
#include "player/playerFeatures.h"
#include "player/sleepTimer.h"
#include "player/stateUpdateEvents.h"
#include "server/listenerStatus.h"
#include "server/mdnsAnnouncer.h"
#include "server/ownHostNames.h"
#include "server/remoteControlServer.h"
#include "settings.h"
#include "ui/accessNotifier.h"
#include "ui/optionsFrame.h"
#include "updates/updateCheck.h"
#include "webApi/helpers/coverIndex.h"

#include <memory>
#include <mutex>
#include <thread>

class AIMPPlugin : public IUnknownImpl<IAIMPPlugin>
{
public:
	PChar WINAPI InfoGet(INT32 Index) override;
	DWORD WINAPI InfoGetCategories() override;
	HRESULT WINAPI Initialize(IAIMPCore *Core) override;
	HRESULT WINAPI Finalize() override;
	void WINAPI SystemNotification(INT32 NotifyID, IUnknown *Data) override;

private:
	IAIMPCore *FCore = nullptr;
	player::PlayerFeatures FFeatures;
	ListenerStatus FListenerStatus;
	OptionsFrame *FOptionsFrame = nullptr;
	OldApp FOldApp;
	MdnsAnnouncer FMdnsAnnouncer;
	std::unique_ptr<AIMPRemoteControlServer> FRemoteControlServer;
	// The names of the computer, which the server checks requests by and the options page shows. Made by Initialize
	// and kept to the end: the page may still ask after Finalize.
	std::unique_ptr<OwnHostNames> FHostNames;
	SharedSettings FSettings;
	AccessControl FAccess;
	// Held by the tasks that tell it of a request too: one may run after Finalize.
	std::shared_ptr<AccessNotifier> FNotifier;
	// Held from the reading of the sessions to the posting of their save, so that the saves run in the order of
	// what they hold.
	std::mutex FSessionSaveOrder;
	// Looks at the requests now and then: one that grew too old is noticed only when the list is looked at.
	std::jthread FRequestSweep;
	NetworkWatcher FNetworkWatcher;
	StateUpdateEvents FStateEvents;
	std::unique_ptr<webapi::CoverIndex> FCoverIndex;
	SleepTimer FSleepTimer;
	UpdateCheck FUpdates;
};

// Export
#if defined(_MSC_VER)
// Exported through plugin.def, which is what keeps the name undecorated in
// 32-bit builds; dllexport here would add a second, decorated entry.
#define PLUGIN_EXPORT
#elif defined(_WIN32)
#define PLUGIN_EXPORT __declspec(dllexport)
#else
#define PLUGIN_EXPORT __attribute__((visibility("default")))
#endif

extern "C" PLUGIN_EXPORT HRESULT WINAPI AIMPPluginGetHeader(IAIMPPlugin **Header);
