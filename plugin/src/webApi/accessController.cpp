#include "accessController.h"

#include <algorithm>
#include <optional>
#include <stdexcept>
#include <string>

#include <nlohmann/json.hpp>

#include "access/accessControl.h"
#include "playlistsController.h"
#include "server/apiErrors.h"
#include "server/requestResource.h"
#include "server/requestScope.h"

namespace
{
	// The longest target of a request the server takes (CPPHTTPLIB_REQUEST_URI_MAX_LENGTH): a ticket for a longer one
	// could never be used, and its resource would only be kept.
	constexpr std::size_t MaxTicketPath = 8192;

	std::string RequiredString(const nlohmann::json &body, const char *name)
	{
		if (!body.is_object())
			throw ApiError(400, "invalidBody");
		const auto value = body.find(name);
		if (value == body.end() || !value->is_string() || value->get_ref<const std::string &>().empty())
			throw ApiError(400, "invalidBody");
		return value->get<std::string>();
	}

	bool IsHex(const std::string &text, std::size_t length)
	{
		return text.size() == length && std::ranges::all_of(text, [](char c)
															{ return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'); });
	}

	const char *ToText(AccessRequests::State state)
	{
		switch (state)
		{
		case AccessRequests::State::Pending:
			return "pending";
		case AccessRequests::State::Allowed:
			return "allowed";
		case AccessRequests::State::Declined:
			return "declined";
		}
		throw std::invalid_argument("unknown request state");
	}
}

void webapi::AccessController::Register(IEndpointRouteBuilder &endpoints)
{
	// How the player sees the device, for it to show before it asks: as its request would have it.
	endpoints.MapPublicApi(HttpMethod::Get, "/api/v1/access/device", [](const ApiRequest &) -> nlohmann::json
				 {
		const std::string host = OneLine(requestScope::ForeignHost(), MaxHostNameBytes);
		return {{"address", requestScope::ClientAddress()}, {"host", host.empty() ? nlohmann::json(nullptr) : nlohmann::json(host)}}; });

	endpoints.MapPublicApi(HttpMethod::Post, "/api/v1/access/requests", [&access = FAccess](const ApiRequest &request) -> nlohmann::json
				 {
		const std::string name = DeviceName(RequiredString(request.Body, "name"));
		const std::optional<DeviceKind> kind = DeviceKindFromText(RequiredString(request.Body, "kind"));
		if (name.empty() || !kind)
			throw ApiError(400, "invalidBody");
		const std::string host = OneLine(requestScope::ForeignHost(), MaxHostNameBytes);
		const AccessControl::Asked asked = access.Ask(name, *kind, requestScope::ClientAddress(), host);
		const AccessRequest &row = asked.Made.Request;
		return {{"id", row.Id}, {"secret", asked.Made.Secret}, {"name", row.Name}, {"address", row.Address},
				{"host", row.Host.empty() ? nlohmann::json(nullptr) : nlohmann::json(row.Host)}, {"hasManagers", asked.HasManagers}}; });

	endpoints.MapPublicApi(HttpMethod::Post, "/api/v1/access/requests/state", [&access = FAccess](const ApiRequest &request) -> nlohmann::json
				 {
		const std::optional<AccessControl::Told> told = access.Tell(RequiredString(request.Body, "secret"), requestScope::ClientAddress());
		if (!told)
			throw ApiError(404, "accessRequestNotFound");
		nlohmann::json answer = {{"state", ToText(told->State)}};
		switch (told->State)
		{
		case AccessRequests::State::Pending:
			answer["hasManagers"] = told->HasManagers;
			break;
		case AccessRequests::State::Allowed:
			answer["token"] = told->Token;
			break;
		case AccessRequests::State::Declined:
			break;
		}
		return answer; });

	// Asked by a device before it tells its token over plain HTTP, where another player may have the address.
	endpoints.MapPublicApi(HttpMethod::Post, "/api/v1/access/proof", [&access = FAccess](const ApiRequest &request) -> nlohmann::json
				 {
		const std::string tokenId = RequiredString(request.Body, "tokenId");
		const std::string nonce = RequiredString(request.Body, "nonce");
		if (!IsHex(tokenId, 64) || !IsHex(nonce, 32))
			throw ApiError(400, "invalidBody");
		const std::optional<std::string> proof = access.ProveSession(tokenId, nonce);
		if (!proof)
			throw ApiError(404, "sessionNotFound");
		return {{"proof", *proof}}; });

	endpoints.MapPublicApi(HttpMethod::Post, "/api/v1/access/requests/withdraw", [&access = FAccess](const ApiRequest &request) -> nlohmann::json
				 {
		access.Withdraw(RequiredString(request.Body, "secret"));
		return nlohmann::json::object(); });

	endpoints.MapApi(HttpMethod::Get, "/api/v1/access", [&access = FAccess](const ApiRequest &) -> nlohmann::json
			   {
		nlohmann::json session = nullptr;
		if (const std::optional<std::string> id = requestScope::SessionId())
			if (const std::optional<Session> mine = access.FindSession(*id))
				session = {{"id", mine->Id}, {"name", mine->Name}, {"kind", ::ToText(mine->Kind)}, {"created", mine->Created}};
		return {{"mode", ::ToText(access.Rules().Mode)}, {"session", session}, {"permissions", ToJson(requestScope::Permissions())}}; });

	endpoints.MapApi(HttpMethod::Delete, "/api/v1/access/session", [&access = FAccess](const ApiRequest &) -> nlohmann::json
			   {
		const std::optional<std::string> id = requestScope::SessionId();
		if (!id || !access.Revoke(*id))
			throw ApiError(404, "sessionNotFound");
		return nlohmann::json::object(); });

	endpoints.MapApi(HttpMethod::Post, "/api/v1/access/tickets", [&access = FAccess](const ApiRequest &request) -> nlohmann::json
			   {
		const std::string path = RequiredString(request.Body, "path");
		if (!path.starts_with("/api/") || path.size() > MaxTicketPath)
			throw ApiError(400, "invalidBody");
		const std::optional<std::string> id = requestScope::SessionId();
		if (!id)
			throw ApiError(404, "sessionNotFound");
		const RequestResource resource = ResourceOfTarget(path);
		const bool file = PlaylistsController::IsItemFile(resource.Path);
		return {{"ticket", access.Ticket(*id, resource, file ? Tickets::FileLifetime : Tickets::Lifetime)}}; });
}
