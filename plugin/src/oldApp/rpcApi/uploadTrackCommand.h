#pragma once

#include "command.h"

class IAIMPCore;
class RemoteControlIdManager;
class SharedSettings;

namespace rpcapi
{
	class UploadTrackCommand : public ICommand
	{
	public:
		UploadTrackCommand(IAIMPCore *core, RemoteControlIdManager &idManager, const SharedSettings &settings)
			: FCore(core), FIdManager(idManager), FSettings(settings) {}

		void Register(ICommandRouteBuilder &endpoints) override;

	private:
		IAIMPCore *FCore;
		RemoteControlIdManager &FIdManager;
		const SharedSettings &FSettings;
	};
}
