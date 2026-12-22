#pragma once

#include "command.h"

class IAIMPCore;
class RemoteControlIdManager;
class StateUpdateEvents;

namespace rpcapi
{
	class PlayNextCommand : public ICommand
	{
	public:
		PlayNextCommand(IAIMPCore *core, RemoteControlIdManager &idManager, StateUpdateEvents &events)
			: FCore(core), FIdManager(idManager), FEvents(events) {}

		void Register(ICommandRouteBuilder &endpoints) override;

	private:
		IAIMPCore *FCore;
		RemoteControlIdManager &FIdManager;
		StateUpdateEvents &FEvents;
	};
}
