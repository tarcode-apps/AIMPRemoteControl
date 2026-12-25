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
		// v6.00, whose builds are numbered from 3000, took the pitch from ten semitones to twelve.
		if (build >= 3000)
			ranges.Pitch = {-12, 12, 0.1};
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
		// v6.00 build 3090 brought both settings features.
		.ThumbnailsSetting = build >= 3090,
		.SettingsNotifications = build >= 3090,
		.DeadState = build >= 3095,
		// Seen in v6.00 build 3097; the SDK names it from build 3100.
		.RepeatModeProperty = build >= 3097,
		// v6.00 build 3100, of SDK 6.00 RC 2: the core hands it out from then on.
		.QueueClear = build >= 3100,
		// v5.10, built as 2418.
		.GroupShuffle = build >= 2418,
		// v5.10 too: before it there is no list to group by, and the one to sort by is written another way.
		.TemplateLists = build >= 2418,
		// v6.00 build 3105, of SDK 6.00 RC 3.
		.PlaylistPlayback = build >= 3105,
		.GroupAutoCollapse = build >= 3105,
		.ManagerSettings = build >= 3105,
		.MacroList = build >= 3105,
		.Sound = SoundRangesOf(build),
		// v5.11, built as 2436.
		.SideAlignmentInOrder = build >= 2436,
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
