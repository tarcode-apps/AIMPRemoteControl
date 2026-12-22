#pragma once

#include "command.h"

class IAIMPCore;

namespace rpcapi
{
	class GetFormatsCommand : public ICommand
	{
	public:
		explicit GetFormatsCommand(IAIMPCore *core) : FCore(core) {}

		void Register(ICommandRouteBuilder &endpoints) override;

	private:
		IAIMPCore *FCore;
	};
}
