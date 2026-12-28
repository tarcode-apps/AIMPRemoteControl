#pragma once

#include <set>
#include <string>
#include <utility>

namespace httplib
{
	struct Request;
}

// What a request target names, as the server reads a request: the path decoded and the query as parameters in
// no order, so "/a?" is "/a" and "%7B" is "%7b".
struct RequestResource
{
	std::string Path;
	std::multiset<std::pair<std::string, std::string>> Query;

	bool operator==(const RequestResource &) const = default;
};

// Of a target as a client writes it, "/path?query".
RequestResource ResourceOfTarget(const std::string &target);
RequestResource ResourceOf(const httplib::Request &req);
