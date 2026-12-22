#include "accessControl.h"

#include <algorithm>
#include <stdexcept>

const char *ToText(AccessMode mode)
{
	switch (mode)
	{
	case AccessMode::Open:
		return "open";
	case AccessMode::Approval:
		return "approval";
	}
	throw std::invalid_argument("unknown access mode");
}

// RFC 6750 §2.1: the scheme in any case, spaces, the token up to the end.
std::optional<std::string> BearerToken(std::string_view authorization)
{
	constexpr std::string_view scheme = "bearer";
	const auto lower = [](char c)
	{ return c >= 'A' && c <= 'Z' ? static_cast<char>(c - 'A' + 'a') : c; };
	if (authorization.size() <= scheme.size() || authorization[scheme.size()] != ' ' ||
		!std::ranges::equal(authorization.substr(0, scheme.size()), scheme, {}, lower))
		return std::nullopt;
	const std::size_t start = authorization.find_first_not_of(' ', scheme.size());
	if (start == std::string_view::npos)
		return std::nullopt;
	return std::string(authorization.substr(start));
}

AccessControl::AccessControl(AccessClock now) : FSessions(now), FRequests(now), FTickets(now) {}

void AccessControl::SetRules(const AccessRules &rules)
{
	std::lock_guard lock(FRulesMutex);
	FRules = rules;
}

AccessRules AccessControl::Rules() const
{
	std::lock_guard lock(FRulesMutex);
	return FRules;
}

bool AccessControl::LoadSessions(const std::string &stored) { return FSessions.Load(stored); }
std::string AccessControl::StoredSessions() const { return FSessions.Stored(); }
void AccessControl::OnSessionsChange(std::function<void()> handler) { FSessions.OnChange(std::move(handler)); }
void AccessControl::OnRequestsChange(std::function<void()> handler) { FRequests.OnChange(std::move(handler)); }

AccessControl::Admission AccessControl::Admit(const Credentials &credentials)
{
	if (credentials.Token)
		if (const std::optional<Session> session = FSessions.Use(*credentials.Token, credentials.Address))
			return {Verdict::Session, session->Id};
	if (credentials.Ticket)
	{
		const std::optional<std::string> id = FTickets.Redeem(*credentials.Ticket, credentials.Resource);
		if (id && FSessions.Touch(*id, credentials.Address))
			return {Verdict::Session, *id};
	}
	switch (Rules().Mode)
	{
	case AccessMode::Open:
		return {Verdict::Open, {}};
	case AccessMode::Approval:
		return {Verdict::Refused, {}};
	}
	throw std::invalid_argument("unknown access mode");
}

bool AccessControl::HasSession(const std::string &id) const { return FSessions.Has(id); }
std::optional<Session> AccessControl::FindSession(const std::string &id) const { return FSessions.Find(id); }
std::optional<std::string> AccessControl::ProveSession(const std::string &tokenId, const std::string &nonce) const
{
	return FSessions.Prove(tokenId, nonce);
}

Permissions AccessControl::PermissionsOf(const std::optional<std::string> &sessionId) const
{
	if (!sessionId)
		return Rules().Defaults;
	const std::optional<Session> session = FSessions.Find(*sessionId);
	return session ? session->Granted : Permissions();
}

AccessControl::Asked AccessControl::Ask(const std::string &name, DeviceKind kind, const std::string &address, const std::string &host)
{
	return {FRequests.Make(name, kind, address, host), FSessions.AnyManager()};
}

std::optional<AccessControl::Told> AccessControl::Tell(const std::string &secret, const std::string &address)
{
	std::lock_guard lock(FStepsMutex);
	const std::optional<AccessRequests::Answer> answer = FRequests.Ask(secret);
	if (!answer)
		return std::nullopt;
	Told told{answer->State, {}, FSessions.AnyManager()};
	if (answer->State == AccessRequests::State::Allowed)
		told.Token = FSessions.Open(answer->Request.Name, answer->Request.Kind, answer->Granted, address).Token;
	return told;
}

bool AccessControl::Withdraw(const std::string &secret) { return FRequests.Withdraw(secret); }

std::string AccessControl::Ticket(const std::string &sessionId, const RequestResource &resource, std::chrono::seconds lifetime)
{
	return FTickets.Issue(sessionId, resource, lifetime);
}

std::vector<AccessRequest> AccessControl::Requests() { return FRequests.Rows(); }

void AccessControl::Sweep()
{
	FRequests.Rows();
	FSessions.DropUnconfirmed();
}
std::vector<Session> AccessControl::Sessions() const { return FSessions.List(); }

AccessControl::Result AccessControl::Allow(const std::string &requestId, const Permissions &granted, const Permissions &by,
										  const std::string &name)
{
	if (GivesBeyond(granted, {}, by))
		return Result::NotHeld;
	std::lock_guard lock(FStepsMutex);
	return FRequests.Allow(requestId, granted, name) ? Result::Ok : Result::NotFound;
}

bool AccessControl::Decline(const std::string &requestId) { return FRequests.Decline(requestId); }

AccessControl::Result AccessControl::SetPermissions(const std::string &sessionId, const Permissions &granted, const Permissions &by)
{
	std::lock_guard lock(FStepsMutex);
	const std::optional<Session> session = FSessions.Find(sessionId);
	if (!session)
		return Result::NotFound;
	if (GivesBeyond(granted, session->Granted, by))
		return Result::NotHeld;
	return FSessions.SetPermissions(sessionId, granted) ? Result::Ok : Result::NotFound;
}

bool AccessControl::Rename(const std::string &sessionId, const std::string &name) { return FSessions.Rename(sessionId, name); }
bool AccessControl::Revoke(const std::string &sessionId) { return FSessions.Close(sessionId); }

void AccessControl::EndAll()
{
	std::lock_guard lock(FStepsMutex);
	FRequests.Clear();
	FSessions.CloseAll();
}
