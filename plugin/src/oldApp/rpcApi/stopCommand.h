#pragma once

#include "command.h"

class IAIMPCore;
class RemoteControlIdManager;

namespace rpcapi
{
	class StopCommand : public ICommand
	{
	public:
		StopCommand(IAIMPCore *core, RemoteControlIdManager &idManager)
			: FCore(core), FIdManager(idManager) {}

		void Register(ICommandRouteBuilder &endpoints) override;

	private:
		IAIMPCore *FCore;
		RemoteControlIdManager &FIdManager;
	};
}
