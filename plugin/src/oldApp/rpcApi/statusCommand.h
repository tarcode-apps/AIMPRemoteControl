#pragma once

#include "command.h"

class IAIMPCore;

namespace player
{
	struct PlayerFeatures;
}

namespace rpcapi
{
	class StatusCommand : public ICommand
	{
	public:
		StatusCommand(IAIMPCore *core, const player::PlayerFeatures &features) : FCore(core), FFeatures(features) {}

		void Register(ICommandRouteBuilder &endpoints) override;

	private:
		IAIMPCore *FCore;
		const player::PlayerFeatures &FFeatures;
	};
}
