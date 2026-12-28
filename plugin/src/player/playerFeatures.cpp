#include "playerFeatures.h"

#include "apiCore.h"
#include "aimpHelper.h"

namespace
{
	int BuildNumber(IAIMPCore *core)
	{
		IAIMPServiceVersionInfo *service = AcquireService<IAIMPServiceVersionInfo>(core, IID_IAIMPServiceVersionInfo);
		if (!service)
			return 0;
		const int build = service->GetBuildNumber();
		service->Release();
		return build;
	}

	// The player has no way to tell how far its values go, so they are told by its build;
	// once it has one, this is where it is asked.
	player::SoundRanges SoundRangesOf(int build)
	{
		player::SoundRanges ranges;
		// v6.00, whose builds are numbered from 3000, took the pitch from ten semitones to twelve
		// and slows the tempo to a half.
		if (build >= 3000)
		{
			ranges.Pitch = {-12, 12, 0.1};
			ranges.Tempo.Min = 0.5;
		}
		return ranges;
	}
}

bool player::IsSupportedPlayer(IAIMPCore *core)
{
	// v5.00 was built as 2344.
	return BuildNumber(core) >= 2344;
}

player::PlayerFeatures player::DetectPlayerFeatures(IAIMPCore *core)
{
	const int build = BuildNumber(core);
	return {
		.Playlist = {
			// v6.00 build 3090 brought both settings features.
			.ThumbnailsSetting = build >= 3090,
			.SettingsNotifications = build >= 3090,
			// v6.00 build 3105, of SDK 6.00 RC 3, as the playback and the shared settings.
			.GroupAutoCollapse = build >= 3105,
			// v5.10, built as 2418.
			.GroupShuffle = build >= 2418,
			.OwnPlayback = build >= 3105,
			.SharedSettings = build >= 3105,
			.ItemDeadState = build >= 3095,
		},
		.Templates = {
			// v5.10: before it there is no list to group by, and the one to sort by is written another way.
			.Lists = build >= 2418,
			.Macros = build >= 3105,
		},
		.Playback = {
			// Seen in v6.00 build 3097; the SDK names it from build 3100.
			.RepeatModeProperty = build >= 3097,
			// v6.00 build 3100, of SDK 6.00 RC 2: the core hands it out from then on.
			.QueueClear = build >= 3100,
			// v5.02, built as 2370.
			.ItemAtStart = build >= 2370,
		},
		.Sound = SoundRangesOf(build),
		.Ui = {
			// v5.11, built as 2436.
			.SideAlignmentInOrder = build >= 2436,
			.PanelInset = build >= 2436 && build < 2730 ? 2 : 0,
			// v6.00, whose builds are numbered from 3000.
			.FormClientSize = build >= 3000,
			// v5.40, built as 2730.
			.ScrollBoxWheel = build >= 2730,
			.ScrollBoxBorderWhole = build >= 2730,
		},
	};
}

std::string player::AIMPVersion(IAIMPCore *core)
{
	IAIMPServiceVersionInfo *service = AcquireService<IAIMPServiceVersionInfo>(core, IID_IAIMPServiceVersionInfo);
	if (!service)
		return {};
	IAIMPString *str = nullptr;
	std::string result;
	if (Succeeded(service->FormatInfo(&str)) && str)
		result = ToStringAndRelease(str);
	service->Release();
	return result;
}
