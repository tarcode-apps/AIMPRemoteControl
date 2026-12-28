#pragma once

#include "command.h"

class IAIMPCore;

namespace player
{
	struct PlayerFeatures;
}

namespace rpcapi
{
	class EqualizerCommand : public ICommand
	{
	public:
		EqualizerCommand(IAIMPCore *core, const player::PlayerFeatures &features) : FCore(core), FFeatures(features) {}

		void Register(ICommandRouteBuilder &endpoints) override;

	private:
		IAIMPCore *FCore;
		const player::PlayerFeatures &FFeatures;
	};
}
