#pragma once

#include <string>

#include "server/apiController.h"

class IAIMPCore;
class SharedSettings;
class StateUpdateEvents;

namespace player
{
	struct PlayerFeatures;
}

namespace webapi
{
	class PlaylistsController : public IApiController
	{
	public:
		PlaylistsController(IAIMPCore *core, const player::PlayerFeatures &features, StateUpdateEvents &events, const SharedSettings &settings)
			: FCore(core), FFeatures(features), FEvents(events), FSettings(settings) {}

		void Register(IEndpointRouteBuilder &endpoints) override;

		// Whether the path, decoded, is of the route that sends the file of an item: the one a browser is given a
		// link to.
		static bool IsItemFile(const std::string &path);

	private:
		static constexpr const char *ItemFileRoute = R"(/api/v1/playlists/([^/]+)/items/file)";

		IAIMPCore *FCore;
		const player::PlayerFeatures &FFeatures;
		StateUpdateEvents &FEvents;
		const SharedSettings &FSettings;
	};
}
