#pragma once

#include "command.h"

class SharedSettings;
class SleepTimer;

namespace rpcapi
{
	class SchedulerCommand : public ICommand
	{
	public:
		SchedulerCommand(SleepTimer &timer, const SharedSettings &settings) : FTimer(timer), FSettings(settings) {}

		void Register(ICommandRouteBuilder &endpoints) override;

		static nlohmann::json BuildTimerState(const SleepTimer &timer);

	private:
		SleepTimer &FTimer;
		const SharedSettings &FSettings;
	};
}
