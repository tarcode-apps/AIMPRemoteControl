#include "eventsController.h"

#include <algorithm>
#include <bitset>
#include <chrono>
#include <iterator>
#include <string>
#include <utility>

#include <nlohmann/json.hpp>

#include "access/accessControl.h"
#include "connectionsController.h"
#include "effectsController.h"
#include "helpers/coverIndex.h"
#include "mainThreadRunner.h"
#include "player/playerFeatures.h"
#include "player/playerState.h"
#include "player/stateUpdateEvents.h"
#include "playerController.h"
#include "pluginInfo.h"
#include "server/requestScope.h"
#include "settings.h"
#include "settingsController.h"
#include "timerController.h"
#include "updates/updateCheck.h"

namespace
{
	constexpr std::chrono::seconds KeepAliveInterval{30};
	constexpr std::chrono::milliseconds BurstInterval{100};
	// A burst is waited out no longer: anyone in the network raises a change by asking for access, and may go on.
	constexpr std::chrono::seconds MaxBurst{1};

	std::string HelloData(const std::string &aimpVersion, const player::PlayerFeatures &features, const SharedSettings &settings,
						  const UpdateCheck &updates)
	{
		nlohmann::json update = nullptr;
		if (const std::optional<UpdateCheck::Release> release = updates.Available())
			update = {{"version", release->Version}, {"published", release->Day.empty() ? nlohmann::json(nullptr) : nlohmann::json(release->Day)}};
		const Settings current = settings.Get();
		return nlohmann::json{
			{"pluginVersion", PLUGIN_VERSION_STRING},
			{"aimpVersion", aimpVersion},
			{"name", current.EffectivePlayerName()},
			{"pluginUpdate", update},
			{"access", ToText(current.Access.Mode)},
			{"features",
			 {
				 {"groupShuffle", features.Playlist.GroupShuffle},
				 {"thumbnailsSetting", features.Playlist.ThumbnailsSetting},
				 {"groupAutoCollapse", features.Playlist.GroupAutoCollapse},
				 {"playlistTempo", features.Playlist.OwnPlayback},
			 }},
		}.dump();
	}

	nlohmann::json PlaylistsData(StateUpdateEvents &events)
	{
		nlohmann::json playlists = nlohmann::json::array();
		for (const auto &[id, revision] : events.CurrentPlaylistRevisions())
			playlists.push_back({{"id", id}, {"revision", revision}});
		return {{"playlists", std::move(playlists)}};
	}

	nlohmann::json QueueData(StateUpdateEvents &events)
	{
		const StateUpdateEvents::QueueInfo queue = events.CurrentQueue();
		return {{"revision", queue.Revision}, {"count", queue.Count}, {"suspended", queue.Suspended}};
	}

	// What a session that manages connections is told of the devices asking to be let in: the rows that wait for an
	// answer, and none while the notifications are off. Nothing for a session that does not manage.
	std::optional<std::string> RequestsData(AccessControl &access)
	{
		if (!requestScope::Permissions().ManageConnections)
			return std::nullopt;
		std::vector<AccessRequest> waiting;
		if (access.Rules().NotifyRequests)
			std::ranges::copy_if(access.Requests(), std::back_inserter(waiting), [](const AccessRequest &request)
								 { return !request.Allowed; });
		return webapi::ConnectionsController::ToJson(waiting).dump();
	}

	nlohmann::json EventData(IAIMPCore *core, StateUpdateEvents &events, webapi::CoverIndex &covers, const SleepTimer &timer, int kind)
	{
		switch (kind)
		{
		case StateUpdateEvents::ControlPanel:
			return webapi::PlayerController::Snapshot(core, events, covers);
		case StateUpdateEvents::Playlists:
			return PlaylistsData(events);
		case StateUpdateEvents::Queue:
			return QueueData(events);
		case StateUpdateEvents::Settings:
			return webapi::SettingsController::ToJson(requestScope::Permissions());
		case StateUpdateEvents::Timer:
			return webapi::TimerController::ToJson(timer);
		case StateUpdateEvents::Effects:
			return webapi::EffectsController::ToJson(core, events);
		default:
			return nlohmann::json::object();
		}
	}

	const char *EventName(int kind)
	{
		switch (kind)
		{
		case StateUpdateEvents::ControlPanel:
			return "player";
		case StateUpdateEvents::Playlists:
			return "playlists";
		case StateUpdateEvents::Queue:
			return "queue";
		case StateUpdateEvents::Timer:
			return "timer";
		case StateUpdateEvents::Effects:
			return "effects";
		case StateUpdateEvents::Settings:
			return "settings";
		default:
			return "";
		}
	}
}

webapi::EventsController::EventsController(IAIMPCore *core, const player::PlayerFeatures &features, StateUpdateEvents &events,
										   CoverIndex &covers, const SharedSettings &settings, const SleepTimer &timer, const UpdateCheck &updates,
										   AccessControl &access)
	: FCore(core), FFeatures(features), FEvents(events), FCovers(covers), FSettings(settings), FTimer(timer), FUpdates(updates), FAccess(access),
	  FAIMPVersion(player::AIMPVersion(core))
{
}

void webapi::EventsController::Register(IEndpointRouteBuilder &endpoints)
{
	endpoints.MapEventStream("/api/v1/events", [core = FCore, &features = FFeatures, &events = FEvents, &covers = FCovers, &settings = FSettings, &timer = FTimer, &updates = FUpdates, &access = FAccess, &aimpVersion = FAIMPVersion](IEventStream &stream)
					   {
		using Steady = std::chrono::steady_clock;
		Steady::time_point written;
		const auto send = [&](const char *name, const std::string &data)
		{
			written = Steady::now();
			return stream.Send(name, data);
		};
		const auto ping = [&]
		{
			written = Steady::now();
			return stream.Ping();
		};
		// Before anything is sent: whatever changes once the client hears the stream open, while it asks for the
		// state, is told by it.
		StateUpdateEvents::Versions seen = events.Current();
		std::string hello = HelloData(aimpVersion, features, settings, updates);
		if (!send("hello", hello))
			return;
		std::optional<std::string> requests = RequestsData(access);
		if (requests && !send("accessRequests", *requests))
			return;
		// What the stream's request may do, as its client knows it: every change of any session wakes every stream.
		std::string permissions = webapi::SettingsController::ToJson(requestScope::Permissions()).dump();

		while (!events.IsStopped())
		{
			std::bitset<StateUpdateEvents::KindCount> changed = events.WaitAny(seen, KeepAliveInterval, requestScope::Cancelled);
			if (requestScope::Cancelled())
				return;
			// A track switch raises several player changes in a row, with a stopped
			// player in between, one queue request raises one queue change per item,
			// a slider dragged in the player's window raises an effects change per
			// step, and a device that comes for its session takes its request away
			// and opens the session; one event after the burst is what the client wants.
			const Steady::time_point burstEnd = Steady::now() + MaxBurst;
			while ((changed.test(StateUpdateEvents::ControlPanel) || changed.test(StateUpdateEvents::Queue) ||
					changed.test(StateUpdateEvents::Effects) || changed.test(StateUpdateEvents::Connections)) &&
				   !events.IsStopped() && !requestScope::Cancelled() && Steady::now() < burstEnd)
			{
				const std::bitset<StateUpdateEvents::KindCount> more = events.WaitAny(seen, BurstInterval);
				// The start of a track is one burst with the item it is of, however late the player names it.
				if (more.none() && !(!features.Playback.ItemAtStart && changed.test(StateUpdateEvents::ControlPanel) &&
									 RunOnMainThread(core, [&]
													 { return player::PlaysUnnamedItem(core); })))
					break;
				changed |= more;
			}
			// Looked at on every turn, a quiet one too: a request leaves the list by its age without a change told,
			// and the session may have been given the permission, or the notifications turned on, since. After the
			// burst, which takes in the changes of the list that come during it. A session that manages no more is
			// told that none waits: the list it was told is void.
			if (!events.IsStopped())
			{
				std::optional<std::string> told = RequestsData(access);
				if (!told && requests && !send("accessRequests", webapi::ConnectionsController::ToJson({}).dump()))
					return;
				if (told && told != requests && !send("accessRequests", *told))
					return;
				requests = std::move(told);
			}
			if (changed.none())
			{
				if (!events.IsStopped() && !ping())
					return;
				continue;
			}
			for (int kind = 0; kind < StateUpdateEvents::KindCount; ++kind)
			{
				if (kind == StateUpdateEvents::About || kind == StateUpdateEvents::Connections || !changed.test(kind))
					continue;
				const std::string data = EventData(core, events, covers, timer, kind).dump();
				if (kind == StateUpdateEvents::Settings && std::exchange(permissions, data) == data)
					continue;
				if (!send(EventName(kind), data))
					return;
			}
			// Without the lists: the client asks for them anew, as the one who asks is marked in them.
			if (changed.test(StateUpdateEvents::Connections) && requestScope::Permissions().ManageConnections &&
				!send("connections", "{}"))
				return;
			if (changed.test(StateUpdateEvents::Settings) || changed.test(StateUpdateEvents::About))
			{
				std::string renamed = HelloData(aimpVersion, features, settings, updates);
				if (renamed != hello && !send("hello", renamed))
					return;
				hello = std::move(renamed);
			}
			// A turn may have told this stream nothing, as a change of the devices tells one that does not manage
			// them, and turns like that may come one after another.
			if (Steady::now() - written >= KeepAliveInterval && !events.IsStopped() && !ping())
				return;
		}
		// The player is closing: a client can tell it from a lost network.
		stream.Send("shutdown", "{}"); });
}
