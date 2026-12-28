#pragma once

#include <nlohmann/json.hpp>

#include "server/apiController.h"

class IAIMPCore;
class StateUpdateEvents;

namespace player
{
	struct PlayerFeatures;
}

namespace webapi
{
	class EffectsController : public IApiController
	{
	public:
		EffectsController(IAIMPCore *core, const player::PlayerFeatures &features, StateUpdateEvents &events)
			: FCore(core), FFeatures(features), FEvents(events)
		{
		}

		void Register(IEndpointRouteBuilder &endpoints) override;

		// The state as `GET /api/v1/effects` and the `effects` event send it.
		static nlohmann::json ToJson(IAIMPCore *core, StateUpdateEvents &events);

	private:
		IAIMPCore *FCore;
		const player::PlayerFeatures &FFeatures;
		StateUpdateEvents &FEvents;
	};
}
