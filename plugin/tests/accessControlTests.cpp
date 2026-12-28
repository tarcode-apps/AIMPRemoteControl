// AccessControl: whom the API lets in under each mode, how a device gets its session, what a device that manages
// connections may give to others, and the tickets that stand in for a token.
#include "access/accessControl.h"

#include <chrono>
#include <string>

#include "check.h"

namespace
{
	using Verdict = AccessControl::Verdict;
	using Result = AccessControl::Result;
	using State = AccessRequests::State;

	const std::string address = "192.168.1.5";

	AccessControl::Credentials WithToken(const std::string &token)
	{
		AccessControl::Credentials credentials;
		credentials.Token = token;
		credentials.Address = address;
		return credentials;
	}

	AccessControl::Credentials WithTicket(const std::string &ticket, const std::string &target)
	{
		AccessControl::Credentials credentials;
		credentials.Ticket = ticket;
		credentials.Resource = ResourceOfTarget(target);
		credentials.Address = address;
		return credentials;
	}

	// Lets a device in as the player's options page would, and returns its token.
	std::string LetIn(AccessControl &access, const std::string &name, const Permissions &granted)
	{
		const AccessControl::Asked asked = access.Ask(name, DeviceKind::Browser, address);
		access.Allow(asked.Made.Request.Id, granted, Permissions::All());
		return access.Tell(asked.Made.Secret, address)->Token;
	}
}

int main()
{
	std::chrono::system_clock::time_point now{std::chrono::hours(500000)};
	const auto clock = [&]
	{ return now; };

	Check("a token is read from its header", BearerToken("Bearer abc123") == "abc123");
	Check("whatever the case of the scheme and the spaces", BearerToken("bEARER   abc123") == "abc123");
	Check("another scheme has none", !BearerToken("Digest username=\"u\"") && !BearerToken("Basic dTpw"));
	Check("neither has a scheme alone", !BearerToken("Bearer") && !BearerToken("Bearer ") && !BearerToken("") && !BearerToken("Bearerabc"));

	Permissions defaults;
	defaults.DownloadTracks = true;
	Permissions manager = Permissions::All();
	Permissions uploader;
	uploader.UploadTracks = true;

	{
		AccessControl access(clock);
		int sessionChanges = 0, requestChanges = 0;
		access.OnSessionsChange([&]
								{ ++sessionChanges; });
		access.OnRequestsChange([&]
								{ ++requestChanges; });
		access.SetRules({AccessMode::Open, defaults, true});

		Check("the open mode lets a request in without a session", access.Admit({}).Verdict == Verdict::Open);
		Check("with the default permissions", access.PermissionsOf(std::nullopt) == defaults);
		Check("a token of no session is as none", access.Admit(WithToken("0123")).Verdict == Verdict::Open);

		access.SetRules({AccessMode::Approval, defaults, true});
		Check("the approval mode refuses a request without a session", access.Admit({}).Verdict == Verdict::Refused);
		Check("and one with a token of no session", access.Admit(WithToken("0123")).Verdict == Verdict::Refused);

		const AccessControl::Asked asked = access.Ask("Phone", DeviceKind::App, address);
		Check("a device asks to be let in", access.Requests().size() == 1 && requestChanges == 1);
		Check("and is told that only the player's computer can allow it", !asked.HasManagers);
		const std::optional<AccessControl::Told> waiting = access.Tell(asked.Made.Secret, address);
		Check("it waits", waiting && waiting->State == State::Pending && waiting->Token.empty());
		Check("nobody is in yet", access.Sessions().empty() && sessionChanges == 0);

		Check("the request is allowed", access.Allow(asked.Made.Request.Id, manager, Permissions::All()) == Result::Ok && requestChanges == 2);
		Check("the session opens when the device comes for it", access.Sessions().empty());
		Check("till then its row shows it allowed", access.Requests().size() == 1 && access.Requests().front().Allowed);
		const std::optional<AccessControl::Told> told = access.Tell(asked.Made.Secret, "192.168.1.6");
		Check("the device gets a token", told && told->State == State::Allowed && told->Token.size() == 64 && sessionChanges == 1);
		Check("and its row goes", access.Requests().empty() && requestChanges == 3);
		Check("once", !access.Tell(asked.Made.Secret, address));
		const AccessControl::Admission admission = access.Admit(WithToken(told->Token));
		Check("the token lets it in", admission.Verdict == Verdict::Session);
		Check("and its first use makes the session one to keep", sessionChanges == 2);
		const std::optional<Session> session = access.FindSession(admission.SessionId);
		Check("as the device that asked", session && session->Name == "Phone" && session->Kind == DeviceKind::App);
		Check("with what it was given", access.PermissionsOf(admission.SessionId) == manager);
		Check("it is renamed, the name fit for a list", access.Rename(admission.SessionId, "  My phone ") && access.FindSession(admission.SessionId)->Name == "My phone" && sessionChanges == 3);
		Check("not to nothing", !access.Rename(admission.SessionId, "   ") && access.FindSession(admission.SessionId)->Name == "My phone");
		Check("a session that is not there is not renamed", !access.Rename("0123", "Name"));
		access.SetRules({AccessMode::Open, defaults, true});
		Check("in the open mode too", access.Admit(WithToken(told->Token)).Verdict == Verdict::Session);
		access.SetRules({AccessMode::Approval, defaults, true});

		const AccessControl::Asked second = access.Ask("Laptop", DeviceKind::Browser, address);
		Check("the next device learns that a connected one can allow it", second.HasManagers && access.Tell(second.Made.Secret, address)->HasManagers);
		Check("a declined one learns so", access.Decline(second.Made.Request.Id) && access.Tell(second.Made.Secret, address)->State == State::Declined);
		Check("there is no declining twice", !access.Decline(second.Made.Request.Id));
		Check("a request that is not there cannot be allowed", access.Allow("0123", {}, Permissions::All()) == Result::NotFound);

		Check("a session is revoked", access.Revoke(admission.SessionId) && sessionChanges == 4);
		Check("its token is refused then", access.Admit(WithToken(told->Token)).Verdict == Verdict::Refused);
		Check("and it may do nothing", access.PermissionsOf(admission.SessionId) == Permissions() && !access.HasSession(admission.SessionId));
		Check("there is no revoking twice", !access.Revoke(admission.SessionId));

		const AccessControl::Asked third = access.Ask("Laptop", DeviceKind::Browser, address);
		Check("a request is allowed under a name of the allower's", access.Allow(third.Made.Request.Id, {}, Permissions::All(), " Guest\tlaptop ") == Result::Ok);
		const std::optional<AccessControl::Told> named = access.Tell(third.Made.Secret, address);
		Check("which its session has", named && named->State == State::Allowed &&
										  access.FindSession(access.Admit(WithToken(named->Token)).SessionId)->Name == "Guest laptop");
	}

	{
		AccessControl access(clock);
		access.SetRules({AccessMode::Approval, defaults, true});
		// Manages connections and uploads, nothing else.
		Permissions limited = uploader;
		limited.ManageConnections = true;

		const AccessControl::Asked asked = access.Ask("Guest", DeviceKind::Browser, address);
		Permissions wanted = uploader;
		wanted.PhysicalDeletion = true;
		Check("a device gives nothing it lacks itself", access.Allow(asked.Made.Request.Id, wanted, limited) == Result::NotHeld);
		Check("the request waits on", access.Requests().size() == 1 && access.Tell(asked.Made.Secret, address)->State == State::Pending);
		Check("it gives what it has", access.Allow(asked.Made.Request.Id, limited, limited) == Result::Ok);
		const std::string guestToken = access.Tell(asked.Made.Secret, address)->Token;
		const std::string guest = access.Admit(WithToken(guestToken)).SessionId;

		Permissions all = Permissions::All();
		const std::string owner = access.Admit(WithToken(LetIn(access, "Owner", all))).SessionId;
		Check("nor does it add what it lacks to a session", access.SetPermissions(guest, wanted, limited) == Result::NotHeld);
		Check("which keeps what it had", access.PermissionsOf(guest) == limited);
		Permissions fewer = all;
		fewer.Scheduler = false;
		Check("it may take away what it lacks itself", access.SetPermissions(owner, fewer, limited) == Result::Ok && access.PermissionsOf(owner) == fewer);
		Check("leaving the rest, which it lacks too", access.PermissionsOf(owner).PhysicalDeletion);
		Check("but not give it back", access.SetPermissions(owner, all, limited) == Result::NotHeld);
		Check("the options page gives anything", access.SetPermissions(guest, all, Permissions::All()) == Result::Ok && access.PermissionsOf(guest) == all);
		Check("a session that is not there has no permissions to set", access.SetPermissions("0123", {}, all) == Result::NotFound);

		Check("without sessions that manage, only the player's computer allows",
			  access.SetPermissions(guest, uploader, all) == Result::Ok && access.SetPermissions(owner, uploader, all) == Result::Ok &&
				  !access.Ask("Third", DeviceKind::Browser, address).HasManagers);
	}

	{
		AccessControl access(clock);
		access.SetRules({AccessMode::Approval, defaults, true});
		const std::string token = LetIn(access, "Browser", uploader);
		const std::string session = access.Admit(WithToken(token)).SessionId;
		const std::string events = "/api/v1/events";
		const std::string file = "/api/v1/playlists/%7B1%7D/items/file?uri=C%3A%5Ca.mp3&x=1";

		const std::string ticket = access.Ticket(session, ResourceOfTarget(events));
		Check("a ticket lets its session in", access.Admit(WithTicket(ticket, events)).SessionId == session);
		Check("again within its minute", access.Admit(WithTicket(ticket, events)).Verdict == Verdict::Session);
		Check("to its own resource only", access.Admit(WithTicket(ticket, "/api/v1/player")).Verdict == Verdict::Refused &&
											  access.Admit(WithTicket(ticket, events + "?x=1")).Verdict == Verdict::Refused);
		Check("a ticket is no token", access.Admit(WithToken(ticket)).Verdict == Verdict::Refused);
		Check("nor a token a ticket", access.Admit(WithTicket(token, events)).Verdict == Verdict::Refused);

		const std::string fileTicket = access.Ticket(session, ResourceOfTarget(file), Tickets::FileLifetime);
		Check("a resource is the same however it is written",
			  access.Admit(WithTicket(fileTicket, "/api/v1/playlists/{1}/items/file?x=1&uri=C:%5ca.mp3")).Verdict == Verdict::Session);
		Check("and another with another query", access.Admit(WithTicket(fileTicket, "/api/v1/playlists/%7B1%7D/items/file?uri=C%3A%5Cb.mp3&x=1")).Verdict == Verdict::Refused);

		now += std::chrono::seconds(59);
		Check("a ticket lives a minute", access.Admit(WithTicket(ticket, events)).Verdict == Verdict::Session);
		now += std::chrono::seconds(1);
		Check("and no longer", access.Admit(WithTicket(ticket, events)).Verdict == Verdict::Refused);
		now += std::chrono::hours(24) - std::chrono::minutes(1) - std::chrono::seconds(1);
		Check("one for a file lives a day", access.Admit(WithTicket(fileTicket, file)).Verdict == Verdict::Session);
		now += std::chrono::seconds(1);
		Check("and no longer either", access.Admit(WithTicket(fileTicket, file)).Verdict == Verdict::Refused);

		const std::string late = access.Ticket(session, ResourceOfTarget(events));
		access.Revoke(session);
		Check("a ticket ends with its session", access.Admit(WithTicket(late, events)).Verdict == Verdict::Refused);
		access.SetRules({AccessMode::Open, defaults, true});
		Check("and is as none where anyone is let in", access.Admit(WithTicket(late, events)).Verdict == Verdict::Open &&
													  access.Admit(WithToken(token)).Verdict == Verdict::Open);
	}

	{
		AccessControl access(clock);
		access.SetRules({AccessMode::Approval, defaults, true});
		const std::string token = LetIn(access, "Owner", manager);
		const AccessControl::Asked waiting = access.Ask("Waiting", DeviceKind::Browser, address);
		const AccessControl::Asked allowed = access.Ask("Allowed", DeviceKind::Browser, address);
		access.Allow(allowed.Made.Request.Id, uploader, manager);
		access.EndAll();
		Check("ending all sessions ends them", access.Sessions().empty() && access.Admit(WithToken(token)).Verdict == Verdict::Refused);
		Check("and the requests", access.Requests().empty() && !access.Tell(waiting.Made.Secret, address));
		Check("an allowed one that has not come for its session too", !access.Tell(allowed.Made.Secret, address) && access.Sessions().empty());
	}

	{
		Tickets tickets(clock);
		const RequestResource events = ResourceOfTarget("/api/v1/events");
		const std::string other = tickets.Issue("b2", events, Tickets::FileLifetime);
		const std::string first = tickets.Issue("a1", events, Tickets::FileLifetime);
		const std::string second = tickets.Issue("a1", events);
		for (std::size_t i = 2; i < Tickets::MaxSessionTickets; ++i)
			tickets.Issue("a1", events);
		Check("the tickets of a session are kept up to their limit", tickets.Redeem(first, events) == "a1" && tickets.Redeem(second, events) == "a1");
		const std::string last = tickets.Issue("a1", events);
		Check("beyond it its own first one gives way, though it would end last", !tickets.Redeem(first, events));
		Check("the others stay", tickets.Redeem(second, events) == "a1" && tickets.Redeem(last, events) == "a1");
		Check("and those of another session", tickets.Redeem(other, events) == "b2");
		now += std::chrono::minutes(1);
		const std::string fresh = tickets.Issue("a1", events);
		Check("those that ended make room", tickets.Redeem(fresh, events) == "a1" && !tickets.Redeem(second, events));
	}

	{
		Tickets tickets(clock);
		const RequestResource events = ResourceOfTarget("/api/v1/events");
		const std::string first = tickets.Issue("s0", events, Tickets::FileLifetime);
		for (std::size_t i = 1; i < Tickets::MaxTickets; ++i)
			tickets.Issue("s" + std::to_string(i / Tickets::MaxSessionTickets), events, Tickets::FileLifetime);
		Check("the tickets of all sessions are kept up to their limit", tickets.Redeem(first, events) == "s0");
		tickets.Issue("another", events);
		Check("beyond it the one issued first gives way", !tickets.Redeem(first, events));
	}

	Check("permissions are read from an object that names them all",
		  PermissionsFromJson(ToJson(manager)) == manager && PermissionsFromJson(ToJson(defaults)) == defaults);
	nlohmann::json partial = ToJson(defaults);
	partial.erase("scheduler");
	nlohmann::json extra = ToJson(defaults);
	extra["admin"] = true;
	nlohmann::json text = ToJson(defaults);
	text["scheduler"] = "yes";
	Check("and from no other", !PermissionsFromJson(partial) && !PermissionsFromJson(extra) && !PermissionsFromJson(text) &&
								   !PermissionsFromJson(nlohmann::json::array()) && !PermissionsFromJson(nullptr));

	Check("a resource has no order in its query", ResourceOfTarget("/a?x=1&y=2") == ResourceOfTarget("/a?y=2&x=1"));
	Check("an empty query is none", ResourceOfTarget("/a?") == ResourceOfTarget("/a"));
	return Finish();
}
