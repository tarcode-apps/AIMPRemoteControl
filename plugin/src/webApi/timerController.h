#pragma once

#include <nlohmann/json.hpp>

#include "server/apiController.h"

class SleepTimer;

namespace webapi
{
	class TimerController : public IApiController
	{
	public:
		explicit TimerController(SleepTimer &timer) : FTimer(timer) {}

		void Register(IEndpointRouteBuilder &endpoints) override;

		// The timer's state with the actions this computer offers; also the `timer` event.
		static nlohmann::json ToJson(const SleepTimer &timer);

	private:
		SleepTimer &FTimer;
	};
}
