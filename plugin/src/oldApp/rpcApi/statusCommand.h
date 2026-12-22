#pragma once

#include "command.h"

class IAIMPCore;

namespace rpcapi
{
	class StatusCommand : public ICommand
	{
	public:
		explicit StatusCommand(IAIMPCore *core) : FCore(core) {}

		void Register(ICommandRouteBuilder &endpoints) override;

	private:
		IAIMPCore *FCore;
	};
}
