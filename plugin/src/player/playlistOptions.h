#pragma once

#include <string>
#include <vector>

#include "playlists.h"

class IAIMPCore;

namespace player
{
	struct PlayerFeatures;

	// What the player's own options keep for all playlists.
	struct PlaylistOptions
	{
		// The templates the player offers to group and to sort a playlist by, in its order;
		// none where the player keeps no such lists.
		std::vector<std::string> GroupingTemplates;
		std::vector<std::string> SortTemplates;
		// The general settings, which a playlist shows by in every group it has none of its own for.
		PlaylistViewSettings View;
		PlaylistGroupingSettings Grouping;
		PlaylistFormattingSettings Formatting;
	};

	// The general settings are the playlist manager's own properties where it has them. An
	// older player has no interface for them, nor any player for its lists of templates:
	// those are read from its configuration, by the names it keeps them under, and tell
	// what it last saved there.
	PlaylistOptions GetPlaylistOptions(IAIMPCore *core, const PlayerFeatures &features);

	// Whether each playlist has a playback mode of its own, by the player's option of that
	// name, which its playlist manager tells; off, or untold, the player has one shuffle for
	// all playlists.
	bool OwnPlaybackModes(IAIMPCore *core, const PlayerFeatures &features);

	// The general view and grouping as the configuration keeps them, in one number of flags.
	// A player without a thumbnail setting shows the thumbnails with the second line, and
	// one whose playlists have no setting to fold the groups not in use tells none.
	void SettingsOfFlags(int flags, const PlayerFeatures &features, PlaylistViewSettings &view, PlaylistGroupingSettings &grouping);

	// The templates of one value of the configuration, which keeps a list in a line with `|` between.
	std::vector<std::string> SplitTemplates(const std::string &line);
}
