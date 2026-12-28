#pragma once

#include <optional>

#include <nlohmann/json.hpp>

// What a device may do beyond controlling the player.
struct Permissions
{
	bool PhysicalDeletion = false;
	bool DownloadTracks = false;
	bool UploadTracks = false;
	bool Scheduler = false;
	bool BrowseFiles = false;
	// Letting other devices in and ending their sessions. Given to a device by name, never by default.
	bool ManageConnections = false;

	bool operator==(const Permissions &) const = default;

	// Every permission: what the player's own options page manages the connections with.
	static Permissions All();
};

struct PermissionField
{
	const char *Name;
	bool Permissions::*Value;
};

// The permissions by their names in the API and in the stored sessions.
inline constexpr PermissionField PermissionFields[] = {
	{"downloadTracks", &Permissions::DownloadTracks},
	{"uploadTracks", &Permissions::UploadTracks},
	{"browseFiles", &Permissions::BrowseFiles},
	{"physicalDeletion", &Permissions::PhysicalDeletion},
	{"scheduler", &Permissions::Scheduler},
	{"manageConnections", &Permissions::ManageConnections},
};

nlohmann::json ToJson(const Permissions &permissions);

// None unless the object names every permission, each as a boolean, and nothing else.
std::optional<Permissions> PermissionsFromJson(const nlohmann::json &json);

// Whether `wanted` has a permission that `before` lacked and `held` lacks: one that its holder may not give.
bool GivesBeyond(const Permissions &wanted, const Permissions &before, const Permissions &held);
