#include "requestOrigin.h"

#include <optional>

#include <httplib.h>

namespace
{
	struct Authority
	{
		std::string Host;
		std::string Port;

		bool operator==(const Authority &) const = default;
	};

	// A host with or without a port and nothing else, the host in lower case; a port left out is `defaultPort`.
	std::optional<Authority> ParseAuthority(const std::string &text, const std::string &defaultPort)
	{
		httplib::detail::UrlComponents parts;
		if (!httplib::detail::parse_url(text, parts) || !parts.scheme.empty() || parts.host.empty() || !parts.path.empty() ||
			!parts.query.empty())
			return std::nullopt;
		return Authority{httplib::detail::case_ignore::to_lower(parts.host), parts.port.empty() ? defaultPort : parts.port};
	}
}

bool IsOwnOrigin(std::string_view origin, std::string_view host, std::string_view forwardedHost)
{
	httplib::detail::UrlComponents parts;
	if (!httplib::detail::parse_url(std::string(origin), parts) || (parts.scheme != "http" && parts.scheme != "https") ||
		parts.host.empty() || !parts.path.empty() || !parts.query.empty())
		return false;
	// A browser leaves the port of the scheme out of an origin.
	const std::string defaultPort = parts.scheme == "https" ? "443" : "80";
	const Authority own{httplib::detail::case_ignore::to_lower(parts.host), parts.port.empty() ? defaultPort : parts.port};

	if (ParseAuthority(std::string(host), defaultPort) == own)
		return true;
	// A chain of proxies lists the hosts each was reached at.
	bool forwarded = false;
	if (!forwardedHost.empty())
		httplib::detail::split(forwardedHost.data(), forwardedHost.data() + forwardedHost.size(), ',', [&](const char *begin, const char *end)
							   {
			if (ParseAuthority(std::string(begin, end), defaultPort) == own)
				forwarded = true; });
	return forwarded;
}

std::string NameInHost(std::string_view host)
{
	const std::string text = httplib::detail::case_ignore::to_lower(std::string(host));
	if (text.empty())
		return {};
	const std::optional<Authority> authority = ParseAuthority(text, {});
	// No host a browser names: refused as a name nobody has.
	if (!authority)
		return text;
	std::string name = authority->Host;
	if (name.back() == '.')
		name.pop_back();
	if (name.empty())
		return text;
	// Not asio's reading of an address: on Windows it takes `10.0.1` for one.
	in_addr v4;
	in6_addr v6;
	if (inet_pton(AF_INET, name.c_str(), &v4) == 1 || inet_pton(AF_INET6, name.c_str(), &v6) == 1 || name == "localhost")
		return {};
	return name;
}
