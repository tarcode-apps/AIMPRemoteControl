#include "accessRequests.h"

#include <algorithm>
#include <map>
#include <utility>

#include "randomBytes.h"
#include "sha256.h"

namespace
{
	constexpr std::size_t SecretBytes = 32;
	constexpr std::size_t IdBytes = 8;
}

AccessRequests::AccessRequests(AccessClock now) : FNow(std::move(now)) {}

void AccessRequests::OnChange(std::function<void()> handler)
{
	std::lock_guard lock(FMutex);
	FOnChange = std::move(handler);
}

void AccessRequests::Changed()
{
	std::function<void()> handler;
	{
		std::lock_guard lock(FMutex);
		handler = FOnChange;
	}
	if (handler)
		handler();
}

// A declined request has no row: it only waits to tell its device.
bool AccessRequests::Shown(const Entry &entry) { return entry.State != State::Declined; }

bool AccessRequests::DropOld()
{
	const std::int64_t oldest = MillisecondsNow(FNow) - std::chrono::duration_cast<std::chrono::milliseconds>(Lifetime).count();
	bool row = false;
	std::erase_if(FEntries, [&](const Entry &entry)
				  {
		if ((entry.State == State::Pending ? entry.Request.Created : entry.Answered) > oldest)
			return false;
		row = row || Shown(entry);
		return true; });
	return row;
}

// Makes room for a row: the oldest one goes, of the address that holds the most; of addresses that hold as many,
// the one whose oldest row is older.
void AccessRequests::PushOut()
{
	std::map<std::string, std::size_t> rows;
	for (const Entry &entry : FEntries)
		if (entry.State == State::Pending)
			++rows[entry.Request.Address];
	auto out = FEntries.end();
	for (auto entry = FEntries.begin(); entry != FEntries.end(); ++entry)
		if (entry->State == State::Pending &&
			(out == FEntries.end() || rows[entry->Request.Address] > rows[out->Request.Address]))
			out = entry;
	if (out != FEntries.end())
		FEntries.erase(out);
}

AccessRequests::Made AccessRequests::Make(const std::string &name, DeviceKind kind, const std::string &address, const std::string &host)
{
	Made made;
	made.Secret = RandomHex(SecretBytes);
	made.Request = {RandomHex(IdBytes), name, kind, address, host, MillisecondsNow(FNow)};
	{
		std::lock_guard lock(FMutex);
		DropOld();
		const auto pending = std::ranges::count(FEntries, State::Pending, &Entry::State);
		if (static_cast<std::size_t>(pending) >= MaxPending)
			PushOut();
		FEntries.push_back({made.Request, Sha256Hex(made.Secret), State::Pending, {}, 0});
	}
	Changed();
	return made;
}

std::optional<AccessRequests::Answer> AccessRequests::Ask(const std::string &secret)
{
	const std::string hash = Sha256Hex(secret);
	std::optional<Answer> answer;
	bool went = false;
	{
		std::lock_guard lock(FMutex);
		went = DropOld();
		const auto entry = std::ranges::find(FEntries, hash, &Entry::SecretHash);
		if (entry != FEntries.end())
		{
			answer = Answer{entry->State, entry->Granted, entry->Request};
			if (entry->State != State::Pending)
			{
				went = went || Shown(*entry);
				FEntries.erase(entry);
			}
		}
	}
	if (went)
		Changed();
	return answer;
}

bool AccessRequests::Withdraw(const std::string &secret)
{
	const std::string hash = Sha256Hex(secret);
	bool shown = false;
	{
		std::lock_guard lock(FMutex);
		const auto entry = std::ranges::find(FEntries, hash, &Entry::SecretHash);
		if (entry == FEntries.end())
			return false;
		shown = Shown(*entry);
		FEntries.erase(entry);
	}
	if (shown)
		Changed();
	return true;
}

std::vector<AccessRequest> AccessRequests::Rows()
{
	std::vector<AccessRequest> rows;
	bool aged = false;
	{
		std::lock_guard lock(FMutex);
		aged = DropOld();
		for (const Entry &entry : FEntries)
			if (Shown(entry))
				rows.push_back(entry.Request);
	}
	if (aged)
		Changed();
	return rows;
}

bool AccessRequests::Resolve(const std::string &id, State state, const Permissions &granted, const std::string &name)
{
	bool aged = false;
	bool found = false;
	{
		std::lock_guard lock(FMutex);
		aged = DropOld();
		const auto entry = std::ranges::find_if(FEntries, [&](const Entry &e)
												{ return e.State == State::Pending && e.Request.Id == id; });
		found = entry != FEntries.end();
		if (found)
		{
			entry->State = state;
			entry->Request.Allowed = state == State::Allowed;
			entry->Granted = granted;
			if (!name.empty())
				entry->Request.Name = name;
			entry->Answered = MillisecondsNow(FNow);
			// Beyond the cap an answer goes that its device has not come for, never the one just given: a declined
			// one, which has no row, before an allowed one, and of these the one that has waited longest.
			auto out = FEntries.end();
			std::size_t answered = 0;
			for (auto other = FEntries.begin(); other != FEntries.end(); ++other)
			{
				if (other->State == State::Pending)
					continue;
				++answered;
				const auto rank = [](const Entry &e)
				{ return std::pair(e.State == State::Allowed, e.Answered); };
				if (other != entry && (out == FEntries.end() || rank(*other) < rank(*out)))
					out = other;
			}
			if (answered > MaxAnswered && out != FEntries.end())
				FEntries.erase(out);
		}
	}
	if (found || aged)
		Changed();
	return found;
}

bool AccessRequests::Allow(const std::string &id, const Permissions &granted, const std::string &name)
{
	return Resolve(id, State::Allowed, granted, DeviceName(name));
}

bool AccessRequests::Decline(const std::string &id)
{
	return Resolve(id, State::Declined, {}, {});
}

void AccessRequests::Clear()
{
	bool shown = false;
	{
		std::lock_guard lock(FMutex);
		shown = std::ranges::any_of(FEntries, Shown);
		FEntries.clear();
	}
	if (shown)
		Changed();
}
