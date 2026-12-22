#pragma once

#include "command.h"

class IAIMPCore;
class RemoteControlIdManager;
class StateUpdateEvents;

namespace rpcapi
{
	class PlayPreviousCommand : public ICommand
	{
	public:
		PlayPreviousCommand(IAIMPCore *core, RemoteControlIdManager &idManager, StateUpdateEvents &events)
			: FCore(core), FIdManager(idManager), FEvents(events) {}

		void Register(ICommandRouteBuilder &endpoints) override;

	private:
		IAIMPCore *FCore;
		RemoteControlIdManager &FIdManager;
		StateUpdateEvents &FEvents;
	};
}
