#pragma once

#include <string>

#include "server/apiController.h"

class AccessControl;
class IAIMPCore;
class SharedSettings;
class SleepTimer;
class StateUpdateEvents;
class UpdateCheck;

namespace player
{
	struct PlayerFeatures;
}

namespace webapi
{
	class CoverIndex;

	class EventsController : public IApiController
	{
	public:
		EventsController(IAIMPCore *core, const player::PlayerFeatures &features, StateUpdateEvents &events, CoverIndex &covers,
						 const SharedSettings &settings, const SleepTimer &timer, const UpdateCheck &updates, AccessControl &access);

		void Register(IEndpointRouteBuilder &endpoints) override;

	private:
		IAIMPCore *FCore;
		const player::PlayerFeatures &FFeatures;
		StateUpdateEvents &FEvents;
		CoverIndex &FCovers;
		const SharedSettings &FSettings;
		const SleepTimer &FTimer;
		const UpdateCheck &FUpdates;
		AccessControl &FAccess;
		const std::string FAIMPVersion;
	};
}
