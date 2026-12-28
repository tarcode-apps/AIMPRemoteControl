#pragma once

#include <compare>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

// What the update check reads of the plugin's releases on GitHub. The answers come from the network: whatever of them
// is not as expected is no release.

// The version of a release, major.minor.patch, as its tag plugin-v<version> has it.
struct ReleaseVersion
{
	int Major = 0;
	int Minor = 0;
	int Patch = 0;

	auto operator<=>(const ReleaseVersion &) const = default;
	std::string ToString() const;
};

// The version of this plugin.
ReleaseVersion PluginReleaseVersion();

// "2.0.3": three numbers of up to five digits, without leading zeros.
std::optional<ReleaseVersion> ParseReleaseVersion(std::string_view text);

// plugin-v2.0.3
std::string ReleaseTag(const ReleaseVersion &version);

// The page of a release, for a person to read.
std::string ReleasePage(const ReleaseVersion &version);

// Whether the text is a day as the check tells it, YYYY-MM-DD: digits, a month of the twelve, a day up to 31.
bool IsReleaseDay(std::string_view text);

// The versions of the plugin-v tags in an answer of git/matching-refs/tags/plugin-v, newest first; none where the
// answer is no list of refs.
std::optional<std::vector<ReleaseVersion>> TaggedVersions(std::string_view answer);

// The day, YYYY-MM-DD in UTC, that an answer of releases/tags/<tag> says the release of that version came out; none
// where it is no such release or is not published (a draft or a pre-release), empty where it does not say when.
std::optional<std::string> PublishedReleaseDay(std::string_view answer, const ReleaseVersion &version);
