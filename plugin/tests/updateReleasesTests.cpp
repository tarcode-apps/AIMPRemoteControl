// What the update check reads of GitHub's answers: release versions, the plugin's tags and a published release.
#include "updates/updateReleases.h"

#include <string>

#include "check.h"
#include "pluginInfo.h"

int main()
{
	Check("a version is three numbers", ParseReleaseVersion("2.0.3") == ReleaseVersion{2, 0, 3});
	Check("numbers of several digits", ParseReleaseVersion("10.20.30") == ReleaseVersion{10, 20, 30});
	Check("two numbers are no version", !ParseReleaseVersion("2.0"));
	Check("four numbers are no version", !ParseReleaseVersion("2.0.3.4"));
	Check("a suffix makes no version", !ParseReleaseVersion("2.0.3-beta"));
	Check("a leading zero makes no version", !ParseReleaseVersion("2.01.3"));
	Check("a sign makes no version", !ParseReleaseVersion("-1.0.0") && !ParseReleaseVersion("+1.0.0"));
	Check("spaces make no version", !ParseReleaseVersion(" 2.0.3") && !ParseReleaseVersion("2.0.3 "));
	Check("a number of six digits makes no version", !ParseReleaseVersion("100000.0.0"));
	Check("nothing is no version", !ParseReleaseVersion("") && !ParseReleaseVersion(".."));

	Check("versions compare by number, not as text", ReleaseVersion{2, 0, 10} > ReleaseVersion{2, 0, 9});
	Check("the major number weighs most", ReleaseVersion{3, 0, 0} > ReleaseVersion{2, 99, 99});
	Check("a version prints as it is written", ReleaseVersion{2, 0, 3}.ToString() == "2.0.3");
	Check("the plugin's version is its own",
		  PluginReleaseVersion() == ReleaseVersion{PLUGIN_VERSION_MAJOR, PLUGIN_VERSION_MINOR, PLUGIN_VERSION_PATCH});
	Check("the tag of a release", ReleaseTag({2, 0, 3}) == "plugin-v2.0.3");
	Check("the page of a release", ReleasePage({2, 0, 3}) == std::string(PLUGIN_URL_GITHUB) + "/releases/tag/plugin-v2.0.3");

	Check("a day is a year, a month and a day of the month", IsReleaseDay("2026-12-03") && IsReleaseDay("2026-01-31"));
	Check("a day of other digits is no day",
		  !IsReleaseDay("2026-13-03") && !IsReleaseDay("2026-00-03") && !IsReleaseDay("2026-12-00") && !IsReleaseDay("2026-12-32"));
	Check("a day written otherwise is no day",
		  !IsReleaseDay("") && !IsReleaseDay("2026-12-3") && !IsReleaseDay("2026/12/03") && !IsReleaseDay("2026-12-03T") &&
			  !IsReleaseDay("2026-1x-03") && !IsReleaseDay("+026-12-03"));

	const auto tags = TaggedVersions(R"([
		{"ref": "refs/tags/plugin-v2.0.0", "object": {"type": "commit"}},
		{"ref": "refs/tags/plugin-v2.0.10"},
		{"ref": "refs/tags/plugin-v2.0.9"},
		{"ref": "refs/tags/plugin-v2.1.0-beta"},
		{"ref": "refs/tags/plugin-v2.0.9"},
		{"ref": "refs/heads/plugin-v9.0.0"},
		{"ref": "refs/tags/v9.0.0"},
		{"ref": 42},
		{},
		"refs/tags/plugin-v8.0.0"
	])");
	Check("the tags are read", tags.has_value());
	Check("only plugin-v tags of a version, newest first, each once",
		  tags && *tags == std::vector<ReleaseVersion>{{2, 0, 10}, {2, 0, 9}, {2, 0, 0}});
	Check("no tags is an empty list", TaggedVersions("[]") == std::vector<ReleaseVersion>{});
	Check("an object is no list of tags", !TaggedVersions(R"({"message": "Not Found"})"));
	Check("broken text is no list of tags", !TaggedVersions(R"([{"ref": "refs/tags/plugin-v2.0.0")"));
	Check("nothing is no list of tags", !TaggedVersions(""));
	Check("a ref is taken at its own depth only",
		  TaggedVersions(R"([[{"ref": "refs/tags/plugin-v7.0.0"}], {"object": {"ref": "refs/tags/plugin-v8.0.0"}}, {"ref": "refs/tags/plugin-v2.0.0"}])") ==
			  std::vector<ReleaseVersion>{{2, 0, 0}});
	Check("nesting without end is read as nothing",
		  TaggedVersions(std::string(200000, '[') + std::string(200000, ']')) == std::vector<ReleaseVersion>{});

	const ReleaseVersion version{2, 0, 3};
	const auto day = [&](const char *answer) { return PublishedReleaseDay(answer, version); };
	Check("a published release, with the day it came out",
		  day(R"({"tag_name": "plugin-v2.0.3", "draft": false, "prerelease": false, "published_at": "2026-12-03T10:15:00Z"})") ==
			  "2026-12-03");
	Check("a published release that does not say when",
		  day(R"({"tag_name": "plugin-v2.0.3", "draft": false, "prerelease": false})") == std::string());
	Check("a day not as GitHub writes it is not taken",
		  day(R"({"tag_name": "plugin-v2.0.3", "draft": false, "prerelease": false, "published_at": "3 Dec 2026"})") == std::string() &&
			  day(R"({"tag_name": "plugin-v2.0.3", "draft": false, "prerelease": false, "published_at": "2026-12-3T10:15:00Z"})") == std::string() &&
			  day(R"({"tag_name": "plugin-v2.0.3", "draft": false, "prerelease": false, "published_at": 1796791982})") == std::string());
	Check("a day that is none is not taken",
		  day(R"({"tag_name": "plugin-v2.0.3", "draft": false, "prerelease": false, "published_at": "2026-99-99T10:15:00Z"})") == std::string());
	Check("a release with all that GitHub tells of it",
		  day(R"({"tag_name": "plugin-v2.0.3", "author": {"login": "someone", "tag_name": "x"}, "draft": false, "prerelease": false,
			"assets": [{"name": "a.aimppack", "uploader": {"login": "someone"}}], "published_at": "2026-12-03T10:15:00Z"})") == "2026-12-03");
	Check("a pre-release is not published", !day(R"({"tag_name": "plugin-v2.0.3", "draft": false, "prerelease": true, "published_at": "2026-12-03T10:15:00Z"})"));
	Check("a draft is not published", !day(R"({"tag_name": "plugin-v2.0.3", "draft": true, "prerelease": false})"));
	Check("the release of another tag is not that one", !day(R"({"tag_name": "plugin-v2.0.4", "draft": false, "prerelease": false})"));
	Check("a release that does not say is not published", !day(R"({"tag_name": "plugin-v2.0.3"})"));
	Check("flags of text are not taken", !day(R"({"tag_name": "plugin-v2.0.3", "draft": "false", "prerelease": "false"})"));
	Check("broken text is no release", !day(R"({"tag_name": "plugin-v2.0.3", "draft": false)"));
	return Finish();
}
