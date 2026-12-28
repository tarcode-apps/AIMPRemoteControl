#pragma once

#include <functional>
#include <set>
#include <string>

#include "apiCore.h"
#include "apiGUI.h"

class AccessControl;
struct AccessRequest;

// Tells at the player's computer that a device asks to be let in: an icon of the plugin's own in the system tray
// for as long as a request waits, and a notification for every new one. A click on either opens the list of the
// requests. The player shows a notification only by an icon that is there, which is why the icon is; where the
// player cannot make one, nothing is told. All on the player's thread.
class AccessNotifier
{
public:
	// `open` shows the list of the requests.
	AccessNotifier(IAIMPCore *core, AccessControl &access, std::function<void()> open);
	~AccessNotifier();
	AccessNotifier(const AccessNotifier &) = delete;
	AccessNotifier &operator=(const AccessNotifier &) = delete;

	// Looks at the requests and at the setting that turns the telling off.
	void Update();
	// Takes the icon away for good.
	void Stop();

private:
	class ClickEvents;

	bool HasIcon();
	void Notify(const AccessRequest &request);

	IAIMPCore *FCore;
	AccessControl &FAccess;
	ClickEvents *FClicks;
	IAIMPUITrayIcon *FIcon = nullptr;
	// The player gave no icon; not asked again.
	bool FNoIcon = false;
	bool FStopped = false;
	// The requests seen at the last look.
	std::set<std::string> FSeen;
};
