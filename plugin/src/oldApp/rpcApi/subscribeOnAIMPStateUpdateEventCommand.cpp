#include "subscribeOnAIMPStateUpdateEventCommand.h"

#include "helpers/rpcErrors.h"

#include <chrono>
#include <string>

#include "getPlayerControlPanelStateCommand.h"
#include "getPlaylistsCommand.h"
#include "mainThreadRunner.h"
#include "player/stateUpdateEvents.h"
#include "schedulerCommand.h"
#include "server/requestScope.h"

namespace
{
	constexpr std::chrono::minutes LongPollTimeout{10};

	StateUpdateEvents::Kind KindFor(const std::string &event)
	{
		if (event == "control_panel_state_change")
			return StateUpdateEvents::ControlPanel;
		if (event == "playlists_content_change")
			return StateUpdateEvents::Playlists;
		if (event == "queue_content_change")
			return StateUpdateEvents::Queue;
		if (event == "timer_state_change")
			return StateUpdateEvents::Timer;
		throw RpcError(-32602, "unknown event: " + event);
	}
}

void rpcapi::SubscribeOnAIMPStateUpdateEventCommand::Register(ICommandRouteBuilder &endpoints)
{
	endpoints.MapRpc("SubscribeOnAIMPStateUpdateEvent",
			[core = FCore, &features = FFeatures, &idManager = FIdManager, &events = FEvents, &timer = FTimer](const nlohmann::json &params) -> nlohmann::json
			{
				const StateUpdateEvents::Kind kind = KindFor(params.value("event", std::string()));

				const auto slot = requestScope::TakeLongRequestSlot();
				if (!slot)
					throw RpcError(-32000, "too many pending requests");
				// A client that went away or a listener that closes ends the wait
				// early, answered as a timeout is; one that is let in no more, since
				// a password was set or the old app turned off, is told no state.
				if (!events.Wait(kind, LongPollTimeout, requestScope::Cancelled))
				{
					if (events.IsStopped())
						throw RpcError(-32000, "server is stopping");
					if (requestScope::AccessLost())
						throw RpcError(-32000, "the request is no longer let in");
				}

				switch (kind)
				{
				case StateUpdateEvents::ControlPanel:
					return RunOnMainThread(core, [&]
										   { return GetPlayerControlPanelStateCommand::BuildState(core, idManager); });
				case StateUpdateEvents::Playlists:
					return {{"event", "playlists_changed"},
							{"playlists", RunOnMainThread(core, [&]
														  { return GetPlaylistsCommand::BuildPlaylists(core, features, idManager, {"id", "crc32"}); })}};
				case StateUpdateEvents::Timer:
					return SchedulerCommand::BuildTimerState(timer);
				case StateUpdateEvents::Queue:
					return {{"changed", true}};
				default:
					return nlohmann::json::object();
				}
			});
}
