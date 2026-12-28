#pragma once

#include <functional>
#include <vector>

#include "apiCore.h"
#include "apiGUI.h"
#include "settings.h"

namespace optionsUi
{
	class ChangeEvents;
}

namespace player
{
	struct PlayerFeatures;
}

// The tab of the options page for the old Android app: the switch that lets it in, and the login it is asked for.
// On the player's thread.
class OldAppTab
{
public:
	// `onChanged` is called when a control of the tab is changed by hand.
	OldAppTab(IAIMPCore *core, std::function<void()> onChanged);
	~OldAppTab();
	OldAppTab(const OldAppTab &) = delete;
	OldAppTab &operator=(const OldAppTab &) = delete;

	void Build(IAIMPServiceUI *svc, IAIMPUIForm *form, IAIMPUIWinControl *page, const player::PlayerFeatures &features);
	// Lets the controls go, before their form is destroyed.
	void Destroy();

	// Shows the settings; a password is never shown.
	void Load(const Settings::OldAppSettings &settings);
	// What the controls say, over the settings shown last.
	Settings::OldAppSettings Read() const;
	// The settings were saved so: the boxes stay as the user left them, and what was typed as a password is gone.
	void Saved(const Settings::OldAppSettings &settings);
	// Enables what the boxes allow and shows the notes; `approval` is the access mode chosen on the page.
	void Update(bool approval);

private:
	bool HasPassword() const;

	IAIMPCore *FCore;
	optionsUi::ChangeEvents *FEvents;

	IAIMPUICheckBox *FEnabledCheck = nullptr;
	IAIMPUIControl *FHint = nullptr;
	IAIMPUIGroupBox *FAuthGroup = nullptr;
	IAIMPUIEdit *FUserEdit = nullptr;
	IAIMPUIEdit *FPassEdit = nullptr;
	// Held by FAuthChildren; one of the two shows under the password.
	IAIMPUIControl *FPassHint = nullptr;
	IAIMPUIControl *FPassNeeded = nullptr;
	std::vector<IAIMPUIControl *> FAuthChildren;
	// Under the group: what the password does not guard in the chosen access mode, where that may surprise.
	IAIMPUIControl *FAuthNote = nullptr;

	Settings::OldAppSettings FSettings;
};
