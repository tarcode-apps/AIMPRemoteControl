#pragma once

#include <chrono>
#include <cstdint>
#include <functional>
#include <map>
#include <mutex>
#include <set>
#include <string>

#include "settings.h"

namespace httplib
{
	struct Request;
	struct Response;
}

class DigestAuthenticator
{
public:
	using Clock = std::function<std::chrono::system_clock::time_point()>;

	// `now` is the time the nonces are issued and aged by.
	explicit DigestAuthenticator(Clock now = std::chrono::system_clock::now);

	void SetSettings(Settings::AuthSettings settings);
	bool Authorize(const httplib::Request &req, httplib::Response &res) const;

private:
	static constexpr std::chrono::minutes NonceLifetime{15};
	static constexpr std::chrono::seconds FailedAttemptInterval{1};

	std::int64_t NowSeconds() const;
	std::string NonceMac(const std::string &ts) const;
	std::string MakeNonce() const;
	// 0 = invalid, 1 = valid, 2 = expired (challenge with stale=true)
	int CheckNonce(const std::string &nonce) const;
	void Challenge(httplib::Response &res, bool stale) const;

	Clock FNow;

	mutable std::mutex FMutex;
	Settings::AuthSettings FSettings;

	// Held while a header is verified; guards all that follows.
	mutable std::mutex FVerifyMutex;

	bool IsRateLimited(const std::string &address) const;
	void RecordFailure(const std::string &address) const;
	mutable std::map<std::string, std::chrono::steady_clock::time_point> FLastFailure;
	mutable std::chrono::steady_clock::time_point FLastFailurePrune;

	// The nonce counts each (nonce, cnonce) has signed with, kept while the nonce
	// is valid; a count used twice is refused.
	bool FirstUse(const std::string &nonce, const std::string &cnonce, std::uint32_t nc) const;
	struct SeenCounts
	{
		std::int64_t Issued = 0;
		std::set<std::uint32_t> Counts;
	};
	mutable std::map<std::string, SeenCounts> FSeen;
	mutable std::int64_t FLastSeenPrune = 0;
};
