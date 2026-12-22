#pragma once

#include <optional>
#include <string>

#include "access/permissions.h"
#include "apiCore.h"
#include "apiGUI.h"

namespace player
{
	struct PlayerFeatures;
}

// What the window of a device shows.
struct DeviceDialogSubject
{
	// A request to allow, or a device let in before, whose permissions change.
	bool Request = false;
	std::string Name;
	// What the device is and where it is, a line under its name.
	std::string Details;
	Permissions Granted;
};

struct DeviceDialogAnswer
{
	std::string Name;
	Permissions Granted;
};

// The window of one device over the options page, in the player's look: its name, which the owner may change, what
// it is and where it is, and what it may do, each permission on a line of its own. Modal, on the player's thread,
// in the middle of `owner`. None when it was closed without its action.
std::optional<DeviceDialogAnswer> ShowDeviceDialog(IAIMPCore *core, const player::PlayerFeatures &features, IAIMPUIForm *owner,
												   const DeviceDialogSubject &subject);
