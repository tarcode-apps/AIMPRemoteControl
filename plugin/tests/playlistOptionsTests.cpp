// What player/playlistOptions reads of the player's configuration: the lists of templates
// kept in one line each, and the general view and grouping kept as flags of one number.
#include "player/playlistOptions.h"

#include <string>
#include <vector>

#include "check.h"
#include "player/playerFeatures.h"

using player::SettingsOfFlags;
using player::SplitTemplates;

int main()
{
	using Templates = std::vector<std::string>;

	Check("the player's own list", SplitTemplates("%Album|%Artist|%Genre - %Artist") == Templates{"%Album", "%Artist", "%Genre - %Artist"});
	Check("one template", SplitTemplates("%FileDir") == Templates{"%FileDir"});
	Check("an emptied list", SplitTemplates("").empty());
	Check("empty lines between are left out", SplitTemplates("|%Album||%Year|") == Templates{"%Album", "%Year"});
	Check("a reverse sort and a function keep their text",
		  SplitTemplates("%!%Mark|%IF(%Artist,%Artist - %Title,%Title)") == Templates{"%!%Mark", "%IF(%Artist,%Artist - %Title,%Title)"});

	// The flags a new profile has: everything but the thumbnails, which have a bit of their own in v6.00.
	player::PlaylistViewSettings view;
	player::PlaylistGroupingSettings grouping;
	player::PlayerFeatures latest;
	latest.Playlist.ThumbnailsSetting = true;
	latest.Playlist.GroupAutoCollapse = true;
	const player::PlayerFeatures older;
	SettingsOfFlags(2047, latest, view, grouping);
	Check("a new profile shows all but the thumbnails",
		  view.ShowNumbers && view.AbsoluteNumbers && view.ShowDuration && view.ShowSecondLine && view.ShowMarks && view.ShowSwitches &&
			  view.ShowExpandButtons && !view.ShowThumbnails);
	Check("a new profile groups without merging or folding", grouping.Enabled && !grouping.AutoMerge && !grouping.AutoCollapse);
	SettingsOfFlags(2047, older, view, grouping);
	Check("an older player shows the thumbnails with the second line", view.ShowThumbnails);
	SettingsOfFlags(2047 & ~32, older, view, grouping);
	Check("and hides them with it", !view.ShowSecondLine && !view.ShowThumbnails);
	SettingsOfFlags(8192 | 2048 | 8, latest, view, grouping);
	Check("each flag is its own setting",
		  view.ShowThumbnails && view.ShowNumbers && grouping.AutoMerge && !grouping.Enabled && !view.ShowDuration && !view.ShowMarks &&
			  !view.AbsoluteNumbers && !view.ShowSwitches && !view.ShowSecondLine && !view.ShowExpandButtons && !grouping.AutoCollapse);
	SettingsOfFlags(4096, latest, view, grouping);
	Check("the groups not in use fold by a flag of their own", grouping.AutoCollapse && !grouping.AutoMerge && !grouping.Enabled);
	SettingsOfFlags(4096, older, view, grouping);
	Check("which a player without the setting does not tell", !grouping.AutoCollapse);

	return Finish();
}
