#include "playlistsController.h"

#include "server/apiErrors.h"

#include <algorithm>
#include <cctype>
#include <cstdint>
#include <filesystem>
#include <optional>
#include <regex>
#include <utility>
#include <string>
#include <system_error>
#include <vector>

#include <nlohmann/json.hpp>

#include "apiPlaylists.h"
#include "delphiDateTime.h"
#include "fileAccess.h"
#include "helpers/contentDisposition.h"
#include "helpers/itemJson.h"
#include "helpers/requestHelpers.h"
#include "mainThreadRunner.h"
#include "player/locate.h"
#include "player/lyrics.h"
#include "player/playlistItems.h"
#include "player/playlistOptions.h"
#include "player/playlists.h"
#include "player/stateUpdateEvents.h"
#include "player/templateMacros.h"
#include "player/trackFile.h"
#include "player/trackInfo.h"
#include "player/uploads.h"
#include "server/requestScope.h"
#include "settings.h"
#include "utf8Path.h"

namespace
{
	using webapi::CheckRevision;
	using webapi::DefaultPageLimit;
	using webapi::EnabledBody;
	using webapi::MaxPageLimit;
	using webapi::MoveBody;
	using webapi::OptionalField;
	using webapi::QueryInt;
	using webapi::QueryString;
	using webapi::RevisionOf;
	using webapi::SearchText;
	using webapi::StringArray;
	using webapi::ThrowUnlessOk;

	const char *LyricsTypeName(player::LyricsType type)
	{
		switch (type)
		{
		case player::LyricsType::Unsynced:
			return "unsynced";
		case player::LyricsType::Synced:
			return "synced";
		default:
			return "none";
		}
	}

	nlohmann::json ToJson(const player::Lyrics &lyrics)
	{
		nlohmann::json lines = nlohmann::json::array();
		for (const player::LyricsLine &line : lyrics.Lines)
		{
			nlohmann::json json{{"text", line.Text}};
			if (lyrics.Type == player::LyricsType::Synced)
				json["time"] = line.Time;
			lines.push_back(std::move(json));
		}
		return {{"type", LyricsTypeName(lyrics.Type)}, {"lines", std::move(lines)}};
	}

	// A scheme and "://", which no path has.
	bool IsUrl(const std::string &text)
	{
		const std::size_t colon = text.find("://");
		if (colon == std::string::npos || colon == 0)
			return false;
		return std::all_of(text.begin(), text.begin() + static_cast<std::ptrdiff_t>(colon), [](unsigned char c)
						   { return std::isalnum(c) || c == '+' || c == '-' || c == '.'; });
	}

	// The files of an upload, with their folders, until they are added: whatever
	// fails on the way, nothing of them is left.
	class Upload
	{
	public:
		explicit Upload(const Settings::FeatureSettings &features) : FWriter(features.EffectiveUploadFolder()) {}
		~Upload()
		{
			if (!FAdded)
				FWriter.Abandon();
		}

		// The top folders and the files outside any, for the player to add.
		std::vector<std::string> Receive(IUploadBody &body)
		{
			if (!FWriter.Ready())
				throw ApiError(500, "uploadFailed");
			if (!FWriter.HasRoomFor(body.DeclaredSize()))
				throw ApiError(507, "uploadNoSpace");
			const bool whole = body.ReadFiles([&](const UploadPart &part)
											  { return FWriter.Begin(part.FileName); },
											  [&](const char *data, std::size_t size)
											  { return FWriter.Write(data, size); });
			const player::SavedUploads saved = FWriter.Finish();
			if (saved.Failure == player::UploadFailure::NoSpace)
				throw ApiError(507, "uploadNoSpace");
			if (saved.Failure == player::UploadFailure::WriteFailed)
				throw ApiError(500, "uploadFailed");
			if (saved.Failure == player::UploadFailure::InvalidName || !whole || saved.Items.empty())
				throw ApiError(400, "invalidBody");
			return saved.Items;
		}

		void Added() { FAdded = true; }

	private:
		player::UploadWriter FWriter;
		bool FAdded = false;
	};

	struct UploadPlacement
	{
		player::Placement Placement = player::Placement::End;
		std::int32_t Index = 0;
	};

	UploadPlacement PlacementQuery(const ApiRequest &request)
	{
		const std::string name = QueryString(request, "placement");
		UploadPlacement result;
		if (name == "start")
			result.Placement = player::Placement::Start;
		else if (name == "scatter")
			result.Placement = player::Placement::Scatter;
		else if (name == "at")
		{
			result.Placement = player::Placement::At;
			result.Index = QueryInt(request, "index", -1, 0, INT32_MAX);
			if (result.Index < 0)
				throw ApiError(400, "invalidQuery");
		}
		else if (!name.empty() && name != "end")
			throw ApiError(400, "invalidQuery");
		return result;
	}

	nlohmann::json ToJson(const player::PlaylistViewSettings &view)
	{
		return {
			{"own", view.Own},
			{"showNumbers", view.ShowNumbers},
			{"absoluteNumbers", view.AbsoluteNumbers},
			{"showDuration", view.ShowDuration},
			{"showSecondLine", view.ShowSecondLine},
			{"showThumbnails", view.ShowThumbnails},
			{"showMarks", view.ShowMarks},
			{"showSwitches", view.ShowSwitches},
			{"showExpandButtons", view.ShowExpandButtons},
		};
	}

	nlohmann::json ToJson(const player::PlaylistGroupingSettings &grouping)
	{
		return {
			{"own", grouping.Own},
			{"enabled", grouping.Enabled},
			{"template", grouping.Template},
			{"autoMerge", grouping.AutoMerge},
			{"autoCollapse", grouping.AutoCollapse},
		};
	}

	nlohmann::json ToJson(const player::PlaylistFormattingSettings &formatting)
	{
		return {{"own", formatting.Own}, {"line1", formatting.Line1}, {"line2", formatting.Line2}};
	}

	nlohmann::json ToJson(const player::PlaylistInfo &playlist, std::uint64_t revision)
	{
		return {
			{"id", playlist.Id},
			{"name", playlist.Name},
			{"readOnly", playlist.ReadOnly},
			{"itemCount", playlist.ItemCount},
			{"duration", playlist.Duration},
			{"size", playlist.Size},
			{"revision", revision},
			{"view", ToJson(playlist.View)},
			{"grouping", ToJson(playlist.Grouping)},
			{"formatting", ToJson(playlist.Formatting)},
			{"playback",
			 {
				 {"shuffle", playlist.Shuffle ? nlohmann::json(*playlist.Shuffle) : nlohmann::json()},
				 {"tempo", playlist.Tempo ? nlohmann::json(*playlist.Tempo) : nlohmann::json()},
			 }},
		};
	}

	// A group of settings of a body; null when the body has none by the name.
	const nlohmann::json *SettingsGroup(const nlohmann::json &body, const char *name)
	{
		if (!body.contains(name))
			return nullptr;
		if (!body[name].is_object())
			throw ApiError(400, "invalidBody");
		return &body[name];
	}

	bool RequiredFlag(const nlohmann::json &group, const char *name)
	{
		if (!group.contains(name) || !group[name].is_boolean())
			throw ApiError(400, "invalidBody");
		return group[name].get<bool>();
	}

	std::string RequiredText(const nlohmann::json &group, const char *name)
	{
		if (!group.contains(name) || !group[name].is_string())
			throw ApiError(400, "invalidBody");
		return group[name].get<std::string>();
	}

	// A group the playlist is to have of its own comes whole; of one handed back to the
	// player's general settings only that is read.
	player::PlaylistSettingsPatch SettingsBody(const nlohmann::json &body, const player::ValueRange &tempoRange)
	{
		player::PlaylistSettingsPatch patch;
		if (const nlohmann::json *view = SettingsGroup(body, "view"))
		{
			player::PlaylistViewSettings settings;
			settings.Own = RequiredFlag(*view, "own");
			if (settings.Own)
			{
				settings.ShowNumbers = RequiredFlag(*view, "showNumbers");
				settings.AbsoluteNumbers = RequiredFlag(*view, "absoluteNumbers");
				settings.ShowDuration = RequiredFlag(*view, "showDuration");
				settings.ShowSecondLine = RequiredFlag(*view, "showSecondLine");
				settings.ShowThumbnails = RequiredFlag(*view, "showThumbnails");
				settings.ShowMarks = RequiredFlag(*view, "showMarks");
				settings.ShowSwitches = RequiredFlag(*view, "showSwitches");
				settings.ShowExpandButtons = RequiredFlag(*view, "showExpandButtons");
			}
			patch.View = settings;
		}
		if (const nlohmann::json *grouping = SettingsGroup(body, "grouping"))
		{
			player::PlaylistGroupingSettings settings;
			settings.Own = RequiredFlag(*grouping, "own");
			if (settings.Own)
			{
				settings.Enabled = RequiredFlag(*grouping, "enabled");
				settings.Template = RequiredText(*grouping, "template");
				settings.AutoMerge = RequiredFlag(*grouping, "autoMerge");
				settings.AutoCollapse = RequiredFlag(*grouping, "autoCollapse");
			}
			patch.Grouping = std::move(settings);
		}
		if (const nlohmann::json *formatting = SettingsGroup(body, "formatting"))
		{
			player::PlaylistFormattingSettings settings;
			settings.Own = RequiredFlag(*formatting, "own");
			if (settings.Own)
			{
				settings.Line1 = RequiredText(*formatting, "line1");
				settings.Line2 = RequiredText(*formatting, "line2");
			}
			patch.Formatting = std::move(settings);
		}
		if (const nlohmann::json *playback = SettingsGroup(body, "playback"))
		{
			patch.Shuffle = OptionalField<bool>(*playback, "shuffle", &nlohmann::json::is_boolean);
			// A number sets the tempo, null hands it back to the player.
			if (playback->contains("tempo"))
			{
				const nlohmann::json &tempo = (*playback)["tempo"];
				if (!tempo.is_null() && (!tempo.is_number() || tempo.get<double>() < tempoRange.Min || tempo.get<double>() > tempoRange.Max))
					throw ApiError(400, "invalidBody");
				patch.Tempo = tempo.is_null() ? 0 : tempo.get<double>();
			}
			if (!patch.Shuffle && !patch.Tempo)
				throw ApiError(400, "invalidBody");
		}
		return patch;
	}

	// The most rows a preview of templates tells.
	constexpr std::int32_t MaxPreviewRows = 10;

	nlohmann::json ToJson(const player::PlaylistGroup &group)
	{
		return {
			{"index", group.Index},
			{"name", group.Name},
			{"count", group.Count},
			{"enabledCount", group.EnabledCount},
			{"duration", group.Duration},
			{"size", group.Size},
			{"expanded", group.Expanded},
			{"firstPosition", group.FirstPosition},
		};
	}

	nlohmann::json ToJson(const player::TrackInfo &info, const std::string &playlistId, std::uint64_t revision)
	{
		const std::string lastPlayed = DelphiDateTimeToIso8601(info.LastPlayed);
		return {
			{"playlistId", playlistId},
			{"revision", revision},
			{"index", info.Index},
			{"fileUri", info.FileUri},
			{"fileName", info.FileName},
			{"isUrl", info.IsUrl},
			{"inContainer", info.InContainer},
			{"cover", player::CoverKey(info.Cover)},
			{"title", info.Title},
			{"artist", info.Artist},
			{"album", info.Album},
			{"albumArtist", info.AlbumArtist},
			{"genre", info.Genre},
			{"year", info.Year},
			{"trackNumber", info.TrackNumber},
			{"lyricist", info.Lyricist},
			{"format", info.Format},
			{"sampleRate", info.SampleRate},
			{"bitrate", info.Bitrate},
			{"bitDepth", info.BitDepth},
			{"channels", info.Channels},
			{"duration", info.Duration},
			{"size", info.Size},
			{"playCount", info.PlayCount},
			{"lastPlayed", lastPlayed.empty() ? nlohmann::json() : nlohmann::json(lastPlayed)},
		};
	}

	nlohmann::json ApplyGroupPatch(IAIMPCore *core, StateUpdateEvents &events, const ApiRequest &request,
								   const std::string &playlistId, std::optional<std::int32_t> index)
	{
		const nlohmann::json &body = request.Body;
		if (!body.is_object() || !body.contains("expanded") || !body["expanded"].is_boolean())
			throw ApiError(400, "invalidBody");
		CheckRevision(body, events, playlistId);
		const bool expanded = body["expanded"].get<bool>();
		ThrowUnlessOk(RunOnMainThread(core, [&]
									  { return player::SetGroupExpanded(core, playlistId, index, expanded); }));
		return nlohmann::json::object();
	}

	player::SortOptions SortBody(const nlohmann::json &body)
	{
		using player::SortMode;
		static const std::pair<const char *, SortMode> modes[] = {
			{"title", SortMode::Title},
			{"fileName", SortMode::FileName},
			{"duration", SortMode::Duration},
			{"artist", SortMode::Artist},
			{"inverse", SortMode::Inverse},
			{"random", SortMode::Random},
			{"randomGroups", SortMode::RandomGroups},
			{"randomGroupItems", SortMode::RandomGroupItems},
			{"randomAll", SortMode::RandomAll},
			{"template", SortMode::Template},
		};
		if (!body.is_object() || !body.contains("by") || !body["by"].is_string())
			throw ApiError(400, "invalidBody");
		const std::string by = body["by"].get<std::string>();
		const auto mode = std::find_if(std::begin(modes), std::end(modes), [&](const auto &entry)
									   { return by == entry.first; });
		if (mode == std::end(modes))
			throw ApiError(400, "invalidBody");

		player::SortOptions options;
		options.Mode = mode->second;
		options.Descending = OptionalField<bool>(body, "descending", &nlohmann::json::is_boolean).value_or(false);
		if (options.Mode == SortMode::Template)
		{
			if (!body.contains("template") || !body["template"].is_string() || body["template"].get<std::string>().empty())
				throw ApiError(400, "invalidBody");
			options.Template = body["template"].get<std::string>();
		}
		return options;
	}
}

bool webapi::PlaylistsController::IsItemFile(const std::string &path)
{
	static const std::regex route(ItemFileRoute);
	return std::regex_match(path, route);
}

void webapi::PlaylistsController::Register(IEndpointRouteBuilder &endpoints)
{
	endpoints.MapApi(HttpMethod::Get, "/api/v1/playlists", [core = FCore, &features = FFeatures, &events = FEvents](const ApiRequest &) -> nlohmann::json
			   {
		const std::vector<player::PlaylistInfo> playlists = RunOnMainThread(core, [&]
																			 { return player::GetPlaylists(core, features); });
		const StateUpdateEvents::PlaylistRevisions revisions = events.CurrentPlaylistRevisions();
		nlohmann::json result = nlohmann::json::array();
		for (const player::PlaylistInfo &playlist : playlists)
			result.push_back(ToJson(playlist, RevisionOf(revisions, playlist.Id)));
		return result; });

	endpoints.MapApi(HttpMethod::Get, "/api/v1/playlists/options", [core = FCore, &features = FFeatures](const ApiRequest &) -> nlohmann::json
			   {
		const auto [options, menu] = RunOnMainThread(core, [&]
													 { return std::pair(player::GetPlaylistOptions(core, features), player::TemplateMacros(core, features)); });
		nlohmann::json macros = nlohmann::json::array();
		for (const player::MacroCategory &category : menu)
		{
			nlohmann::json listed = nlohmann::json::array();
			for (const player::Macro &macro : category.Macros)
				listed.push_back({{"text", macro.Text}, {"description", macro.Description}});
			macros.push_back({{"category", category.Number}, {"title", category.Title}, {"macros", std::move(listed)}});
		}
		return {
			{"general", {{"view", ToJson(options.View)}, {"grouping", ToJson(options.Grouping)}, {"formatting", ToJson(options.Formatting)}}},
			{"groupingTemplates", options.GroupingTemplates},
			{"sortTemplates", options.SortTemplates},
			{"macros", std::move(macros)},
		}; });

	endpoints.MapApi(HttpMethod::Post, "/api/v1/playlists", [core = FCore](const ApiRequest &request) -> nlohmann::json
			   {
		const nlohmann::json &body = request.Body;
		if (!body.is_null() && !body.is_object())
			throw ApiError(400, "invalidBody");
		const std::string name = body.is_null() ? std::string() : OptionalField<std::string>(body, "name", &nlohmann::json::is_string).value_or(std::string());
		const std::string id = RunOnMainThread(core, [&]
												{ return player::CreatePlaylist(core, name); });
		if (id.empty())
			throw ApiError(500, "playlistUpdateFailed");
		return {{"id", id}}; });

	endpoints.MapApi(HttpMethod::Patch, R"(/api/v1/playlists/([^/]+))", [core = FCore, &features = FFeatures](const ApiRequest &request) -> nlohmann::json
			   {
		const std::string playlistId = request.PathMatches.at(0);
		const nlohmann::json &body = request.Body;
		if (!body.is_object())
			throw ApiError(400, "invalidBody");
		const std::optional<std::string> name = OptionalField<std::string>(body, "name", &nlohmann::json::is_string);
		const player::PlaylistSettingsPatch settings = SettingsBody(body, features.Sound.Tempo);
		const bool hasSettings = settings.View || settings.Grouping || settings.Formatting || settings.Shuffle || settings.Tempo;
		if (!name && !hasSettings)
			throw ApiError(400, "invalidBody");
		ThrowUnlessOk(RunOnMainThread(core, [&]
									  {
			// The settings first: those the player has not are refused before anything changes.
			if (hasSettings)
				if (const player::MutationResult set = player::SetPlaylistSettings(core, features, playlistId, settings); set != player::MutationResult::Ok)
					return set;
			return name ? player::RenamePlaylist(core, playlistId, *name) : player::MutationResult::Ok; }));
		return nlohmann::json::object(); });

	endpoints.MapApi(HttpMethod::Post, R"(/api/v1/playlists/([^/]+)/preview)", [core = FCore](const ApiRequest &request) -> nlohmann::json
			   {
		const std::string playlistId = request.PathMatches.at(0);
		const nlohmann::json &body = request.Body;
		if (!body.is_object())
			throw ApiError(400, "invalidBody");
		player::PreviewTemplates templates;
		if (const nlohmann::json *grouping = SettingsGroup(body, "grouping"))
			templates.Grouping = OptionalField<std::string>(*grouping, "template", &nlohmann::json::is_string);
		if (const nlohmann::json *formatting = SettingsGroup(body, "formatting"))
		{
			templates.Line1 = OptionalField<std::string>(*formatting, "line1", &nlohmann::json::is_string);
			templates.Line2 = OptionalField<std::string>(*formatting, "line2", &nlohmann::json::is_string);
		}
		const std::int32_t limit = std::clamp(OptionalField<std::int32_t>(body, "limit", &nlohmann::json::is_number_unsigned).value_or(MaxPreviewRows), 1, MaxPreviewRows);
		const std::optional<std::vector<player::PreviewRow>> rows = RunOnMainThread(core, [&]
																				   { return player::PreviewPlaylistRows(core, playlistId, templates, limit); });
		if (!rows)
			throw ApiError(404, "playlistNotFound");
		nlohmann::json items = nlohmann::json::array();
		for (const player::PreviewRow &row : *rows)
			items.push_back({{"group", row.Group}, {"displayText", row.DisplayText}, {"secondLine", row.SecondLine}, {"duration", row.Duration}});
		return {{"items", std::move(items)}}; });

	endpoints.MapApi(HttpMethod::Delete, R"(/api/v1/playlists/([^/]+))", [core = FCore](const ApiRequest &request) -> nlohmann::json
			   {
		const std::string playlistId = request.PathMatches.at(0);
		ThrowUnlessOk(RunOnMainThread(core, [&]
									  { return player::RemovePlaylist(core, playlistId); }));
		return nlohmann::json::object(); });

	endpoints.MapApi(HttpMethod::Post, R"(/api/v1/playlists/([^/]+)/items)", [core = FCore](const ApiRequest &request) -> nlohmann::json
			   {
		const std::string playlistId = request.PathMatches.at(0);
		const nlohmann::json &body = request.Body;
		if (!body.is_object())
			throw ApiError(400, "invalidBody");
		std::vector<std::string> uris = StringArray(body, "files", false);
		const std::vector<std::string> urls = StringArray(body, "urls", false);
		if (uris.empty() && urls.empty())
			throw ApiError(400, "invalidBody");
		for (const std::string &file : uris)
			if (file.empty())
				throw ApiError(400, "invalidBody");
		for (const std::string &url : urls)
			if (!IsUrl(url))
				throw ApiError(400, "invalidBody");
		if (!uris.empty() && !requestScope::Permissions().BrowseFiles)
			throw ApiError(403, "browseFilesDisabled");
		uris.insert(uris.end(), urls.begin(), urls.end());
		ThrowUnlessOk(RunOnMainThread(core, [&]
									  { return player::AddFiles(core, playlistId, uris); }));
		return nlohmann::json::object(); });

	// The index of `at` is not checked against a revision: the player changes the
	// revision as it reads the tags of new items, a job may wait in its queue
	// behind another of the playlist, and a refusal costs the whole upload, while
	// a change moves the files a little.
	endpoints.MapApiUpload(R"(/api/v1/playlists/([^/]+)/upload)", [core = FCore, &settings = FSettings](const ApiRequest &request, IUploadBody &body) -> nlohmann::json
			   {
		const std::string playlistId = request.PathMatches.at(0);
		if (!requestScope::Permissions().UploadTracks)
			throw ApiError(403, "uploadDisabled");
		const Settings::FeatureSettings features = settings.Get().Features;
		const UploadPlacement placement = PlacementQuery(request);
		// Nothing is read or written for a playlist that cannot take the files.
		ThrowUnlessOk(RunOnMainThread(core, [&]
									  {
			IAIMPPlaylist *playlist = nullptr;
			const player::MutationResult writable = player::OpenWritablePlaylist(core, playlistId, playlist);
			if (playlist)
				playlist->Release();
			return writable; }));
		Upload upload(features);
		const std::vector<std::string> items = upload.Receive(body);
		ThrowUnlessOk(RunOnMainThread(core, [&]
									  { return player::AddFiles(core, playlistId, items, placement.Placement, placement.Index); }));
		upload.Added();
		return nlohmann::json::object(); });

	endpoints.MapApiUpload("/api/v1/playlists/upload", [core = FCore, &settings = FSettings](const ApiRequest &, IUploadBody &body) -> nlohmann::json
			   {
		if (!requestScope::Permissions().UploadTracks)
			throw ApiError(403, "uploadDisabled");
		const Settings::FeatureSettings features = settings.Get().Features;
		Upload upload(features);
		const std::vector<std::string> items = upload.Receive(body);
		// Created only now, so that a failed upload leaves no empty playlist.
		const std::string id = RunOnMainThread(core, [&]
												{
			const std::string created = player::CreatePlaylist(core, std::string());
			if (!created.empty() && player::AddFiles(core, created, items) != player::MutationResult::Ok)
			{
				player::RemovePlaylist(core, created);
				return std::string();
			}
			return created; });
		if (id.empty())
			throw ApiError(500, "playlistUpdateFailed");
		upload.Added();
		return {{"id", id}}; });

	endpoints.MapApi(HttpMethod::Get, R"(/api/v1/playlists/([^/]+)/items)", [core = FCore, &features = FFeatures, &events = FEvents](const ApiRequest &request) -> nlohmann::json
			   {
		const std::string playlistId = request.PathMatches.at(0);
		player::ItemsQuery query;
		query.Offset = QueryInt(request, "offset", 0, 0, INT32_MAX);
		query.Limit = QueryInt(request, "limit", DefaultPageLimit, 1, MaxPageLimit);
		query.Search = SearchText(request);

		// The revision is read before the items so that a change racing with the read
		// makes the page look older, never newer, than it is.
		const std::uint64_t revision = events.PlaylistRevision(playlistId);
		const std::optional<player::ItemsPage> page = RunOnMainThread(core, [&]
																	   { return player::GetPlaylistItems(core, features, playlistId, query); });
		if (!page)
			throw ApiError(404, "playlistNotFound");

		nlohmann::json items = nlohmann::json::array();
		for (const player::PlaylistItem &item : page->Items)
			items.push_back(ItemJson(item));
		nlohmann::json result = {
			{"total", page->Total},
			{"revision", revision},
			{"offset", page->Offset},
			{"items", std::move(items)},
		};
		if (page->Matches)
		{
			result["duration"] = page->Matches->Duration;
			result["size"] = page->Matches->Size;
		}
		return result; });

	// No revision check on an item's own properties: changes made in quick
	// succession must all count, and each of them changes the playlist.
	endpoints.MapApi(HttpMethod::Patch, R"(/api/v1/playlists/([^/]+)/items/(\d+)/mark)", [core = FCore](const ApiRequest &request) -> nlohmann::json
			   {
		const std::string playlistId = request.PathMatches.at(0);
		const std::int32_t index = PathNumber(request, 1, "itemNotFound");
		const nlohmann::json &body = request.Body;
		if (!body.is_object() || !body.contains("mark") || !body["mark"].is_number_unsigned() || body["mark"].get<std::int32_t>() > 5)
			throw ApiError(400, "invalidBody");
		const std::int32_t mark = body["mark"].get<std::int32_t>();
		ThrowUnlessOk(RunOnMainThread(core, [&]
									  { return player::SetItemMark(core, playlistId, index, mark); }));
		return nlohmann::json::object(); });

	endpoints.MapApi(HttpMethod::Patch, R"(/api/v1/playlists/([^/]+)/items/(\d+)/enabled)", [core = FCore](const ApiRequest &request) -> nlohmann::json
			   {
		const std::string playlistId = request.PathMatches.at(0);
		const std::int32_t index = PathNumber(request, 1, "itemNotFound");
		const bool enabled = EnabledBody(request.Body);
		ThrowUnlessOk(RunOnMainThread(core, [&]
									  { return player::SetItemEnabled(core, playlistId, index, enabled); }));
		return nlohmann::json::object(); });

	// By the URI rather than the index: the information belongs to the file, and a
	// screen that shows it outlives the revision it was opened at.
	endpoints.MapApi(HttpMethod::Get, R"(/api/v1/playlists/([^/]+)/items/info)", [core = FCore, &events = FEvents](const ApiRequest &request) -> nlohmann::json
			   {
		const std::string playlistId = request.PathMatches.at(0);
		const std::string fileUri = QueryString(request, "uri");
		if (fileUri.empty())
			throw ApiError(400, "invalidQuery");
		const std::uint64_t revision = events.PlaylistRevision(playlistId);
		player::TrackInfo info;
		ThrowUnlessOk(RunOnMainThread(core, [&]
									  { return player::ReadTrackInfo(core, playlistId, fileUri, info); }));
		return ToJson(info, playlistId, revision); });

	// The lookup waits for the player's providers, so it stays on the request's thread.
	endpoints.MapApi(HttpMethod::Get, R"(/api/v1/playlists/([^/]+)/items/lyrics)", [core = FCore](const ApiRequest &request) -> nlohmann::json
			   {
		const std::string fileUri = QueryString(request, "uri");
		if (fileUri.empty())
			throw ApiError(400, "invalidQuery");
		player::Lyrics lyrics;
		ThrowUnlessOk(player::ReadLyrics(core, request.PathMatches.at(0), fileUri, lyrics));
		return ToJson(lyrics); });

	// Only the files of the playlist's items, never a path from the request.
	endpoints.MapGet(ItemFileRoute, [core = FCore](const ApiRequest &request) -> std::optional<HttpContent>
			   {
		if (!requestScope::Permissions().DownloadTracks)
			throw ApiError(403, "downloadDisabled");
		const std::string fileUri = QueryString(request, "uri");
		if (fileUri.empty())
			throw ApiError(400, "invalidQuery");
		std::string file;
		ThrowUnlessOk(RunOnMainThread(core, [&]
									  { return player::FindTrackFile(core, request.PathMatches.at(0), fileUri, file); }));
		const std::filesystem::path path = PathFromUtf8(file);
		std::error_code ec;
		if (!std::filesystem::is_regular_file(path, ec))
			throw ApiError(404, "fileNotFound");
		HttpContent content;
		content.ContentType = player::AudioContentType(path);
		content.FilePath = file;
		content.ETag = FileEntityTag(file).value_or(std::string());
		content.Headers["Content-Disposition"] = webapi::AttachmentContentDisposition(PathToUtf8(path.filename()));
		return content; });

	endpoints.MapApi(HttpMethod::Post, "/api/v1/playlists/locate", [core = FCore, &features = FFeatures, &events = FEvents](const ApiRequest &request) -> nlohmann::json
			   {
		const nlohmann::json &body = request.Body;
		if (!body.is_object() || !body.contains("items") || !body["items"].is_array())
			throw ApiError(400, "invalidBody");
		std::vector<player::LocateRequest> requests;
		for (const nlohmann::json &entry : body["items"])
		{
			if (!entry.is_object())
				throw ApiError(400, "invalidBody");
			const auto fileUri = OptionalField<std::string>(entry, "fileUri", &nlohmann::json::is_string);
			const auto playlistId = OptionalField<std::string>(entry, "playlistId", &nlohmann::json::is_string);
			if (!fileUri || !playlistId)
				throw ApiError(400, "invalidBody");
			requests.push_back({*fileUri, *playlistId});
		}

		const StateUpdateEvents::PlaylistRevisions revisions = events.CurrentPlaylistRevisions();
		const std::vector<player::LocatedItem> located = RunOnMainThread(core, [&]
																		  { return player::LocatePlaylistItems(core, features, requests); });
		nlohmann::json found = nlohmann::json::array();
		for (const player::LocatedItem &entry : located)
			found.push_back(ItemJson(entry.Item, entry.PlaylistId, RevisionOf(revisions, entry.PlaylistId)));
		return {{"found", std::move(found)}}; });

	endpoints.MapApi(HttpMethod::Get, R"(/api/v1/playlists/([^/]+)/groups)", [core = FCore, &events = FEvents](const ApiRequest &request) -> nlohmann::json
			   {
		const std::string playlistId = request.PathMatches.at(0);
		const std::uint64_t revision = events.PlaylistRevision(playlistId);
		const std::string search = SearchText(request);
		const std::optional<std::vector<player::PlaylistGroup>> groups = RunOnMainThread(core, [&]
																				   { return player::GetPlaylistGroups(core, playlistId, search); });
		if (!groups)
			throw ApiError(404, "playlistNotFound");

		nlohmann::json result = nlohmann::json::array();
		for (const player::PlaylistGroup &group : *groups)
			result.push_back(ToJson(group));
		return {{"revision", revision}, {"groups", std::move(result)}}; });

	endpoints.MapApi(HttpMethod::Patch, R"(/api/v1/playlists/([^/]+)/groups)", [core = FCore, &events = FEvents](const ApiRequest &request) -> nlohmann::json
			   { return ApplyGroupPatch(core, events, request, request.PathMatches.at(0), std::nullopt); });

	endpoints.MapApi(HttpMethod::Patch, R"(/api/v1/playlists/([^/]+)/groups/(\d+))", [core = FCore, &events = FEvents](const ApiRequest &request) -> nlohmann::json
			   { return ApplyGroupPatch(core, events, request, request.PathMatches.at(0), PathNumber(request, 1, "groupNotFound")); });

	endpoints.MapApi(HttpMethod::Post, R"(/api/v1/playlists/([^/]+)/sort)", [core = FCore, &events = FEvents](const ApiRequest &request) -> nlohmann::json
			   {
		const std::string playlistId = request.PathMatches.at(0);
		const player::SortOptions options = SortBody(request.Body);
		CheckRevision(request.Body, events, playlistId);
		ThrowUnlessOk(RunOnMainThread(core, [&]
									  { return player::SortPlaylist(core, playlistId, options); }));
		return nlohmann::json::object(); });

	endpoints.MapApi(HttpMethod::Post, R"(/api/v1/playlists/([^/]+)/items/removeNonExistent)", [core = FCore](const ApiRequest &request) -> nlohmann::json
			   {
		const std::string playlistId = request.PathMatches.at(0);
		std::int32_t removed = 0;
		ThrowUnlessOk(RunOnMainThread(core, [&]
									  { return player::RemoveNonExistent(core, playlistId, removed); }));
		return {{"removed", removed}}; });

	endpoints.MapApi(HttpMethod::Post, R"(/api/v1/playlists/([^/]+)/items/move)", [core = FCore, &events = FEvents](const ApiRequest &request) -> nlohmann::json
			   {
		const std::string playlistId = request.PathMatches.at(0);
		const auto move = MoveBody(request.Body, "indexes");
		CheckRevision(request.Body, events, playlistId);
		ThrowUnlessOk(RunOnMainThread(core, [&]
									  { return player::MovePlaylistItems(core, playlistId, move.first, move.second); }));
		return nlohmann::json::object(); });
}
