#include "oldApp.h"

#include <atomic>
#include <cstdint>
#include <string>
#include <tuple>
#include <utility>
#include <vector>

#include <httplib.h>
#include <cxx/jsonrpc/server.hpp>
#include <nlohmann/json.hpp>

#include "aimpHelper.h"
#include "digestAuthenticator.h"
#include "mainThreadRunner.h"
#include "server/apiController.h"
#include "serviceDiscoveryServer.h"
#include "settings.h"

#include "rpcApi/addFilesCommand.h"
#include "rpcApi/addUrlToPlaylistCommand.h"
#include "rpcApi/browseFilesCommand.h"
#include "rpcApi/createPlaylistCommand.h"
#include "rpcApi/downloadTrackCommand.h"
#include "rpcApi/enqueueTrackCommand.h"
#include "rpcApi/equalizerCommand.h"
#include "rpcApi/getCoverCommand.h"
#include "rpcApi/getFormatsCommand.h"
#include "rpcApi/getPlayerControlPanelStateCommand.h"
#include "rpcApi/getPlaylistEntriesCommand.h"
#include "rpcApi/getPlaylistEntryInfoCommand.h"
#include "rpcApi/getPlaylistsCommand.h"
#include "rpcApi/getQueuedEntriesCommand.h"
#include "rpcApi/helpers/remoteControlIdManager.h"
#include "rpcApi/helpers/rpcErrors.h"
#include "rpcApi/lyricsCommand.h"
#include "rpcApi/pauseCommand.h"
#include "rpcApi/playCommand.h"
#include "rpcApi/playNextCommand.h"
#include "rpcApi/playPreviousCommand.h"
#include "rpcApi/playlistRemoveCommand.h"
#include "rpcApi/playlistRenameCommand.h"
#include "rpcApi/pluginCapabilitiesCommand.h"
#include "rpcApi/removeTrackCommand.h"
#include "rpcApi/removeTrackFromPlayQueueCommand.h"
#include "rpcApi/schedulerCommand.h"
#include "rpcApi/setTrackEnabledCommand.h"
#include "rpcApi/setTrackRatingCommand.h"
#include "rpcApi/showMessageCommand.h"
#include "rpcApi/statusCommand.h"
#include "rpcApi/stopCommand.h"
#include "rpcApi/subscribeOnAIMPStateUpdateEventCommand.h"
#include "rpcApi/uploadTrackCommand.h"
#include "rpcApi/versionCommand.h"

struct OldApp::Impl : rpcapi::ICommandRouteBuilder, IRequestGuard
{
	IAIMPCore *Core;
	RemoteControlIdManager IdManager;
	std::vector<std::unique_ptr<rpcapi::ICommand>> Commands;
	jsonrpc::JsonRpcServer Rpc;
	DigestAuthenticator Auth;
	AIMPServiceDiscoveryServer Discovery;
	// The server's, while the commands put their routes there.
	IEndpointRouteBuilder *Endpoints = nullptr;

	std::atomic<bool> Enabled{false};
	std::atomic<bool> Open{false};
	std::atomic<std::uint64_t> Changes{0};
	// What a request is let in by: whether the app is on, and the login when one is asked for. Of the player's
	// thread, as Apply is.
	std::tuple<bool, std::string, std::string> LetsIn;

	Impl(IAIMPCore *core, const player::PlayerFeatures &features, const SharedSettings &settings, StateUpdateEvents &events, SleepTimer &timer)
		: Core(core)
	{
		using namespace rpcapi;
		const auto add = [this](auto command)
		{ Commands.push_back(std::move(command)); };
		add(std::make_unique<VersionCommand>(core));
		add(std::make_unique<GetPlaylistsCommand>(core, features, IdManager));
		add(std::make_unique<GetQueuedEntriesCommand>(core, IdManager));
		add(std::make_unique<GetPlaylistEntriesCommand>(core, IdManager));
		add(std::make_unique<GetPlaylistEntryInfoCommand>(core, IdManager));
		add(std::make_unique<GetCoverCommand>(core, IdManager));
		add(std::make_unique<GetPlayerControlPanelStateCommand>(core, IdManager));
		add(std::make_unique<PauseCommand>(core, IdManager));
		add(std::make_unique<StopCommand>(core, IdManager));
		add(std::make_unique<PlayCommand>(core, IdManager));
		add(std::make_unique<PlayNextCommand>(core, IdManager, events));
		add(std::make_unique<PlayPreviousCommand>(core, IdManager, events));
		add(std::make_unique<PluginCapabilitiesCommand>(settings));
		add(std::make_unique<ShowMessageCommand>(core));
		add(std::make_unique<SetTrackRatingCommand>(core, IdManager));
		add(std::make_unique<SetTrackEnabledCommand>(core, IdManager));
		add(std::make_unique<EnqueueTrackCommand>(core, IdManager));
		add(std::make_unique<RemoveTrackCommand>(core, IdManager, settings));
		add(std::make_unique<PlaylistRenameCommand>(core, IdManager));
		add(std::make_unique<CreatePlaylistCommand>(core, IdManager));
		add(std::make_unique<PlaylistRemoveCommand>(core, IdManager));
		add(std::make_unique<RemoveTrackFromPlayQueueCommand>(core, IdManager));
		add(std::make_unique<EqualizerCommand>(core, features));
		add(std::make_unique<LyricsCommand>(core, IdManager));
		add(std::make_unique<SchedulerCommand>(timer, settings));
		add(std::make_unique<DownloadTrackCommand>(core, IdManager, settings));
		add(std::make_unique<GetFormatsCommand>(core));
		add(std::make_unique<BrowseFilesCommand>(core, settings));
		add(std::make_unique<AddFilesCommand>(core, IdManager, settings));
		add(std::make_unique<AddUrlToPlaylistCommand>(core, IdManager));
		add(std::make_unique<UploadTrackCommand>(core, IdManager, settings));
		add(std::make_unique<StatusCommand>(core, features));
		add(std::make_unique<SubscribeOnAIMPStateUpdateEventCommand>(core, features, IdManager, events, timer));
	}

	void Register(IEndpointRouteBuilder &endpoints)
	{
		Endpoints = &endpoints;
		endpoints.GuardOutsideApi(*this);
		for (const auto &command : Commands)
			command->Register(*this);
		endpoints.MapPost("/RPC_JSON", [this](const std::string &body)
						  {
			auto request = nlohmann::json::parse(body, nullptr, false);
			if (request.is_object())
				NormalizeParams(request);
			return HttpContent{"application/json", Rpc.HandleRequest(request.is_discarded() ? body : request.dump())}; });
		Endpoints = nullptr;
	}

	// A method takes the object of its parameters whole, as its one argument.
	static void NormalizeParams(nlohmann::json &request)
	{
		nlohmann::json params = request.value("params", nlohmann::json::object());
		if (params.is_null())
			params = nlohmann::json::object();
		if (params.is_object())
			request["params"] = nlohmann::json::array({std::move(params)});
	}

	std::string LocalizeError(const char *key) const
	{
		const std::string keyPath = std::string("AIMPRemoteControlErrors\\") + key;
		return RunOnMainThread(Core, [&]
							   { return Localize(Core, keyPath, keyPath); });
	}

	void MapRpc(const std::string &name, rpcapi::RpcMethod method) override
	{
		std::function<nlohmann::json(nlohmann::json)> handler =
			[this, method = std::move(method)](nlohmann::json params)
		{
			try
			{
				return method(params);
			}
			catch (const LocalizedRpcError &e)
			{
				throw jsonrpc::exception(e.Code(), LocalizeError(e.Key()));
			}
			catch (const RpcError &e)
			{
				throw jsonrpc::exception(e.Code(), e.what());
			}
		};
		Rpc.Add(name, jsonrpc::GetHandle(handler));
	}

	void MapGet(const std::string &pathPattern, HttpGetHandler handler) override
	{
		Endpoints->MapGet(pathPattern, std::move(handler));
	}

	void MapUpload(const std::string &pathPattern, HttpUploadHandler handler) override
	{
		Endpoints->MapUpload(pathPattern, std::move(handler));
	}

	void Apply(const Settings::OldAppSettings &settings)
	{
		const bool login = settings.Auth.IsActive();
		std::tuple<bool, std::string, std::string> letsIn{settings.Enabled, login ? settings.Auth.Username : std::string(),
														  login ? settings.Auth.Ha1 : std::string()};
		Auth.SetSettings(settings.Auth);
		Enabled = settings.Enabled;
		Open = settings.Enabled && !login;
		if (letsIn != LetsIn)
		{
			LetsIn = std::move(letsIn);
			++Changes;
		}
	}

	bool IsOpen() const override { return Open; }

	bool Admit(const httplib::Request &req, httplib::Response &res) override
	{
		if (!Enabled)
		{
			res.status = 404;
			return false;
		}
		return Auth.Authorize(req, res);
	}

	std::uint64_t Revision() const override { return Changes; }
};

namespace
{
	class OldAppRoutes : public IApiController
	{
	public:
		explicit OldAppRoutes(std::function<void(IEndpointRouteBuilder &)> map) : FMap(std::move(map)) {}
		void Register(IEndpointRouteBuilder &endpoints) override { FMap(endpoints); }

	private:
		std::function<void(IEndpointRouteBuilder &)> FMap;
	};
}

OldApp::OldApp() = default;
OldApp::~OldApp() { Stop(); }

void OldApp::Start(IAIMPCore *core, const player::PlayerFeatures &features, const SharedSettings &settings, StateUpdateEvents &events,
				   SleepTimer &timer, NetworkWatcher &network)
{
	if (FImpl)
		return;
	FImpl = std::make_unique<Impl>(core, features, settings, events, timer);
	FImpl->Apply(settings.Get().OldApp);
	FImpl->Discovery.Start(network, settings);
}

std::unique_ptr<IApiController> OldApp::Routes()
{
	return std::make_unique<OldAppRoutes>([impl = FImpl.get()](IEndpointRouteBuilder &endpoints)
										  { impl->Register(endpoints); });
}

void OldApp::ApplySettings(const Settings &settings)
{
	if (FImpl)
		FImpl->Apply(settings.OldApp);
}

void OldApp::Stop()
{
	if (!FImpl)
		return;
	FImpl->Discovery.Stop();
	FImpl.reset();
}
