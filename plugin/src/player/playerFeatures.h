#pragma once

#include <string>

class IAIMPCore;

namespace player
{
	// How far a value goes, and the step a control changes it by.
	struct ValueRange
	{
		double Min = 0;
		double Max = 0;
		double Step = 0;
	};

	// The values of the player's sound, in the units of its properties: those of v5.00,
	// which a later player may have changed.
	struct SoundRanges
	{
		ValueRange Balance{-1, 1, 0.01}; // left to right
		ValueRange Speed{0.5, 3, 0.01}; // 1 is the recorded one
		ValueRange Tempo{0.8, 3, 0.01};
		ValueRange Pitch{-10, 10, 0.1}; // semitones
		ValueRange Echo{0, 1, 0.01};
		ValueRange Reverb{0, 1, 0.01};
		ValueRange Flanger{0, 1, 0.01};
		ValueRange Chorus{0, 1, 0.01};
		ValueRange TrueBass{0, 2, 0.02};
		ValueRange Enhancer{1, 5, 0.04}; // 1 is off
		ValueRange Preamp{-15, 15, 0.1}; // dB
		ValueRange BandGain{-15, 15, 0.1}; // dB, of each band of the equalizer
	};

	// Of a playlist and its items.
	struct PlaylistFeatures
	{
		// The thumbnails setting of a playlist is a property of its own.
		bool ThumbnailsSetting = false;
		// A playlist notifies of its view, formatting and grouping settings changing.
		bool SettingsNotifications = false;
		// The grouping of a playlist has the setting that folds the groups not in use.
		bool GroupAutoCollapse = false;
		// A playlist can shuffle its groups and the items inside them.
		bool GroupShuffle = false;
		// A playlist tells and takes its own shuffle and tempo.
		bool OwnPlayback = false;
		// The playlist manager tells the settings all playlists share, and whether each
		// playlist has a playback mode of its own.
		bool SharedSettings = false;
		// A track tells whether the player found its file when it last tried to play it.
		bool ItemDeadState = false;
	};

	// Of the templates a playlist is grouped, sorted and formatted by.
	struct TemplateFeatures
	{
		// The options keep the lists of templates to group and to sort a playlist by.
		bool Lists = false;
		// The player lists the macros its templates may use.
		bool Macros = false;
	};

	// Of the order the player goes through the tracks in.
	struct PlaybackFeatures
	{
		// The repeat is one property of three modes, which the player keeps in step with
		// its action at the end of a playlist.
		bool RepeatModeProperty = false;
		// The queue empties at once (IAIMPPlaylistQueue3).
		bool QueueClear = false;
		// The player names the item as soon as it says that it plays; before, a moment later.
		bool ItemAtStart = false;
	};

	// Of the controls the options page is built of.
	struct UiFeatures
	{
		// Controls aligned to the same side of their parent line up in the order they were made.
		bool SideAlignmentInOrder = false;
		// How far off its edges a panel keeps what it holds, on every side.
		int PanelInset = 0;
		// A form takes the size of its client area, without its frame and caption.
		bool FormClientSize = false;
		// A scroll box scrolls by the mouse wheel.
		bool ScrollBoxWheel = false;
		// The border of a scroll box is 1 or 0; before, it is told by its sides, of which 1 is the left one alone.
		bool ScrollBoxBorderWhole = false;
	};

	// What the running player can do; an older one is worked around.
	struct PlayerFeatures
	{
		PlaylistFeatures Playlist;
		TemplateFeatures Templates;
		PlaybackFeatures Playback;
		// How far each value of the sound goes. The one place that tells it: the API checks
		// by it and hands it to its clients, and the old app's percents are scaled by it.
		SoundRanges Sound;
		UiFeatures Ui;
	};

	// AIMP 5.00 or later; an older player is refused.
	bool IsSupportedPlayer(IAIMPCore *core);

	// The player's build does not change while it runs, so this is read once, as the plugin starts.
	PlayerFeatures DetectPlayerFeatures(IAIMPCore *core);

	// As the player shows it, such as "v6.00.3080 Beta 5".
	std::string AIMPVersion(IAIMPCore *core);
}
