#pragma once

#include <functional>
#include <string>
#include <vector>

#include "access/accessRequests.h"
#include "access/sessions.h"
#include "apiCore.h"
#include "apiGUI.h"

class AccessControl;

namespace optionsUi
{
	class ChangeEvents;
}

namespace player
{
	struct PlayerFeatures;
}

// The tab of the options page with the devices: those asking to be let in and those that were, in two lists. What a
// device may do is set in a window of its own (optionsDeviceDialog.h), opened by a button or a double click on its
// row. What is done here is done at once, not when the options are applied: only the setting at the bottom is one of
// the options. On the player's thread.
class ConnectionsTab
{
public:
	// `onSettingChanged` is called when the setting of the tab is changed by hand.
	ConnectionsTab(IAIMPCore *core, const player::PlayerFeatures &features, AccessControl &access,
				   std::function<void()> onSettingChanged);
	~ConnectionsTab();
	ConnectionsTab(const ConnectionsTab &) = delete;
	ConnectionsTab &operator=(const ConnectionsTab &) = delete;

	void Build(IAIMPServiceUI *svc, IAIMPUIForm *form, IAIMPUIWinControl *page);
	// Lets the controls go, before their form is destroyed.
	void Destroy();

	// Shows the lists as they are now; the rows in focus stay so.
	void Refresh();

	bool NotifyRequests() const;
	void SetNotifyRequests(bool on);

private:
	class ListEvents;

	IAIMPUITreeList *CreateList(IAIMPServiceUI *svc, IAIMPUIWinControl *parent, IUnknown *events, const char *name, double rows,
								bool sessions);
	IAIMPUIButton *CreateButton(IAIMPServiceUI *svc, IAIMPUIWinControl *&tail, IUnknown *events, const char *name, int width,
								TAIMPUIControlAlignment side = ualLeft);
	// The texts of a list, a row of cells each.
	using Rows = std::vector<std::vector<std::string>>;
	void Fill(IAIMPUITreeList *list, const Rows &rows, int focus);
	std::string Text(const char *key, const char *fallback) const;
	std::string KindText(DeviceKind kind) const;

	void ShowRequest(int row);
	void ShowSession(int row);
	void Allow();
	void Decline();
	void EditSession();
	void Revoke();
	void EndAll();
	// A message with OK alone.
	void Tell(const std::string &text);
	std::string AddressText(const AccessRequest &request) const;

	IAIMPCore *FCore;
	const player::PlayerFeatures &FFeatures;
	AccessControl &FAccess;
	std::function<void()> FOnSettingChanged;

	ListEvents *FRequestListEvents;
	ListEvents *FSessionListEvents;
	optionsUi::ChangeEvents *FAllowEvents;
	optionsUi::ChangeEvents *FDeclineEvents;
	optionsUi::ChangeEvents *FPermissionsEvents;
	optionsUi::ChangeEvents *FRevokeEvents;
	optionsUi::ChangeEvents *FEndAllEvents;
	optionsUi::ChangeEvents *FNotifyEvents;

	IAIMPUIForm *FForm = nullptr;
	IAIMPUITreeList *FRequestList = nullptr;
	IAIMPUITreeList *FSessionList = nullptr;
	IAIMPUIButton *FAllowButton = nullptr;
	IAIMPUIButton *FDeclineButton = nullptr;
	IAIMPUIButton *FPermissionsButton = nullptr;
	IAIMPUIButton *FRevokeButton = nullptr;
	IAIMPUIButton *FEndAllButton = nullptr;
	IAIMPUICheckBox *FNotifyCheck = nullptr;

	// The rows of the lists, and the ids of the ones in focus: empty for none.
	std::vector<AccessRequest> FRequests;
	std::vector<Session> FSessions;
	// What the lists show now: their texts, and whose rows they are.
	Rows FRequestRows;
	Rows FSessionRows;
	std::vector<std::string> FRequestIds;
	std::vector<std::string> FSessionIds;
	std::string FRequestId;
	std::string FSessionId;
	// The controls are being set by the tab itself, not by hand.
	bool FSetting = false;
	// A window of a device is open: a double click under it opens no other.
	bool FInDialog = false;
};
