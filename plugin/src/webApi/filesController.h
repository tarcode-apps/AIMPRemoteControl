#pragma once

#include "server/apiController.h"

class IAIMPCore;

namespace webapi
{
	class FilesController : public IApiController
	{
	public:
		explicit FilesController(IAIMPCore *core) : FCore(core) {}

		void Register(IEndpointRouteBuilder &endpoints) override;

	private:
		IAIMPCore *FCore;
	};
}
