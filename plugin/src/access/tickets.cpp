#include "tickets.h"

#include <algorithm>
#include <utility>

#include "randomBytes.h"

namespace
{
	constexpr std::size_t TicketBytes = 16;
}

Tickets::Tickets(AccessClock now) : FNow(std::move(now)) {}

std::string Tickets::Issue(const std::string &sessionId, const RequestResource &resource, std::chrono::seconds lifetime)
{
	std::string ticket = RandomHex(TicketBytes);
	const std::int64_t now = MillisecondsNow(FNow);
	std::lock_guard lock(FMutex);
	std::erase_if(FTickets, [&](const auto &entry)
				  { return entry.second.Ends <= now; });
	const auto own = [&](const auto &entry)
	{ return entry.second.SessionId == sessionId; };
	const auto first = [&](auto among)
	{
		auto out = FTickets.end();
		for (auto entry = FTickets.begin(); entry != FTickets.end(); ++entry)
			if (among(*entry) && (out == FTickets.end() || entry->second.Number < out->second.Number))
				out = entry;
		return out;
	};
	if (static_cast<std::size_t>(std::ranges::count_if(FTickets, own)) >= MaxSessionTickets)
		FTickets.erase(first(own));
	else if (FTickets.size() >= MaxTickets)
		FTickets.erase(first([](const auto &)
							 { return true; }));
	FTickets[ticket] = {sessionId, resource, now + std::chrono::duration_cast<std::chrono::milliseconds>(lifetime).count(), ++FIssued};
	return ticket;
}

std::optional<std::string> Tickets::Redeem(const std::string &ticket, const RequestResource &resource)
{
	const std::int64_t now = MillisecondsNow(FNow);
	std::lock_guard lock(FMutex);
	const auto found = FTickets.find(ticket);
	if (found == FTickets.end() || found->second.Ends <= now || found->second.Resource != resource)
		return std::nullopt;
	return found->second.SessionId;
}
