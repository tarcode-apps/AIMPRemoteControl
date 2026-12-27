#include "playlistOptions.h"

#include <stdexcept>

#include "apiCore.h"
#include "aimpHelper.h"
#include "playerFeatures.h"

namespace
{
	// The player keeps a list only once it differs from the one it starts with: these are the
	// lists of v5.10 to v6.00.
	const char DefaultGroupingTemplates[] = "%Album|%Artist|%Genre|%FileDir|%Year|%Genre - %Artist|%Artist - %Album";
	const char DefaultSortTemplates[] = "%Artist - %Title|%TrackNumber|%!%Mark|%FileCreatedDate|%!%FileModifiedDateAndTime";

	// What a new profile shows playlists by, until the player has written its own.
	constexpr int DefaultFlags = 2047;
	const char DefaultLine1[] = "%IF(%Artist,%Artist - %Title,%Title)";
	const char DefaultLine2[] = "%FileFormat :: %SampleRate, %BitRate, %FileSize";
	const char DefaultGrouping[] = "%FileDir";

	// The bits of the flags, the same from v5.00 to v6.00; the thumbnails came with v6.00.
	constexpr int AbsoluteNumbersFlag = 1;
	constexpr int GroupingFlag = 2;
	constexpr int DurationFlag = 4;
	constexpr int NumbersFlag = 8;
	constexpr int SwitchesFlag = 16;
	constexpr int SecondLineFlag = 32;
	constexpr int ExpandButtonsFlag = 512;
	constexpr int MarksFlag = 1024;
	constexpr int AutoMergeFlag = 2048;
	constexpr int AutoCollapseFlag = 4096;
	constexpr int ThumbnailsFlag = 8192;

	std::string ConfigValue(IAIMPCore *core, IAIMPServiceConfig *config, const char *key, const char *fallback)
	{
		std::string result = fallback;
		if (IAIMPString *path = StringToIAIMPString(core, key))
		{
			IAIMPString *value = nullptr;
			if (Succeeded(config->GetValueAsString(path, &value)) && value)
				result = ToStringAndRelease(value);
			path->Release();
		}
		return result;
	}

	void ManagerSettings(IAIMPPropertyList *manager, player::PlaylistOptions &options)
	{
		const auto flag = [manager](int propId)
		{
			INT32 value = 0;
			manager->GetValueAsInt32(propId, &value);
			return value != 0;
		};
		options.View.ShowNumbers = flag(AIMP_SERVICE_PLMAN_PROPID_VIEW_NUMBERS);
		options.View.AbsoluteNumbers = flag(AIMP_SERVICE_PLMAN_PROPID_VIEW_NUMBERS_ABSOLUTE);
		options.View.ShowDuration = flag(AIMP_SERVICE_PLMAN_PROPID_VIEW_DURATION);
		options.View.ShowSecondLine = flag(AIMP_SERVICE_PLMAN_PROPID_VIEW_SECOND_LINE);
		options.View.ShowThumbnails = flag(AIMP_SERVICE_PLMAN_PROPID_VIEW_THUMBNAILS);
		options.View.ShowMarks = flag(AIMP_SERVICE_PLMAN_PROPID_VIEW_MARKS);
		options.View.ShowSwitches = flag(AIMP_SERVICE_PLMAN_PROPID_VIEW_SWITCHES);
		options.View.ShowExpandButtons = flag(AIMP_SERVICE_PLMAN_PROPID_VIEW_EXPAND_BUTTONS);
		options.Grouping.Enabled = flag(AIMP_SERVICE_PLMAN_PROPID_GROUPPING);
		options.Grouping.Template = GetPropertyAsString(manager, AIMP_SERVICE_PLMAN_PROPID_GROUPPING_TEMPLATE);
		options.Grouping.AutoMerge = flag(AIMP_SERVICE_PLMAN_PROPID_GROUPPING_AUTOMERGING);
		options.Grouping.AutoCollapse = flag(AIMP_SERVICE_PLMAN_PROPID_GROUPPING_AUTOCOLLAPSE);
		options.Formatting.Line1 = GetPropertyAsString(manager, AIMP_SERVICE_PLMAN_PROPID_FORMATING_LINE1_TEMPLATE);
		options.Formatting.Line2 = GetPropertyAsString(manager, AIMP_SERVICE_PLMAN_PROPID_FORMATING_LINE2_TEMPLATE);
	}

	// What the player last saved of them: it writes its configuration as its options are
	// applied, not as a setting changes.
	void ConfiguredSettings(IAIMPCore *core, IAIMPServiceConfig *config, const player::PlayerFeatures &features, player::PlaylistOptions &options)
	{
		INT32 flags = DefaultFlags;
		if (IAIMPString *path = StringToIAIMPString(core, "Playlist.Manager\\Flags"))
		{
			if (Failed(config->GetValueAsInt32(path, &flags)))
				flags = DefaultFlags;
			path->Release();
		}
		player::SettingsOfFlags(flags, features, options.View, options.Grouping);
		options.Grouping.Template = ConfigValue(core, config, "Playlist.Manager\\GroupFormatLine", DefaultGrouping);
		options.Formatting.Line1 = ConfigValue(core, config, "Playlist.Manager\\FormatMainLine", DefaultLine1);
		options.Formatting.Line2 = ConfigValue(core, config, "Playlist.Manager\\FormatSecondLine", DefaultLine2);
	}
}

void player::SettingsOfFlags(int flags, const PlayerFeatures &features, PlaylistViewSettings &view, PlaylistGroupingSettings &grouping)
{
	view.ShowNumbers = (flags & NumbersFlag) != 0;
	view.AbsoluteNumbers = (flags & AbsoluteNumbersFlag) != 0;
	view.ShowDuration = (flags & DurationFlag) != 0;
	view.ShowSecondLine = (flags & SecondLineFlag) != 0;
	view.ShowThumbnails = features.Playlist.ThumbnailsSetting ? (flags & ThumbnailsFlag) != 0 : view.ShowSecondLine;
	view.ShowMarks = (flags & MarksFlag) != 0;
	view.ShowSwitches = (flags & SwitchesFlag) != 0;
	view.ShowExpandButtons = (flags & ExpandButtonsFlag) != 0;
	grouping.Enabled = (flags & GroupingFlag) != 0;
	grouping.AutoMerge = (flags & AutoMergeFlag) != 0;
	grouping.AutoCollapse = features.Playlist.GroupAutoCollapse && (flags & AutoCollapseFlag) != 0;
}

std::vector<std::string> player::SplitTemplates(const std::string &line)
{
	std::vector<std::string> templates;
	std::size_t start = 0;
	while (start <= line.size())
	{
		std::size_t end = line.find('|', start);
		if (end == std::string::npos)
			end = line.size();
		if (end > start)
			templates.push_back(line.substr(start, end - start));
		start = end + 1;
	}
	return templates;
}

bool player::OwnPlaybackModes(IAIMPCore *core, const PlayerFeatures &features)
{
	if (!features.Playlist.SharedSettings)
		return false;
	IAIMPPropertyList *manager = PlaylistManagerProperties(core);
	if (!manager)
		return false;
	INT32 own = 0;
	manager->GetValueAsInt32(AIMP_SERVICE_PLMAN_PROPID_SHUFFLEMODE_FOR_EACH_PLAYLIST, &own);
	manager->Release();
	return own != 0;
}

player::PlaylistOptions player::GetPlaylistOptions(IAIMPCore *core, const PlayerFeatures &features)
{
	IAIMPServiceConfig *config = AcquireService<IAIMPServiceConfig>(core, IID_IAIMPServiceConfig);
	if (!config)
		throw std::runtime_error("The player gave no configuration to read");
	PlaylistOptions options;
	if (IAIMPPropertyList *manager = features.Playlist.SharedSettings ? PlaylistManagerProperties(core) : nullptr)
	{
		ManagerSettings(manager, options);
		manager->Release();
	}
	else
		ConfiguredSettings(core, config, features, options);
	if (features.Templates.Lists)
	{
		options.GroupingTemplates = SplitTemplates(ConfigValue(core, config, "Playlist.Manager\\GroupingPatterns", DefaultGroupingTemplates));
		options.SortTemplates = SplitTemplates(ConfigValue(core, config, "Playlist.Manager\\SortPatterns", DefaultSortTemplates));
	}
	config->Release();
	return options;
}
