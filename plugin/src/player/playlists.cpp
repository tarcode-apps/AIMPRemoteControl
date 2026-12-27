#include "playlists.h"

#include <algorithm>
#include <cmath>
#include <initializer_list>
#include <random>

#include "apiCore.h"
#include "apiPlaylists.h"
#include "aimpHelper.h"
#include "effects.h"
#include "playerFeatures.h"
#include "playerState.h"
#include "playlistOptions.h"

namespace
{
	std::optional<player::PlaylistInfo> Describe(IAIMPPlaylist *playlist, const player::PlayerFeatures &features, bool ownPlaybackModes)
	{
		IAIMPPropertyList *props = PlaylistProperties(playlist);
		if (!props)
			return std::nullopt;

		player::PlaylistInfo info;
		info.Id = GetPropertyAsString(props, AIMP_PLAYLIST_PROPID_ID);
		info.Name = GetPropertyAsString(props, AIMP_PLAYLIST_PROPID_NAME);
		INT32 readOnly = 0;
		props->GetValueAsInt32(AIMP_PLAYLIST_PROPID_READONLY, &readOnly);
		info.ReadOnly = readOnly != 0;
		props->GetValueAsFloat(AIMP_PLAYLIST_PROPID_DURATION, &info.Duration);
		INT64 size = 0;
		props->GetValueAsInt64(AIMP_PLAYLIST_PROPID_SIZE, &size);
		info.Size = size;
		// `untold` is the answer for a property the player does not have.
		const auto flag = [props](int propId, bool untold = true)
		{
			INT32 value = untold;
			props->GetValueAsInt32(propId, &value);
			return value != 0;
		};
		info.View.Own = flag(AIMP_PLAYLIST_PROPID_VIEW_OVERRIDEN, false);
		info.View.ShowNumbers = flag(AIMP_PLAYLIST_PROPID_VIEW_NUMBERS);
		info.View.AbsoluteNumbers = flag(AIMP_PLAYLIST_PROPID_VIEW_NUMBERS_ABSOLUTE);
		info.View.ShowDuration = flag(AIMP_PLAYLIST_PROPID_VIEW_DURATION);
		info.View.ShowSecondLine = flag(AIMP_PLAYLIST_PROPID_VIEW_SECOND_LINE);
		// An older player has no thumbnail setting; it shows them with the second line.
		info.View.ShowThumbnails = features.Playlist.ThumbnailsSetting ? flag(AIMP_PLAYLIST_PROPID_VIEW_THUMBNAILS) : info.View.ShowSecondLine;
		info.View.ShowMarks = flag(AIMP_PLAYLIST_PROPID_VIEW_MARKS);
		info.View.ShowSwitches = flag(AIMP_PLAYLIST_PROPID_VIEW_SWITCHES);
		info.View.ShowExpandButtons = flag(AIMP_PLAYLIST_PROPID_VIEW_EXPAND_BUTTONS);
		info.Grouping.Own = flag(AIMP_PLAYLIST_PROPID_GROUPPING_OVERRIDEN, false);
		info.Grouping.Enabled = flag(AIMP_PLAYLIST_PROPID_GROUPPING);
		info.Grouping.Template = GetPropertyAsString(props, AIMP_PLAYLIST_PROPID_GROUPPING_TEMPLATE);
		info.Grouping.AutoMerge = flag(AIMP_PLAYLIST_PROPID_GROUPPING_AUTOMERGING);
		info.Grouping.AutoCollapse = features.Playlist.GroupAutoCollapse && flag(AIMP_PLAYLIST_PROPID_GROUPPING_AUTOCOLLAPSE, false);
		info.Formatting.Own = flag(AIMP_PLAYLIST_PROPID_FORMATING_OVERRIDEN, false);
		info.Formatting.Line1 = GetPropertyAsString(props, AIMP_PLAYLIST_PROPID_FORMATING_LINE1_TEMPLATE);
		info.Formatting.Line2 = GetPropertyAsString(props, AIMP_PLAYLIST_PROPID_FORMATING_LINE2_TEMPLATE);
		if (features.Playlist.OwnPlayback)
		{
			INT32 shuffle = 0;
			if (ownPlaybackModes && Succeeded(props->GetValueAsInt32(AIMP_PLAYLIST_PROPID_SHUFFLE, &shuffle)))
				info.Shuffle = shuffle != 0;
			// In percent, zero while the playlist has none of its own.
			double tempo = 0;
			if (Succeeded(props->GetValueAsFloat(AIMP_PLAYLIST_PROPID_TEMPO, &tempo)) && tempo > 0)
				info.Tempo = tempo / 100;
		}
		props->Release();

		info.ItemCount = playlist->GetItemCount();
		return info;
	}
}

void player::VisitPlaylistFiles(IAIMPCore *core, const std::string &playlistId, const std::function<void(const std::string &file)> &visit)
{
	IAIMPPlaylist *playlist = LoadedPlaylistByAIMPId(core, playlistId);
	if (!playlist)
		return;
	IAIMPObjectList *files = nullptr;
	if (Succeeded(playlist->GetFiles(0, &files)) && files)
	{
		const INT32 count = files->GetCount();
		for (INT32 i = 0; i < count; ++i)
		{
			IAIMPString *name = nullptr;
			if (Succeeded(files->GetObject(i, IID_IAIMPString, reinterpret_cast<void **>(&name))) && name)
			{
				visit(IAIMPStringToString(name));
				name->Release();
			}
		}
		files->Release();
	}
	playlist->Release();
}

std::vector<player::PlaylistInfo> player::GetPlaylists(IAIMPCore *core, const PlayerFeatures &features)
{
	std::vector<PlaylistInfo> result;

	IAIMPServicePlaylistManager *mgr = nullptr;
	if (Failed(core->QueryInterface(IID_IAIMPServicePlaylistManager, reinterpret_cast<void **>(&mgr))) || !mgr)
		return result;

	const bool ownPlaybackModes = OwnPlaybackModes(core, features);
	const INT32 count = mgr->GetLoadedPlaylistCount();
	for (INT32 i = 0; i < count; ++i)
	{
		IAIMPPlaylist *playlist = nullptr;
		if (Succeeded(mgr->GetLoadedPlaylist(i, &playlist)) && playlist)
		{
			if (std::optional<PlaylistInfo> info = Describe(playlist, features, ownPlaybackModes))
				result.push_back(std::move(*info));
			playlist->Release();
		}
	}
	mgr->Release();
	return result;
}

std::string player::CreatePlaylist(IAIMPCore *core, const std::string &name)
{
	IAIMPServicePlaylistManager *mgr = AcquireService<IAIMPServicePlaylistManager>(core, IID_IAIMPServicePlaylistManager);
	if (!mgr)
		return {};

	std::string id;
	IAIMPString *aimpName = name.empty() ? nullptr : StringToIAIMPString(core, name);
	IAIMPPlaylist *playlist = nullptr;
	if (Succeeded(mgr->CreatePlaylist(aimpName, false, &playlist)) && playlist)
	{
		id = GetPlaylistAIMPId(playlist);
		playlist->Release();
	}
	if (aimpName)
		aimpName->Release();
	mgr->Release();
	return id;
}

player::MutationResult player::RenamePlaylist(IAIMPCore *core, const std::string &playlistId, const std::string &name)
{
	IAIMPPlaylist *playlist = LoadedPlaylistByAIMPId(core, playlistId);
	if (!playlist)
		return MutationResult::PlaylistNotFound;

	HRESULT hr = E_FAIL;
	IAIMPPropertyList *props = PlaylistProperties(playlist);
	if (props)
	{
		if (IAIMPString *aimpName = StringToIAIMPString(core, name))
		{
			hr = props->SetValueAsObject(AIMP_PLAYLIST_PROPID_NAME, aimpName);
			aimpName->Release();
		}
		props->Release();
	}
	playlist->Release();
	return Succeeded(hr) ? MutationResult::Ok : MutationResult::Failed;
}

player::MutationResult player::RemovePlaylist(IAIMPCore *core, const std::string &playlistId)
{
	IAIMPPlaylist *playlist = LoadedPlaylistByAIMPId(core, playlistId);
	if (!playlist)
		return MutationResult::PlaylistNotFound;

	const HRESULT hr = playlist->Close(AIMP_PLAYLIST_CLOSE_FLAGS_FORCE_REMOVE);
	playlist->Release();
	return Succeeded(hr) ? MutationResult::Ok : MutationResult::Failed;
}

player::MutationResult player::OpenWritablePlaylist(IAIMPCore *core, const std::string &playlistId, IAIMPPlaylist *&playlist)
{
	playlist = LoadedPlaylistByAIMPId(core, playlistId);
	if (!playlist)
		return MutationResult::PlaylistNotFound;
	INT32 readOnly = 0;
	IAIMPPropertyList *props = PlaylistProperties(playlist);
	if (props)
	{
		props->GetValueAsInt32(AIMP_PLAYLIST_PROPID_READONLY, &readOnly);
		props->Release();
	}
	if (!readOnly)
		return MutationResult::Ok;
	playlist->Release();
	playlist = nullptr;
	return MutationResult::PlaylistReadOnly;
}

player::MutationResult player::AddFiles(IAIMPCore *core, const std::string &playlistId, const std::vector<std::string> &uris,
										 Placement placement, std::int32_t index)
{
	IAIMPPlaylist *playlist = nullptr;
	if (const MutationResult opened = OpenWritablePlaylist(core, playlistId, playlist); opened != MutationResult::Ok)
		return opened;
	const INT32 before = playlist->GetItemCount();
	INT32 insertIn = -1;
	if (placement == Placement::Start)
		insertIn = 0;
	else if (placement == Placement::At)
		insertIn = std::clamp<INT32>(index, 0, before);
	// Expanding a large folder on the main thread would freeze the player, so it is
	// left to the background; the scatter alone needs the new items in place when
	// AddList returns.
	const DWORD flags = placement == Placement::Scatter ? AIMP_PLAYLIST_ADD_FLAGS_NOTHREADING : 0;
	HRESULT hr = AddFilesToPlaylist(core, playlist, uris, flags, insertIn);
	if (Succeeded(hr) && placement == Placement::Scatter)
	{
		const INT32 after = playlist->GetItemCount();
		std::vector<IAIMPPlaylistItem *> added;
		for (INT32 i = before; i < after; ++i)
		{
			IAIMPPlaylistItem *item = nullptr;
			if (Succeeded(playlist->GetItem(i, IID_IAIMPPlaylistItem, reinterpret_cast<void **>(&item))) && item)
				added.push_back(item);
		}
		std::mt19937 random(std::random_device{}());
		std::uniform_int_distribution<INT32> anywhere(0, after - 1);
		playlist->BeginUpdate();
		for (IAIMPPlaylistItem *item : added)
			if (Succeeded(hr))
				hr = item->SetValueAsInt32(AIMP_PLAYLISTITEM_PROPID_INDEX, anywhere(random));
		playlist->EndUpdate();
		for (IAIMPPlaylistItem *item : added)
			item->Release();
	}
	playlist->Release();
	return Succeeded(hr) ? MutationResult::Ok : MutationResult::Failed;
}

namespace
{
	// Whether the player can keep all that is asked. A setting it does not have is told by a
	// fixed value, and only that one is taken back.
	bool KeepsSettings(IAIMPCore *core, const player::PlayerFeatures &features, const player::PlaylistSettingsPatch &patch)
	{
		if (patch.View && patch.View->Own && !features.Playlist.ThumbnailsSetting && patch.View->ShowThumbnails != patch.View->ShowSecondLine)
			return false;
		if (patch.Grouping && patch.Grouping->Own && !features.Playlist.GroupAutoCollapse && patch.Grouping->AutoCollapse)
			return false;
		// A playlist has a shuffle only where the player keeps one for each.
		if (patch.Shuffle && !player::OwnPlaybackModes(core, features))
			return false;
		return !patch.Tempo || features.Playlist.OwnPlayback;
	}
}

player::MutationResult player::SetPlaylistSettings(IAIMPCore *core, const PlayerFeatures &features, const std::string &playlistId,
												  const PlaylistSettingsPatch &patch)
{
	IAIMPPlaylist *playlist = LoadedPlaylistByAIMPId(core, playlistId);
	if (!playlist)
		return MutationResult::PlaylistNotFound;
	IAIMPPropertyList *props = PlaylistProperties(playlist);
	if (!props || !KeepsSettings(core, features, patch))
	{
		if (props)
			props->Release();
		playlist->Release();
		return MutationResult::Failed;
	}

	// The player keeps a playlist's tempo in whole percent, zero for none of its own.
	const double tempo = patch.Tempo ? std::round(*patch.Tempo * 100) : 0;
	double tempoBefore = 0;
	if (patch.Tempo)
		props->GetValueAsFloat(AIMP_PLAYLIST_PROPID_TEMPO, &tempoBefore);

	bool ok = true;
	const auto setFlag = [&](int propId, bool value)
	{
		ok = Succeeded(props->SetValueAsInt32(propId, value ? 1 : 0)) && ok;
	};
	const auto setText = [&](int propId, const std::string &value)
	{
		IAIMPString *text = StringToIAIMPString(core, value);
		ok = text && Succeeded(props->SetValueAsObject(propId, text)) && ok;
		if (text)
			text->Release();
	};

	// In one update, so that the player regroups and reformats the playlist once.
	playlist->BeginUpdate();
	if (patch.View)
	{
		setFlag(AIMP_PLAYLIST_PROPID_VIEW_OVERRIDEN, patch.View->Own);
		if (patch.View->Own)
		{
			setFlag(AIMP_PLAYLIST_PROPID_VIEW_NUMBERS, patch.View->ShowNumbers);
			setFlag(AIMP_PLAYLIST_PROPID_VIEW_NUMBERS_ABSOLUTE, patch.View->AbsoluteNumbers);
			setFlag(AIMP_PLAYLIST_PROPID_VIEW_DURATION, patch.View->ShowDuration);
			setFlag(AIMP_PLAYLIST_PROPID_VIEW_SECOND_LINE, patch.View->ShowSecondLine);
			// An older player has no thumbnail setting; it shows them with the second line.
			if (features.Playlist.ThumbnailsSetting)
				setFlag(AIMP_PLAYLIST_PROPID_VIEW_THUMBNAILS, patch.View->ShowThumbnails);
			setFlag(AIMP_PLAYLIST_PROPID_VIEW_MARKS, patch.View->ShowMarks);
			setFlag(AIMP_PLAYLIST_PROPID_VIEW_SWITCHES, patch.View->ShowSwitches);
			setFlag(AIMP_PLAYLIST_PROPID_VIEW_EXPAND_BUTTONS, patch.View->ShowExpandButtons);
		}
	}
	if (patch.Grouping)
	{
		setFlag(AIMP_PLAYLIST_PROPID_GROUPPING_OVERRIDEN, patch.Grouping->Own);
		if (patch.Grouping->Own)
		{
			setFlag(AIMP_PLAYLIST_PROPID_GROUPPING, patch.Grouping->Enabled);
			setText(AIMP_PLAYLIST_PROPID_GROUPPING_TEMPLATE, patch.Grouping->Template);
			setFlag(AIMP_PLAYLIST_PROPID_GROUPPING_AUTOMERGING, patch.Grouping->AutoMerge);
			if (features.Playlist.GroupAutoCollapse)
				setFlag(AIMP_PLAYLIST_PROPID_GROUPPING_AUTOCOLLAPSE, patch.Grouping->AutoCollapse);
		}
	}
	if (patch.Formatting)
	{
		setFlag(AIMP_PLAYLIST_PROPID_FORMATING_OVERRIDEN, patch.Formatting->Own);
		if (patch.Formatting->Own)
		{
			setText(AIMP_PLAYLIST_PROPID_FORMATING_LINE1_TEMPLATE, patch.Formatting->Line1);
			setText(AIMP_PLAYLIST_PROPID_FORMATING_LINE2_TEMPLATE, patch.Formatting->Line2);
		}
	}
	if (patch.Shuffle)
		setFlag(AIMP_PLAYLIST_PROPID_SHUFFLE, *patch.Shuffle);
	if (patch.Tempo)
		ok = Succeeded(props->SetValueAsFloat(AIMP_PLAYLIST_PROPID_TEMPO, tempo)) && ok;
	playlist->EndUpdate();

	// The player plays by a playlist's new tempo from its next track on, and a playlist
	// that lost its own at the recorded one; the playlist that plays takes either at
	// once, as it takes its shuffle.
	if (ok && patch.Tempo && (tempo > 0 || tempoBefore > 0) && PlayingPlaylistId(core) == playlistId)
	{
		EffectsPatch playing;
		playing.Tempo = tempo > 0 ? static_cast<float>(tempo / 100) : 1.0f;
		ok = ApplyEffectsPatch(core, playing);
	}

	props->Release();
	playlist->Release();
	return ok ? MutationResult::Ok : MutationResult::Failed;
}

std::string player::SettingsSnapshot(IAIMPPlaylist *playlist)
{
	IAIMPPropertyList *props = PlaylistProperties(playlist);
	if (!props)
		return {};

	std::string settings;
	for (const int propId : {AIMP_PLAYLIST_PROPID_VIEW_OVERRIDEN, AIMP_PLAYLIST_PROPID_VIEW_NUMBERS,
							 AIMP_PLAYLIST_PROPID_VIEW_NUMBERS_ABSOLUTE, AIMP_PLAYLIST_PROPID_VIEW_DURATION,
							 AIMP_PLAYLIST_PROPID_VIEW_SECOND_LINE, AIMP_PLAYLIST_PROPID_VIEW_MARKS,
							 AIMP_PLAYLIST_PROPID_VIEW_SWITCHES, AIMP_PLAYLIST_PROPID_VIEW_EXPAND_BUTTONS,
							 AIMP_PLAYLIST_PROPID_GROUPPING_OVERRIDEN, AIMP_PLAYLIST_PROPID_GROUPPING,
							 AIMP_PLAYLIST_PROPID_GROUPPING_AUTOMERGING, AIMP_PLAYLIST_PROPID_FORMATING_OVERRIDEN})
	{
		INT32 value = 0;
		props->GetValueAsInt32(propId, &value);
		settings += value ? '1' : '0';
	}
	for (const int propId : {AIMP_PLAYLIST_PROPID_FORMATING_LINE1_TEMPLATE, AIMP_PLAYLIST_PROPID_FORMATING_LINE2_TEMPLATE,
							 AIMP_PLAYLIST_PROPID_GROUPPING_TEMPLATE})
		settings += GetPropertyAsString(props, propId) + '\n';
	props->Release();
	return settings;
}

std::string player::GetPlaylistAIMPId(IAIMPPlaylist *playlist)
{
	if (!playlist)
		return {};
	IAIMPPropertyList *props = PlaylistProperties(playlist);
	if (!props)
		return {};
	std::string aimpId = GetPropertyAsString(props, AIMP_PLAYLIST_PROPID_ID);
	props->Release();
	return aimpId;
}

IAIMPPlaylist *player::LoadedPlaylistByAIMPId(IAIMPCore *core, const std::string &aimpId)
{
	if (aimpId.empty())
		return nullptr;

	IAIMPServicePlaylistManager *mgr = nullptr;
	if (Failed(core->QueryInterface(IID_IAIMPServicePlaylistManager, reinterpret_cast<void **>(&mgr))) || !mgr)
		return nullptr;

	IAIMPPlaylist *playlist = nullptr;
	if (IAIMPString *key = StringToIAIMPString(core, aimpId))
	{
		if (Failed(mgr->GetLoadedPlaylistByID(key, &playlist)))
			playlist = nullptr;
		key->Release();
	}
	mgr->Release();
	return playlist;
}

HRESULT player::AddFilesToPlaylist(IAIMPCore *core, IAIMPPlaylist *playlist, const std::vector<std::string> &fileUris, DWORD flags, INT32 insertIn)
{
	HRESULT hr = E_FAIL;
	IAIMPObjectList *list = nullptr;
	if (Succeeded(core->CreateObject(IID_IAIMPObjectList, reinterpret_cast<void **>(&list))) && list)
	{
		for (const std::string &uri : fileUris)
		{
			if (IAIMPString *s = StringToIAIMPString(core, uri))
			{
				list->Add(s);
				s->Release();
			}
		}
		hr = playlist->AddList(list, flags, insertIn);
		list->Release();
	}
	return hr;
}
