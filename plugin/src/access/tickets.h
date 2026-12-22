#pragma once

#include <chrono>
#include <cstddef>
#include <cstdint>
#include <functional>
#include <map>
#include <mutex>
#include <optional>
#include <string>

#include "accessClock.h"
#include "server/requestResource.h"

// Tickets stand in for a session's token where a request cannot carry a header: an event stream and a link to a
// file, which the browser requests itself. A ticket is a random string that names one resource and lives for a
// time; within it it may be used again, as a browser asks again for a file it saves. The time is checked when a
// request begins: a file that is being sent is sent to its end.
class Tickets
{
public:
	// Of a ticket for a request the client makes at once.
	static constexpr std::chrono::minutes Lifetime{1};
	// Of a ticket in a link a browser saves a file by: it goes on with the file after a pause, a lost connection or
	// a night asleep. What the link gives is that one file, to who could read the token as well.
	static constexpr std::chrono::hours FileLifetime{24};
	// Beyond it a new ticket pushes out the one issued first. Not the one that ends first, which would be the
	// newest of the short ones.
	static constexpr std::size_t MaxTickets = 4096;
	// Of one session, which pushes out its own first one beyond it: no session takes the tickets of the others.
	static constexpr std::size_t MaxSessionTickets = 1024;

	explicit Tickets(AccessClock now = std::chrono::system_clock::now);

	std::string Issue(const std::string &sessionId, const RequestResource &resource, std::chrono::seconds lifetime = Lifetime);
	// The session the ticket was issued to, when it is a ticket for this resource.
	std::optional<std::string> Redeem(const std::string &ticket, const RequestResource &resource);

private:
	struct Ticket
	{
		std::string SessionId;
		RequestResource Resource;
		std::int64_t Ends = 0;
		// Its place in the order of issue.
		std::uint64_t Number = 0;
	};


	AccessClock FNow;
	std::mutex FMutex;
	std::map<std::string, Ticket> FTickets;
	std::uint64_t FIssued = 0;
};
