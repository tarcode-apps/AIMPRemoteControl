#pragma once

#include "command.h"

class IAIMPCore;

namespace rpcapi
{
	class ShowMessageCommand : public ICommand
	{
	public:
		explicit ShowMessageCommand(IAIMPCore *core) : FCore(core) {}

		void Register(ICommandRouteBuilder &endpoints) override;

	private:
		IAIMPCore *FCore;
	};
}
