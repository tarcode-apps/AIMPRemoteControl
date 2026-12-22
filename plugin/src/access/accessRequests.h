#pragma once

#include <chrono>
#include <cstddef>
#include <cstdint>
#include <functional>
#include <mutex>
#include <optional>
#include <string>
#include <vector>

#include "accessClock.h"
#include "device.h"
#include "permissions.h"

// A device asking to be let in, as a row of the list shows it.
struct AccessRequest
{
	// Names the row to who allows or declines it; no secret.
	std::string Id;
	std::string Name;
	DeviceKind Kind = DeviceKind::Browser;
	std::string Address;
	// The name the request was sent to, when it is none of the computer's: that of a proxy in front of the
	// player, or of another site that pointed its name at the player and asks for itself. Empty for a request sent
	// to an address or to a name of the computer.
	std::string Host;
	// Milliseconds since 1970.
	std::int64_t Created = 0;
	// Allowed, and the device has not come for its session yet: it does when it next asks for its answer. The row
	// stays until then, with the name the session will have, so that who allowed it sees what happens.
	bool Allowed = false;
};

// The requests of devices to be let in, kept in memory. A request has two numbers: the secret one, which only
// the device knows and learns its answer by, and the open one of its row. Anyone in the network may make one, so
// the list is short and a new request pushes an old one out, of the address that holds the most rows: one address
// cannot take the whole list.
class AccessRequests
{
public:
	static constexpr std::size_t MaxPending = 8;
	static constexpr std::chrono::minutes Lifetime{10};
	// Answers the devices have not come for yet.
	static constexpr std::size_t MaxAnswered = 32;

	explicit AccessRequests(AccessClock now = std::chrono::system_clock::now);

	// Called after the rows changed: by what was done to them, and by a request's age, which is noticed when the
	// list is next looked at. On the thread that changed or looked, outside the lock.
	void OnChange(std::function<void()> handler);

	struct Made
	{
		std::string Secret;
		AccessRequest Request;
	};
	Made Make(const std::string &name, DeviceKind kind, const std::string &address, const std::string &host = {});

	enum class State
	{
		Pending,
		Allowed,
		Declined
	};
	struct Answer
	{
		AccessRequests::State State = AccessRequests::State::Pending;
		// With Allowed.
		Permissions Granted;
		AccessRequest Request;
	};
	// What the device learns by its secret; none for a request that is not there: never made, withdrawn, pushed
	// out or too old. An answer other than Pending is told once: the request is gone with it. An answer waits for
	// its device as long as a request lives, counted from the answer.
	std::optional<Answer> Ask(const std::string &secret);
	bool Withdraw(const std::string &secret);

	// The rows waiting for an answer and those allowed whose devices have not come yet, oldest first.
	std::vector<AccessRequest> Rows();
	// `name`, when not empty, is the one the device's session gets in place of the name it asked with.
	bool Allow(const std::string &id, const Permissions &granted, const std::string &name = {});
	bool Decline(const std::string &id);
	void Clear();

private:
	struct Entry
	{
		AccessRequest Request;
		std::string SecretHash;
		AccessRequests::State State = AccessRequests::State::Pending;
		Permissions Granted;
		// When it was answered, in milliseconds since 1970.
		std::int64_t Answered = 0;
	};

	static bool Shown(const Entry &entry);
	// Whether a row went.
	bool DropOld();
	void PushOut();
	bool Resolve(const std::string &id, State state, const Permissions &granted, const std::string &name);
	void Changed();

	AccessClock FNow;
	std::mutex FMutex;
	// Oldest first.
	std::vector<Entry> FEntries;
	std::function<void()> FOnChange;
};
