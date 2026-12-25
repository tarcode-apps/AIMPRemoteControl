#pragma once

#include <cstdint>
#include <functional>
#include <optional>
#include <string>
#include <vector>

#include "playlistItems.h"

class IAIMPCore;
class IAIMPPlaylist;

namespace player
{
	// A playlist's settings come in three groups, each the playlist's own (`Own`) or the
	// player's general one; the values are those in effect either way.
	struct PlaylistViewSettings
	{
		bool Own = false;
		bool ShowNumbers = true;
		bool AbsoluteNumbers = false; // numbering continues across groups instead of restarting
		bool ShowDuration = true;
		bool ShowSecondLine = true;
		bool ShowThumbnails = true;
		bool ShowMarks = false;
		bool ShowSwitches = false; // the check boxes that take tracks out of playback
		bool ShowExpandButtons = true; // the buttons that fold the groups
	};

	struct PlaylistGroupingSettings
	{
		bool Own = false;
		bool Enabled = false;
		std::string Template;
		bool AutoMerge = false;
		bool AutoCollapse = false; // folds the groups not in use; off where the player has no such setting
	};

	struct PlaylistFormattingSettings
	{
		bool Own = false;
		std::string Line1;
		std::string Line2;
	};

	struct PlaylistInfo
	{
		std::string Id;
		std::string Name;
		bool ReadOnly = false;
		std::int32_t ItemCount = 0;
		double Duration = 0; // seconds
		std::int64_t Size = 0; // bytes
		PlaylistViewSettings View;
		PlaylistGroupingSettings Grouping;
		PlaylistFormattingSettings Formatting;
		// Its own shuffle; none where the player has one for all playlists, or cannot tell.
		std::optional<bool> Shuffle;
		// Its own tempo, 1 being the recorded one; none while it plays at the player's.
		std::optional<double> Tempo;
	};

	std::vector<PlaylistInfo> GetPlaylists(IAIMPCore *core, const PlayerFeatures &features);

	// The id the player keeps for a playlist across its restarts.
	std::string GetPlaylistAIMPId(IAIMPPlaylist *playlist);
	// The loaded playlist with this id, for the caller to release; null when none is.
	IAIMPPlaylist *LoadedPlaylistByAIMPId(IAIMPCore *core, const std::string &aimpId);
	// `flags` are AIMP_PLAYLIST_ADD_FLAGS_*; `insertIn` -1 appends.
	HRESULT AddFilesToPlaylist(IAIMPCore *core, IAIMPPlaylist *playlist, const std::vector<std::string> &fileUris, DWORD flags = 0, INT32 insertIn = -1);

	// The file of every item of a loaded playlist, in order, as the player lists them.
	void VisitPlaylistFiles(IAIMPCore *core, const std::string &playlistId, const std::function<void(const std::string &file)> &visit);

	// The new playlist's id, empty when the player refused. With an empty name the
	// player names the playlist itself, by its content once it has some.
	std::string CreatePlaylist(IAIMPCore *core, const std::string &name);

	// An empty name hands the naming back to the player.
	MutationResult RenamePlaylist(IAIMPCore *core, const std::string &playlistId, const std::string &name);

	MutationResult RemovePlaylist(IAIMPCore *core, const std::string &playlistId);

	// The loaded playlist that may be changed, acquired for the caller to release;
	// otherwise why not, with `playlist` left null.
	MutationResult OpenWritablePlaylist(IAIMPCore *core, const std::string &playlistId, IAIMPPlaylist *&playlist);

	enum class Placement
	{
		End,
		Start,
		At, // before the item at an index
		Scatter // each new item at a random index
	};

	// Adds files, folders, playlist files and URLs where asked; the player expands
	// folders and playlist files itself, in the background but for a scatter. The
	// index of `At` is clamped to the playlist.
	MutationResult AddFiles(IAIMPCore *core, const std::string &playlistId, const std::vector<std::string> &uris,
							Placement placement = Placement::End, std::int32_t index = 0);

	// The groups of settings to change. A group made the playlist's own is written whole:
	// the player keeps what a playlist was once given and brings it back with the group.
	// One handed back to the player's general settings takes nothing but that.
	struct PlaylistSettingsPatch
	{
		std::optional<PlaylistViewSettings> View;
		std::optional<PlaylistGroupingSettings> Grouping;
		std::optional<PlaylistFormattingSettings> Formatting;
		std::optional<bool> Shuffle;
		// 1 being the recorded tempo; 0 hands the tempo back to the player.
		std::optional<double> Tempo;
	};

	// A read-only playlist takes them too, as in the player. Fails where the player refuses
	// a value, for a shuffle while the player has one for all playlists, and for a tempo
	// where a playlist has none of its own.
	MutationResult SetPlaylistSettings(IAIMPCore *core, const PlayerFeatures &features, const std::string &playlistId,
									   const PlaylistSettingsPatch &patch);

	// The playlist's view, formatting and grouping settings as one comparable string,
	// for a player that does not notify of their changes.
	std::string SettingsSnapshot(IAIMPPlaylist *playlist);
}
