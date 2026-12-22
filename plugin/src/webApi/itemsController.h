#pragma once

#include "server/apiController.h"

class IAIMPCore;
class StateUpdateEvents;

namespace player
{
	struct PlayerFeatures;
}

namespace webapi
{
	// What is done to a selection of items, which may lie in several playlists.
	class ItemsController : public IApiController
	{
	public:
		ItemsController(IAIMPCore *core, const player::PlayerFeatures &features, StateUpdateEvents &events)
			: FCore(core), FFeatures(features), FEvents(events) {}

		void Register(IEndpointRouteBuilder &endpoints) override;

	private:
		IAIMPCore *FCore;
		const player::PlayerFeatures &FFeatures;
		StateUpdateEvents &FEvents;
	};
}
