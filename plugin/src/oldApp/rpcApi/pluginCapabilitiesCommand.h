#pragma once

#include "command.h"

class SharedSettings;

namespace rpcapi
{
	class PluginCapabilitiesCommand : public ICommand
	{
	public:
		explicit PluginCapabilitiesCommand(const SharedSettings &settings) : FSettings(settings) {}

		void Register(ICommandRouteBuilder &endpoints) override;

	private:
		const SharedSettings &FSettings;
	};
}
