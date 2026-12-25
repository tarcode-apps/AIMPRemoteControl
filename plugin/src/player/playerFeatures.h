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
		ValueRange Tempo{0.5, 3, 0.01};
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

	// What the running player can do; an older one is worked around.
	struct PlayerFeatures
	{
		// The thumbnails setting of a playlist is a property of its own.
		bool ThumbnailsSetting = false;
		// A playlist notifies of its view, formatting and grouping settings changing.
		bool SettingsNotifications = false;
		// A track tells whether the player found its file when it last tried to play it.
		bool DeadState = false;
		// The repeat is one property of three modes, which the player keeps in step with
		// its action at the end of a playlist.
		bool RepeatModeProperty = false;
		// The queue empties at once (IAIMPPlaylistQueue3).
		bool QueueClear = false;
		// A playlist can shuffle its groups and the items inside them.
		bool GroupShuffle = false;
		// The options keep the lists of templates to group and to sort a playlist by.
		bool TemplateLists = false;
		// A playlist tells and takes its own shuffle and tempo.
		bool PlaylistPlayback = false;
		// The grouping of a playlist has the setting that folds the groups not in use.
		bool GroupAutoCollapse = false;
		// The playlist manager tells the settings all playlists share, and whether each
		// playlist has a playback mode of its own.
		bool ManagerSettings = false;
		// The player lists the macros its templates may use.
		bool MacroList = false;
		// How far each value of the sound goes. The one place that tells it: the API checks
		// by it and hands it to its clients, and the old app's percents are scaled by it.
		SoundRanges Sound;
		// Controls aligned to the same side of their parent line up in the order they were made.
		bool SideAlignmentInOrder = false;
	};

	// AIMP 5.00 or later; an older player is refused.
	bool IsSupportedPlayer(IAIMPCore *core);

	// The player's build does not change while it runs, so this is read once, as the plugin starts.
	PlayerFeatures DetectPlayerFeatures(IAIMPCore *core);

	// As the player shows it, such as "v6.00.3080 Beta 5".
	std::string AIMPVersion(IAIMPCore *core);
}
