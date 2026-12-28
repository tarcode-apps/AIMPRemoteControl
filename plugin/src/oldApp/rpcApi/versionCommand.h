#pragma once

#include "command.h"

class IAIMPCore;

namespace rpcapi
{
	class VersionCommand : public ICommand
	{
	public:
		explicit VersionCommand(IAIMPCore *core) : FCore(core) {}
		void Register(ICommandRouteBuilder &endpoints) override;

	private:
		IAIMPCore *FCore;
	};
}
