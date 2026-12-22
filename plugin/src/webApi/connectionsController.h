#pragma once

#include <vector>

#include <nlohmann/json.hpp>

#include "server/apiController.h"

class AccessControl;
struct AccessRequest;

namespace webapi
{
	// The devices: those asking to be let in and the sessions of those that were. For a session that may manage
	// connections.
	class ConnectionsController : public IApiController
	{
	public:
		explicit ConnectionsController(AccessControl &access) : FAccess(access) {}

		void Register(IEndpointRouteBuilder &endpoints) override;

		// The rows of the requests; also the `accessRequests` event.
		static nlohmann::json ToJson(const std::vector<AccessRequest> &requests);

	private:
		AccessControl &FAccess;
	};
}
