#pragma once

#include "command.h"

class IAIMPCore;
class SharedSettings;

namespace rpcapi
{
	class BrowseFilesCommand : public ICommand
	{
	public:
		BrowseFilesCommand(IAIMPCore *core, const SharedSettings &settings) : FCore(core), FSettings(settings) {}

		void Register(ICommandRouteBuilder &endpoints) override;

	private:
		IAIMPCore *FCore;
		const SharedSettings &FSettings;
	};
}
