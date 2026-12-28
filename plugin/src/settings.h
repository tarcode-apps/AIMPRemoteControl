#pragma once

#include <cstdint>
#include <mutex>
#include <string>
#include <vector>

#include "access/accessRules.h"
#include "pluginInfo.h"

class IAIMPCore;

struct Settings
{
	// The login the old app is asked for, by HTTP Digest.
	struct AuthSettings
	{
		static constexpr const char *Realm = PLUGIN_AUTH_REALM;

		bool Enabled = false;
		std::string Username;
		std::string Ha1;
		// Signs the Digest nonces. Random rather than derived from the password,
		// so a challenge tells nothing about it, and kept in the profile, so a
		// nonce stays valid across restarts as the app needs.
		std::string NonceKey;

		bool IsActive() const { return Enabled && !Username.empty() && !Ha1.empty(); }

		static std::string ComputeHa1(const std::string &username, const std::string &password);
		static std::string NewNonceKey();
	};

	// The old Android app: whether the player answers its protocol and its search of the network at all, and
	// with what login.
	struct OldAppSettings
	{
		bool Enabled = false;
		AuthSettings Auth;
	};

	struct AccessSettings
	{
		AccessMode Mode = AccessMode::Approval;
		bool NotifyRequests = true;
	};

	// The permissions here are the default ones: of a request without a session, and of the old app.
	struct FeatureSettings
	{
		bool PhysicalDeletion = false;
		// On unless turned off: the original plugin always let the app download.
		bool DownloadTracks = true;
		bool UploadTracks = false;
		bool Scheduler = false;
		bool BrowseFiles = false;
		std::string UploadFolder;

		Permissions DefaultPermissions() const;

		static std::string DefaultUploadFolder();
		std::string EffectiveUploadFolder() const;
		static std::string UploadFolderForStorage(const std::string &folder);
	};

	struct NetworkSettings
	{
		std::vector<std::string> ExcludedInterfaces;
	};

	struct UpdateSettings
	{
		// Once a day; a check asked for on the options page runs either way.
		bool Check = true;
	};

	// Empty for the computer's name, so that renaming the computer renames the player.
	std::string PlayerName;
	OldAppSettings OldApp;
	AccessSettings Access;
	FeatureSettings Features;
	NetworkSettings Network;
	UpdateSettings Updates;

	std::string EffectivePlayerName() const;
	AccessRules Rules() const;
	static std::string PlayerNameForStorage(const std::string &name);

	static Settings Load(IAIMPCore *core);
	void Save(IAIMPCore *core) const;
};

// What the update check found, kept across restarts. Not a setting: the options page neither shows nor saves it.
struct UpdateRecord
{
	// Seconds since 1970 of the last check that was answered, 0 for none.
	std::int64_t LastCheck = 0;
	// The newest published version above the plugin's, empty for none, and the day it came out, YYYY-MM-DD, empty
	// where unknown.
	std::string Available;
	std::string AvailableDay;

	static UpdateRecord Load(IAIMPCore *core);
	void Save(IAIMPCore *core) const;
};

// The sessions of the devices as AccessControl stores them, kept with the settings. Not a setting either: the server
// changes them.
std::string LoadStoredSessions(IAIMPCore *core);
void SaveStoredSessions(IAIMPCore *core, const std::string &sessions);

class SharedSettings
{
public:
	Settings Get() const
	{
		std::lock_guard lock(FMutex);
		return FSettings;
	}
	void Set(const Settings &settings)
	{
		std::lock_guard lock(FMutex);
		FSettings = settings;
	}

private:
	mutable std::mutex FMutex;
	Settings FSettings;
};
