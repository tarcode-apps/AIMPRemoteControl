#include "settingsController.h"

#include "access/permissions.h"
#include "server/requestScope.h"

nlohmann::json webapi::SettingsController::ToJson(const Permissions &permissions)
{
	return {
		{"permissions", ::ToJson(permissions)},
		{"uploadLimit", MaxUploadSize},
		{"uploadFileLimit", MaxUploadParts},
	};
}

void webapi::SettingsController::Register(IEndpointRouteBuilder &endpoints)
{
	endpoints.MapApi(HttpMethod::Get, "/api/v1/settings", [](const ApiRequest &) -> nlohmann::json
			   { return ToJson(requestScope::Permissions()); });
}
