#pragma once

#include <chrono>
#include <cstdint>
#include <functional>
#include <mutex>
#include <optional>
#include <string>
#include <vector>

#include "accessClock.h"
#include "device.h"
#include "permissions.h"

// A device that was let in. Times are milliseconds since 1970.
struct Session
{
	// Names the session in the lists; no secret.
	std::string Id;
	std::string Name;
	DeviceKind Kind = DeviceKind::Browser;
	Permissions Granted;
	std::int64_t Created = 0;
	std::int64_t LastUsed = 0;
	// Where its last request came from.
	std::string LastAddress;
};

// The sessions of the devices. A session has no term: it ends when it is closed. Of its token only the hash is
// kept, so that the list, which lies in the player's profile, lets nobody in. A session is kept for good once its
// device has used the token: before that the device may not have it, as when the answer that told it was lost on
// its way, and the session would stay without a device.
class Sessions
{
public:
	// How long a session whose token has not been used waits for its device.
	static constexpr std::chrono::minutes UnconfirmedLifetime{10};

	explicit Sessions(AccessClock now = std::chrono::system_clock::now);

	// The list as the profile keeps it, without the sessions whose tokens have not been used. A session that cannot
	// be read is none: its device asks again. False when something of the list was left out, for the caller to say so.
	bool Load(const std::string &stored);
	std::string Stored() const;

	// Called after a session was opened, closed, renamed or given other permissions, and after the first use of its
	// token, which makes it one to keep; not after any other use. On the thread of the change, outside the lock.
	void OnChange(std::function<void()> handler);

	struct Opened
	{
		// Told to the device once and kept nowhere.
		std::string Token;
		::Session Session;
	};
	Opened Open(const std::string &name, DeviceKind kind, const Permissions &granted, const std::string &address);

	// The session of a token; counts as its use.
	std::optional<Session> Use(const std::string &token, const std::string &address);
	// Closes the sessions whose tokens were not used for UnconfirmedLifetime after they were opened.
	void DropUnconfirmed();
	// What tells the device of a token that this player has its session, before the device tells the token to whoever
	// is at the address: the HMAC-SHA-256 of `nonce` by the hash of the token, which only the two have. `tokenId`,
	// the SHA-256 of that hash, names the session without telling the hash. No use of the token.
	std::optional<std::string> Prove(const std::string &tokenId, const std::string &nonce) const;
	// Counts a use of the session; false when there is none.
	bool Touch(const std::string &id, const std::string &address);

	bool Has(const std::string &id) const;
	std::optional<Session> Find(const std::string &id) const;
	// Oldest first.
	std::vector<Session> List() const;
	bool AnyManager() const;

	bool SetPermissions(const std::string &id, const Permissions &granted);
	// False for a session that is not there and for a name that is nothing once fit for a list.
	bool Rename(const std::string &id, const std::string &name);
	bool Close(const std::string &id);
	void CloseAll();

private:
	struct Entry
	{
		::Session Session;
		std::string TokenHash;
		// Its token has been used.
		bool Confirmed = true;
	};

	Entry *FindEntry(const std::string &id);
	const Entry *FindEntry(const std::string &id) const;
	void Changed();

	AccessClock FNow;
	mutable std::mutex FMutex;
	std::vector<Entry> FEntries;
	std::function<void()> FOnChange;
};
