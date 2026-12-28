#include "connectionsController.h"

#include <optional>
#include <stdexcept>
#include <string>

#include "access/accessControl.h"
#include "access/device.h"
#include "server/apiErrors.h"
#include "server/requestScope.h"

namespace
{
	// Asked on every request: the permission may be taken away at any time.
	Permissions ManagerPermissions()
	{
		const Permissions mine = requestScope::Permissions();
		if (!mine.ManageConnections)
			throw ApiError(403, "connectionsDisabled");
		return mine;
	}

	std::optional<Permissions> OptionalPermissions(const ApiRequest &request)
	{
		if (!request.Body.is_object())
			throw ApiError(400, "invalidBody");
		if (!request.Body.contains("permissions"))
			return std::nullopt;
		const std::optional<Permissions> permissions = PermissionsFromJson(request.Body["permissions"]);
		if (!permissions)
			throw ApiError(400, "invalidBody");
		return permissions;
	}

	Permissions PermissionsBody(const ApiRequest &request)
	{
		const std::optional<Permissions> permissions = OptionalPermissions(request);
		if (!permissions)
			throw ApiError(400, "invalidBody");
		return *permissions;
	}

	// The name of the body, fit for a list, where there is one; a name of nothing is none.
	std::optional<std::string> NameBody(const ApiRequest &request)
	{
		if (!request.Body.is_object() || !request.Body.contains("name"))
			return std::nullopt;
		const nlohmann::json &name = request.Body["name"];
		if (!name.is_string())
			throw ApiError(400, "invalidBody");
		std::string fit = DeviceName(name.get<std::string>());
		if (fit.empty())
			throw ApiError(400, "invalidBody");
		return fit;
	}

	void ThrowUnlessOk(AccessControl::Result result, const char *notFoundCode)
	{
		switch (result)
		{
		case AccessControl::Result::Ok:
			return;
		case AccessControl::Result::NotFound:
			throw ApiError(404, notFoundCode);
		case AccessControl::Result::NotHeld:
			throw ApiError(403, "permissionNotHeld");
		}
		throw std::invalid_argument("unknown result");
	}

	nlohmann::json SessionJson(const Session &session, const std::optional<std::string> &currentId)
	{
		return {
			{"id", session.Id},
			{"name", session.Name},
			{"kind", ToText(session.Kind)},
			{"permissions", ToJson(session.Granted)},
			{"created", session.Created},
			{"lastUsed", session.LastUsed},
			{"address", session.LastAddress},
			{"current", session.Id == currentId},
		};
	}
}

nlohmann::json webapi::ConnectionsController::ToJson(const std::vector<AccessRequest> &requests)
{
	nlohmann::json rows = nlohmann::json::array();
	for (const AccessRequest &request : requests)
		rows.push_back({
			{"id", request.Id},
			{"name", request.Name},
			{"kind", ToText(request.Kind)},
			{"address", request.Address},
			{"host", request.Host.empty() ? nlohmann::json(nullptr) : nlohmann::json(request.Host)},
			{"created", request.Created},
			{"allowed", request.Allowed},
		});
	return {{"requests", std::move(rows)}};
}

void webapi::ConnectionsController::Register(IEndpointRouteBuilder &endpoints)
{
	endpoints.MapApi(HttpMethod::Get, "/api/v1/connections", [&access = FAccess](const ApiRequest &) -> nlohmann::json
			   {
		ManagerPermissions();
		nlohmann::json connections = ToJson(access.Requests());
		const std::optional<std::string> currentId = requestScope::SessionId();
		nlohmann::json &sessions = connections["sessions"] = nlohmann::json::array();
		for (const Session &session : access.Sessions())
			sessions.push_back(SessionJson(session, currentId));
		connections["defaultPermissions"] = ::ToJson(access.Rules().Defaults);
		return connections; });

	endpoints.MapApi(HttpMethod::Post, R"(/api/v1/connections/requests/([0-9a-f]+)/allow)", [&access = FAccess](const ApiRequest &request) -> nlohmann::json
			   {
		const Permissions mine = ManagerPermissions();
		const Permissions granted = PermissionsBody(request);
		const std::string name = NameBody(request).value_or(std::string());
		ThrowUnlessOk(access.Allow(request.PathMatches.at(0), granted, mine, name), "accessRequestNotFound");
		return nlohmann::json::object(); });

	endpoints.MapApi(HttpMethod::Post, R"(/api/v1/connections/requests/([0-9a-f]+)/decline)", [&access = FAccess](const ApiRequest &request) -> nlohmann::json
			   {
		ManagerPermissions();
		if (!access.Decline(request.PathMatches.at(0)))
			throw ApiError(404, "accessRequestNotFound");
		return nlohmann::json::object(); });

	endpoints.MapApi(HttpMethod::Patch, R"(/api/v1/connections/sessions/([0-9a-f]+))", [&access = FAccess](const ApiRequest &request) -> nlohmann::json
			   {
		const Permissions mine = ManagerPermissions();
		const std::string &id = request.PathMatches.at(0);
		const std::optional<Permissions> granted = OptionalPermissions(request);
		const std::optional<std::string> name = NameBody(request);
		if (!granted && !name)
			throw ApiError(400, "invalidBody");
		// The permissions first: they may be refused, and then nothing changes.
		if (granted)
			ThrowUnlessOk(access.SetPermissions(id, *granted, mine), "sessionNotFound");
		if (name && !access.Rename(id, *name))
			throw ApiError(404, "sessionNotFound");
		return nlohmann::json::object(); });

	endpoints.MapApi(HttpMethod::Delete, R"(/api/v1/connections/sessions/([0-9a-f]+))", [&access = FAccess](const ApiRequest &request) -> nlohmann::json
			   {
		ManagerPermissions();
		if (!access.Revoke(request.PathMatches.at(0)))
			throw ApiError(404, "sessionNotFound");
		return nlohmann::json::object(); });

	endpoints.MapApi(HttpMethod::Delete, "/api/v1/connections/sessions", [&access = FAccess](const ApiRequest &) -> nlohmann::json
			   {
		ManagerPermissions();
		access.EndAll();
		return nlohmann::json::object(); });
}
