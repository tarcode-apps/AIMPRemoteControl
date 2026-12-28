#pragma once

#include "server/apiController.h"

class AccessControl;

namespace webapi
{
	// What a device does for itself: asks to be let in, learns who it is here, leaves.
	class AccessController : public IApiController
	{
	public:
		explicit AccessController(AccessControl &access) : FAccess(access) {}

		void Register(IEndpointRouteBuilder &endpoints) override;

	private:
		AccessControl &FAccess;
	};
}
