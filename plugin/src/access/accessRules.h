#pragma once

#include "permissions.h"

// Whom the API answers: anyone in the network, or only the devices that were let in, each by name.
enum class AccessMode
{
	Open,
	Approval
};

// As the API names them.
const char *ToText(AccessMode mode);

// What the settings say of access.
struct AccessRules
{
	AccessMode Mode = AccessMode::Open;
	// What a request without a session may do.
	Permissions Defaults;
	// One setting for the player's own notification and for the devices that manage connections.
	bool NotifyRequests = true;
};
