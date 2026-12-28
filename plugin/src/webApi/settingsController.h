#pragma once

#include <nlohmann/json.hpp>

#include "server/apiController.h"

struct Permissions;

namespace webapi
{
	class SettingsController : public IApiController
	{
	public:
		void Register(IEndpointRouteBuilder &endpoints) override;

		// What a client may know of the plugin's settings, with what it may do itself; also the `settings` event.
		static nlohmann::json ToJson(const Permissions &permissions);
	};
}
