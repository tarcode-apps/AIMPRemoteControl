#pragma once

#include "command.h"

class IAIMPCore;

namespace rpcapi
{
	class EqualizerCommand : public ICommand
	{
	public:
		explicit EqualizerCommand(IAIMPCore *core) : FCore(core) {}

		void Register(ICommandRouteBuilder &endpoints) override;

	private:
		IAIMPCore *FCore;
	};
}
