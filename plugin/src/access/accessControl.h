#pragma once

#include <chrono>
#include <functional>
#include <mutex>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

#include "accessClock.h"
#include "accessRequests.h"
#include "accessRules.h"
#include "server/requestResource.h"
#include "sessions.h"
#include "tickets.h"

// The token of an "Authorization: Bearer" header; none for another scheme.
std::optional<std::string> BearerToken(std::string_view authorization);

// Who may use the API: the sessions of the devices, the requests of new ones and the rules both follow. The
// server asks it about every request, the API and the player's options page manage the devices through it.
class AccessControl
{
public:
	explicit AccessControl(AccessClock now = std::chrono::system_clock::now);

	void SetRules(const AccessRules &rules);
	AccessRules Rules() const;

	// The sessions as the profile keeps them.
	// False when something of them could not be read and was left out.
	bool LoadSessions(const std::string &stored);
	std::string StoredSessions() const;

	// After a session was opened, closed, renamed or given other permissions, and after the rows of the requests
	// changed. Called on the thread of the change.
	void OnSessionsChange(std::function<void()> handler);
	void OnRequestsChange(std::function<void()> handler);

	// What a request to the API shows for itself. A token or a ticket of no session is as none: a device keeps the
	// token of a session that was ended, and of another player that had its address.
	struct Credentials
	{
		std::optional<std::string> Token;
		// Of the query; the resource is the request's without it.
		std::optional<std::string> Ticket;
		RequestResource Resource;
		std::string Address;
	};
	enum class Verdict
	{
		// Of the session named beside it.
		Session,
		// Without a session, as the open mode lets anyone.
		Open,
		// A session is needed and none was named.
		Refused
	};
	struct Admission
	{
		AccessControl::Verdict Verdict = AccessControl::Verdict::Refused;
		std::string SessionId;
	};
	Admission Admit(const Credentials &credentials);

	bool HasSession(const std::string &id) const;
	std::optional<Session> FindSession(const std::string &id) const;
	// Sessions::Prove.
	std::optional<std::string> ProveSession(const std::string &tokenId, const std::string &nonce) const;
	// Of the session, of a request without one the default ones, of a session that is gone none.
	Permissions PermissionsOf(const std::optional<std::string> &sessionId) const;

	// What a device does for itself.

	struct Asked
	{
		AccessRequests::Made Made;
		// Whether a connected device could allow the request, not the player's computer alone.
		bool HasManagers = false;
	};
	// `host` as AccessRequest has it.
	Asked Ask(const std::string &name, DeviceKind kind, const std::string &address, const std::string &host = {});

	struct Told
	{
		AccessRequests::State State = AccessRequests::State::Pending;
		// With Allowed: of the session opened with this answer.
		std::string Token;
		bool HasManagers = false;
	};
	// None for a request that is not there.
	std::optional<Told> Tell(const std::string &secret, const std::string &address);
	bool Withdraw(const std::string &secret);
	std::string Ticket(const std::string &sessionId, const RequestResource &resource, std::chrono::seconds lifetime = Tickets::Lifetime);

	// What is done to the devices, by the player's options page or by a session that manages connections. `by`
	// are the permissions of who does it: none may be given that it lacks itself.

	enum class Result
	{
		Ok,
		NotFound,
		NotHeld
	};
	// Those that wait for an answer, and those allowed whose devices have not come for their sessions yet.
	std::vector<AccessRequest> Requests();
	// Lets go the requests that grew too old and the sessions whose devices never used their tokens: neither is
	// noticed otherwise until somebody looks.
	void Sweep();
	std::vector<Session> Sessions() const;
	// `name`, when not empty, names the device's session in place of the name it asked with.
	Result Allow(const std::string &requestId, const Permissions &granted, const Permissions &by, const std::string &name = {});
	bool Decline(const std::string &requestId);
	Result SetPermissions(const std::string &sessionId, const Permissions &granted, const Permissions &by);
	bool Rename(const std::string &sessionId, const std::string &name);
	bool Revoke(const std::string &sessionId);
	// Every session and every request: all devices ask again.
	void EndAll();

private:
	mutable std::mutex FRulesMutex;
	AccessRules FRules;
	// Held over what takes two of the lists below, so that ending all sessions leaves none opening.
	std::mutex FStepsMutex;
	::Sessions FSessions;
	AccessRequests FRequests;
	Tickets FTickets;
};
