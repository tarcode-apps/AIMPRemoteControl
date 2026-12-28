#include "requestResource.h"

#include <algorithm>

#include <httplib.h>

namespace
{
	std::multiset<std::pair<std::string, std::string>> Unordered(const httplib::Params &params)
	{
		std::multiset<std::pair<std::string, std::string>> out;
		for (const auto &[name, value] : params)
			out.emplace(name, value);
		return out;
	}
}

RequestResource ResourceOfTarget(const std::string &target)
{
	const std::string named = target.substr(0, target.find('#'));
	const auto question = named.find('?');
	httplib::Params params;
	if (question != std::string::npos)
		httplib::detail::parse_query_text(named.substr(question + 1), params);
	return {httplib::decode_path_component(named.substr(0, question)), Unordered(params)};
}

RequestResource ResourceOf(const httplib::Request &req)
{
	return {req.path, Unordered(req.params)};
}
