#include "updateReleases.h"

#include <algorithm>
#include <charconv>

#include <nlohmann/json.hpp>

#include "pluginInfo.h"

namespace
{
	constexpr std::string_view TagPrefix = "plugin-v";
	constexpr std::string_view RefPrefix = "refs/tags/";

	std::optional<int> ParseNumber(std::string_view text)
	{
		if (text.empty() || text.size() > 5 || (text.size() > 1 && text.front() == '0') ||
			!std::all_of(text.begin(), text.end(), [](char c)
						 { return c >= '0' && c <= '9'; }))
			return std::nullopt;
		int value = 0;
		const auto [end, error] = std::from_chars(text.data(), text.data() + text.size(), value);
		if (error != std::errc() || end != text.data() + text.size())
			return std::nullopt;
		return value;
	}

	// Lists and objects nested deeper than "depth" are left out: nothing is read of them, and an answer made of
	// nothing but nesting would take a great deal of memory to keep.
	std::optional<nlohmann::json> ParseJson(std::string_view answer, int depth)
	{
		using Event = nlohmann::json::parse_event_t;
		const auto shallow = [depth](int at, Event event, nlohmann::json &)
		{ return at < depth || (event != Event::object_start && event != Event::array_start); };
		nlohmann::json json = nlohmann::json::parse(answer.begin(), answer.end(), shallow, false);
		if (json.is_discarded())
			return std::nullopt;
		return json;
	}

	int Number(std::string_view digits)
	{
		int value = 0;
		for (const char c : digits)
			value = value * 10 + (c - '0');
		return value;
	}

	std::string_view Text(const nlohmann::json &object, const char *name)
	{
		const auto it = object.find(name);
		return it != object.end() && it->is_string() ? std::string_view(it->get_ref<const std::string &>()) : std::string_view();
	}
}

std::string ReleaseVersion::ToString() const
{
	return std::to_string(Major) + "." + std::to_string(Minor) + "." + std::to_string(Patch);
}

ReleaseVersion PluginReleaseVersion()
{
	return {PLUGIN_VERSION_MAJOR, PLUGIN_VERSION_MINOR, PLUGIN_VERSION_PATCH};
}

std::optional<ReleaseVersion> ParseReleaseVersion(std::string_view text)
{
	const std::size_t first = text.find('.');
	const std::size_t second = first == std::string_view::npos ? first : text.find('.', first + 1);
	if (second == std::string_view::npos)
		return std::nullopt;
	const auto major = ParseNumber(text.substr(0, first));
	const auto minor = ParseNumber(text.substr(first + 1, second - first - 1));
	const auto patch = ParseNumber(text.substr(second + 1));
	if (!major || !minor || !patch)
		return std::nullopt;
	return ReleaseVersion{*major, *minor, *patch};
}

std::string ReleaseTag(const ReleaseVersion &version)
{
	return std::string(TagPrefix) + version.ToString();
}

std::string ReleasePage(const ReleaseVersion &version)
{
	return std::string(PLUGIN_URL_GITHUB) + "/releases/tag/" + ReleaseTag(version);
}

bool IsReleaseDay(std::string_view text)
{
	if (text.size() != 10 || text[4] != '-' || text[7] != '-')
		return false;
	for (const std::size_t at : {0, 1, 2, 3, 5, 6, 8, 9})
		if (text[at] < '0' || text[at] > '9')
			return false;
	const int month = Number(text.substr(5, 2));
	const int day = Number(text.substr(8, 2));
	return month >= 1 && month <= 12 && day >= 1 && day <= 31;
}

std::optional<std::vector<ReleaseVersion>> TaggedVersions(std::string_view answer)
{
	// A list of objects.
	const std::optional<nlohmann::json> refs = ParseJson(answer, 2);
	if (!refs || !refs->is_array())
		return std::nullopt;
	std::vector<ReleaseVersion> versions;
	for (const nlohmann::json &ref : *refs)
	{
		if (!ref.is_object())
			continue;
		std::string_view name = Text(ref, "ref");
		if (!name.starts_with(RefPrefix))
			continue;
		name.remove_prefix(RefPrefix.size());
		if (!name.starts_with(TagPrefix))
			continue;
		name.remove_prefix(TagPrefix.size());
		if (const std::optional<ReleaseVersion> version = ParseReleaseVersion(name))
			versions.push_back(*version);
	}
	std::sort(versions.begin(), versions.end(), std::greater<>());
	versions.erase(std::unique(versions.begin(), versions.end()), versions.end());
	return versions;
}

std::optional<std::string> PublishedReleaseDay(std::string_view answer, const ReleaseVersion &version)
{
	// An object.
	const std::optional<nlohmann::json> release = ParseJson(answer, 1);
	if (!release || !release->is_object() || Text(*release, "tag_name") != ReleaseTag(version))
		return std::nullopt;
	const auto flag = [&](const char *name)
	{
		const auto it = release->find(name);
		return it != release->end() && it->is_boolean() ? std::optional<bool>(it->get<bool>()) : std::nullopt;
	};
	if (flag("draft") != false || flag("prerelease") != false)
		return std::nullopt;
	// "2026-12-03T10:15:00Z"
	const std::string_view published = Text(*release, "published_at");
	if (published.size() < 11 || published[10] != 'T' || !IsReleaseDay(published.substr(0, 10)))
		return std::string();
	return std::string(published.substr(0, 10));
}
