#include "digestAuthenticator.h"

#include <algorithm>
#include <charconv>
#include <map>
#include <optional>
#include <set>
#include <stdexcept>
#include <string_view>
#include <utility>

#include <httplib.h>

#include "md5.h"

namespace
{
	char Lower(char c)
	{
		return c >= 'A' && c <= 'Z' ? static_cast<char>(c - 'A' + 'a') : c;
	}

	// The parameters of Digest credentials (RFC 7235 §2.1, RFC 7616 §3.4): names
	// in small letters, values without their quotes and with the quoted pairs
	// undone. Empty for another scheme and for a header that is no such list: a
	// quoted value left open, a parameter without a name or "=", one named twice.
	std::map<std::string, std::string> ParseDigestHeader(std::string_view header)
	{
		const auto isSpace = [](char c) { return c == ' ' || c == '\t'; };
		std::size_t at = 0;
		const auto skipSpaces = [&]
		{
			while (at < header.size() && isSpace(header[at]))
				++at;
		};

		skipSpaces();
		const std::size_t schemeStart = at;
		while (at < header.size() && !isSpace(header[at]))
			++at;
		const std::string_view scheme = header.substr(schemeStart, at - schemeStart);
		if (!std::ranges::equal(scheme, std::string_view("digest"), {}, Lower))
			return {};

		std::map<std::string, std::string> out;
		while (true)
		{
			// Empty elements of the list are allowed, as RFC 9110 §5.6.1 has it.
			while (at < header.size() && (isSpace(header[at]) || header[at] == ','))
				++at;
			if (at == header.size())
				return out;

			std::string name;
			while (at < header.size() && header[at] != '=' && header[at] != ',' && !isSpace(header[at]))
				name += Lower(header[at++]);
			skipSpaces();
			if (name.empty() || at == header.size() || header[at] != '=')
				return {};
			++at;
			skipSpaces();

			std::string value;
			if (at < header.size() && header[at] == '"')
			{
				for (++at;; ++at)
				{
					if (at == header.size())
						return {};
					if (header[at] == '"')
						break;
					if (header[at] == '\\' && ++at == header.size())
						return {};
					value += header[at];
				}
				++at;
				skipSpaces();
				if (at < header.size() && header[at] != ',')
					return {};
			}
			else
			{
				const std::size_t start = at;
				while (at < header.size() && header[at] != ',')
					++at;
				std::size_t end = at;
				while (end > start && isSpace(header[end - 1]))
					--end;
				value = header.substr(start, end - start);
			}
			if (!out.emplace(std::move(name), std::move(value)).second)
				return {};
		}
	}

	// RFC 7616 §3.4.6: the signed uri must name the resource the request line
	// does, which a proxy may rewrite on the way. Both are read as the server reads
	// a request, the path decoded and the query as parameters, so "/a?" is "/a"
	// and "%7B" is "%7b".
	std::multiset<std::pair<std::string, std::string>> Unordered(const httplib::Params &params)
	{
		std::multiset<std::pair<std::string, std::string>> out;
		for (const auto &[name, value] : params)
			out.emplace(name, value);
		return out;
	}

	bool SameResource(const std::string &digestUri, const httplib::Request &req)
	{
		std::string target = digestUri;
		// Android's DownloadManager signs the absolute URL ("http://host:port/path").
		// A path is none, whatever its query holds.
		if (const auto scheme = target.find("://"); scheme != std::string::npos && !target.starts_with('/'))
		{
			const auto slash = target.find('/', scheme + 3);
			target = slash == std::string::npos ? std::string("/") : target.substr(slash);
		}
		target.erase(std::min(target.find('#'), target.size()));
		const auto question = target.find('?');
		httplib::Params params;
		if (question != std::string::npos)
			httplib::detail::parse_query_text(target.substr(question + 1), params);
		return httplib::decode_path_component(target.substr(0, question)) == req.path &&
			   Unordered(params) == Unordered(req.params);
	}

	// The eight hex digits of a Digest nonce count.
	std::optional<std::uint32_t> ParseNc(const std::string &text)
	{
		std::uint32_t value = 0;
		const auto [end, error] = std::from_chars(text.data(), text.data() + text.size(), value, 16);
		if (text.empty() || error != std::errc() || end != text.data() + text.size())
			return std::nullopt;
		return value;
	}

	bool EqualConstantTime(const std::string &a, const std::string &b)
	{
		unsigned char diff = a.size() == b.size() ? 0 : 1;
		for (std::size_t i = 0; i < a.size() && i < b.size(); ++i)
			diff |= static_cast<unsigned char>(a[i]) ^ static_cast<unsigned char>(b[i]);
		return diff == 0;
	}
}

DigestAuthenticator::DigestAuthenticator(Clock now) : FNow(std::move(now)) {}

std::int64_t DigestAuthenticator::NowSeconds() const
{
	return std::chrono::duration_cast<std::chrono::seconds>(FNow().time_since_epoch()).count();
}

void DigestAuthenticator::SetSettings(Settings::AuthSettings settings)
{
	// An empty key would sign nonces anyone can forge.
	if (settings.IsActive() && settings.NonceKey.empty())
		throw std::invalid_argument("authentication needs a nonce key");
	std::lock_guard lock(FMutex);
	FSettings = std::move(settings);
}

std::string DigestAuthenticator::NonceMac(const std::string &ts) const
{
	std::lock_guard lock(FMutex);
	return Md5Hex(ts + ":" + FSettings.NonceKey);
}

// nonce = <timestamp>:<MD5(timestamp:key)> — verifiable without state.
std::string DigestAuthenticator::MakeNonce() const
{
	const std::string ts = std::to_string(NowSeconds());
	return ts + ":" + NonceMac(ts);
}

int DigestAuthenticator::CheckNonce(const std::string &nonce) const
{
	const std::size_t colon = nonce.find(':');
	if (colon == std::string::npos)
		return 0;
	const std::string ts = nonce.substr(0, colon);
	const std::string mac = nonce.substr(colon + 1);
	if (!EqualConstantTime(mac, NonceMac(ts)))
		return 0;

	std::int64_t issued = 0;
	try
	{
		issued = std::stoll(ts);
	}
	catch (...)
	{
		return 0;
	}
	return (NowSeconds() - issued) <= std::chrono::duration_cast<std::chrono::seconds>(NonceLifetime).count() ? 1 : 2;
}

bool DigestAuthenticator::IsRateLimited(const std::string &address) const
{
	const auto it = FLastFailure.find(address);
	return it != FLastFailure.end() &&
		   std::chrono::steady_clock::now() - it->second < FailedAttemptInterval;
}

void DigestAuthenticator::RecordFailure(const std::string &address) const
{
	const auto now = std::chrono::steady_clock::now();
	// Once an interval, not on every failure: a flood from many addresses would
	// make each failure walk them all.
	if (now - FLastFailurePrune >= FailedAttemptInterval)
	{
		std::erase_if(FLastFailure, [&](const auto &entry)
					  { return now - entry.second >= FailedAttemptInterval; });
		FLastFailurePrune = now;
	}
	FLastFailure[address] = now;
}

void DigestAuthenticator::Challenge(httplib::Response &res, bool stale) const
{
	std::string header = std::string("Digest realm=\"") + Settings::AuthSettings::Realm +
						 "\", qop=\"auth\", algorithm=MD5, nonce=\"" + MakeNonce() + "\"";
	if (stale)
		header += ", stale=true";
	res.status = 401;
	res.set_header("WWW-Authenticate", header);
	res.set_content("Unauthorized", "text/plain");
}

bool DigestAuthenticator::Authorize(const httplib::Request &req, httplib::Response &res) const
{
	Settings::AuthSettings settings;
	{
		std::lock_guard lock(FMutex);
		settings = FSettings;
	}
	if (!settings.IsActive())
		return true;

	// The field as it is kept: get_header_value() would end it at a zero byte.
	const auto header = req.headers.find("Authorization");
	if (header == req.headers.end())
	{
		Challenge(res, false);
		return false;
	}

	// One header at a time, from the limiter's answer to the failure it may
	// record: of guesses sent in parallel, each would pass the limiter before any
	// of them fails.
	std::lock_guard verifying(FVerifyMutex);

	if (IsRateLimited(req.remote_addr))
	{
		Challenge(res, false);
		return false;
	}

	auto reject = [&]
	{
		RecordFailure(req.remote_addr);
		Challenge(res, false);
		return false;
	};

	const auto p = ParseDigestHeader(header->second);
	static const std::string none;
	auto field = [&](const char *k) -> const std::string &
	{
		auto it = p.find(k);
		return it == p.end() ? none : it->second;
	};

	if (field("username") != settings.Username || field("realm") != Settings::AuthSettings::Realm)
		return reject();

	const std::string &nonce = field("nonce");
	const int nonceState = CheckNonce(nonce);
	if (nonceState == 0)
		return reject();

	// RFC 7616 §3.4.1 with qop=auth, the only form taken: without qop (RFC 2069)
	// there is no nc to tell a replay by, and no client of ours sends one.
	//   response = MD5( HA1 : nonce : nc : cnonce : qop : HA2 ),  HA2 = MD5(method:uri)
	if (field("qop") != "auth")
		return reject();
	const std::optional<std::uint32_t> nc = ParseNc(field("nc"));
	if (!nc)
		return reject();
	const std::string ha2 = Md5Hex(req.method + ":" + field("uri"));
	const std::string expected =
		Md5Hex(settings.Ha1 + ":" + nonce + ":" + field("nc") + ":" + field("cnonce") + ":auth:" + ha2);
	if (!EqualConstantTime(expected, field("response")))
		return reject();

	// A malformed request rather than a guess at the password, so 400 as the RFC
	// has it: neither a challenge, on which a browser asks for the password
	// again, nor a failure that holds the address back. Only who signed with the
	// password is told so: anyone else would learn that the user name is right.
	if (!SameResource(field("uri"), req))
	{
		res.status = 400;
		res.set_content("The signed uri names another resource", "text/plain");
		return false;
	}

	if (nonceState == 2)
	{
		// Credentials are right but the nonce aged out: tell the client to
		// resend with a fresh one, without asking the user again.
		Challenge(res, true);
		return false;
	}

	// A header used before is a replay, or the app's own parallel requests
	// sharing an nc. Either way the request is not run: stale=true asks for a new
	// signature, which only the password gives. The app resends silently then,
	// where a plain challenge makes it fail with "Unauthorized" (both captured).
	// The one client that cannot sign anew is Android's DownloadManager, handed a
	// header made in advance by the app: a resumed download fails, by choice.
	if (!FirstUse(nonce, field("cnonce"), *nc))
	{
		Challenge(res, true);
		return false;
	}
	return true;
}

bool DigestAuthenticator::FirstUse(const std::string &nonce, const std::string &cnonce, std::uint32_t nc) const
{
	const std::int64_t now = NowSeconds();
	const std::int64_t lifetime = std::chrono::duration_cast<std::chrono::seconds>(NonceLifetime).count();
	if (now - FLastSeenPrune >= 60)
	{
		std::erase_if(FSeen, [&](const auto &entry)
					  { return now - entry.second.Issued > lifetime; });
		FLastSeenPrune = now;
	}
	SeenCounts &seen = FSeen[nonce + "\n" + cnonce];
	if (seen.Counts.empty())
		seen.Issued = std::stoll(nonce.substr(0, nonce.find(':')));
	return seen.Counts.insert(nc).second;
}
