#include "optionsConnectionsTab.h"

#include <algorithm>
#include <ctime>
#include <format>
#include <optional>
#include <stdexcept>

#include "access/accessControl.h"
#include "aimpHelper.h"
#include "optionsControls.h"
#include "optionsDeviceDialog.h"
#include "optionsDialog.h"

using namespace optionsUi;

class ConnectionsTab::ListEvents : public IUnknownImpl<IAIMPUITreeListEvents>
{
public:
	ListEvents(std::function<void()> onFocus, std::function<void()> onDoubleClick)
		: FOnFocus(std::move(onFocus)), FOnDoubleClick(std::move(onDoubleClick)) {}

	BOOL isOurRIID(REFIID riid) override { return EqualGUID(riid, IID_IAIMPUITreeListEvents); }
	void WINAPI OnColumnClick(IAIMPUITreeList *, INT32) override {}
	void WINAPI OnFocusedColumnChanged(IAIMPUITreeList *) override {}
	void WINAPI OnFocusedNodeChanged(IAIMPUITreeList *) override { FOnFocus(); }
	void WINAPI OnNodeChecked(IAIMPUITreeList *, IAIMPUITreeListNode *) override {}
	void WINAPI OnNodeDblClicked(IAIMPUITreeList *, IAIMPUITreeListNode *) override { FOnDoubleClick(); }
	void WINAPI OnSelectionChanged(IAIMPUITreeList *) override { FOnFocus(); }
	void WINAPI OnSorted(IAIMPUITreeList *) override {}
	void WINAPI OnStructChanged(IAIMPUITreeList *) override {}

private:
	std::function<void()> FOnFocus;
	std::function<void()> FOnDoubleClick;
};

namespace
{
	// Rows of a fixed height, so that the last row the list shows is cut: there is more to scroll to. The devices
	// take a quarter more, which puts the checkbox under them halfway between the frames of the group and the page.
	constexpr int ListRowHeight = 20;
	constexpr double RequestRows = 3.5;
	constexpr double SessionRows = 6.75;
	// Three in a row: wide enough for the Russian "Revoke access" and "End all sessions".
	constexpr int NarrowButtonWidth = 120;
	constexpr int RevokeButtonWidth = 130;
	constexpr int WideButtonWidth = 180;

	// The time of the computer, to the minute; nothing for no time.
	std::string LocalTime(std::int64_t milliseconds)
	{
		if (milliseconds <= 0)
			return {};
		const std::time_t seconds = static_cast<std::time_t>(milliseconds / 1000);
		std::tm local = {};
#ifdef _WIN32
		localtime_s(&local, &seconds);
#else
		localtime_r(&seconds, &local);
#endif
		char text[32];
		return std::strftime(text, sizeof(text), "%Y-%m-%d %H:%M", &local) ? text : std::string();
	}

	// The row in focus, -1 for none. The lists are not sorted, so a row's place is its number.
	int FocusedRow(IAIMPUITreeList *list)
	{
		IAIMPUITreeListNode *node = nullptr;
		if (Failed(list->GetFocused(IID_IAIMPUITreeListNode, reinterpret_cast<void **>(&node))) || !node)
			return -1;
		INT32 index = -1;
		if (Failed(node->GetValueAsInt32(AIMPUI_TL_NODE_PROPID_INDEX, &index)))
			index = -1;
		node->Release();
		return index;
	}

	template <typename Row>
	std::string IdOfRow(const std::vector<Row> &rows, int row)
	{
		return row >= 0 && static_cast<std::size_t>(row) < rows.size() ? rows[static_cast<std::size_t>(row)].Id : std::string();
	}

	// The row to hold the focus in a list shown anew: the one that had it. When that row is gone, none: the
	// buttons act on the row in focus, and must not come to act on another under the hand. The first row only
	// in a list that was empty.
	template <typename Row>
	int RowToFocus(const std::vector<Row> &rows, const std::string &focused, bool wasEmpty)
	{
		const auto found = std::find_if(rows.begin(), rows.end(), [&](const Row &row)
										{ return row.Id == focused; });
		if (found != rows.end())
			return static_cast<int>(found - rows.begin());
		return wasEmpty && !rows.empty() ? 0 : -1;
	}

	void Enable(IAIMPUIControl *control, bool enabled)
	{
		if (control)
			control->SetValueAsInt32(AIMPUI_CONTROL_PROPID_ENABLED, enabled ? 1 : 0);
	}
}

ConnectionsTab::ConnectionsTab(IAIMPCore *core, const player::PlayerFeatures &features, AccessControl &access,
							   std::function<void()> onSettingChanged)
	: FCore(core), FFeatures(features), FAccess(access), FOnSettingChanged(std::move(onSettingChanged))
{
	const auto events = [](std::function<void()> handler)
	{
		auto *made = new ChangeEvents(std::move(handler));
		made->AddRef();
		return made;
	};
	FRequestListEvents = new ListEvents([this]
										{ if (!FSetting && FRequestList) ShowRequest(FocusedRow(FRequestList)); },
										[this]
										{ Allow(); });
	FRequestListEvents->AddRef();
	FSessionListEvents = new ListEvents([this]
										{ if (!FSetting && FSessionList) ShowSession(FocusedRow(FSessionList)); },
										[this]
										{ EditSession(); });
	FSessionListEvents->AddRef();
	FAllowEvents = events([this]
						  { Allow(); });
	FDeclineEvents = events([this]
							{ Decline(); });
	FPermissionsEvents = events([this]
								{ EditSession(); });
	FRevokeEvents = events([this]
						   { Revoke(); });
	FEndAllEvents = events([this]
						   { EndAll(); });
	FNotifyEvents = events([this]
						   { if (!FSetting && FOnSettingChanged) FOnSettingChanged(); });
}

ConnectionsTab::~ConnectionsTab()
{
	Destroy();
	FRequestListEvents->Release();
	FSessionListEvents->Release();
	FAllowEvents->Release();
	FDeclineEvents->Release();
	FPermissionsEvents->Release();
	FRevokeEvents->Release();
	FEndAllEvents->Release();
	FNotifyEvents->Release();
}

std::string ConnectionsTab::Text(const char *key, const char *fallback) const
{
	return FormText(FCore, key, fallback);
}

std::string ConnectionsTab::KindText(DeviceKind kind) const
{
	switch (kind)
	{
	case DeviceKind::Browser:
		return Text("KindBrowser", "Browser");
	case DeviceKind::App:
		return Text("KindApp", "App");
	}
	throw std::invalid_argument("unknown device kind");
}

IAIMPUITreeList *ConnectionsTab::CreateList(IAIMPServiceUI *svc, IAIMPUIWinControl *parent, IUnknown *events, const char *name,
											double rows, bool sessions)
{
	auto *list = CreateControl<IAIMPUITreeList>(FCore, svc, FForm, parent, events, name, IID_IAIMPUITreeList);
	if (!list)
		return nullptr;
	// The header, the rows and the frame.
	Align(list, ualTop, ListRowHeight + static_cast<int>(rows * ListRowHeight) + 2, {RowIndent, RowGap, 0, 0});
	list->SetValueAsInt32(AIMPUI_TL_PROPID_COLUMN_VISIBLE, 1);
	list->SetValueAsInt32(AIMPUI_TL_PROPID_COLUMN_HEIGHT, ListRowHeight);
	list->SetValueAsInt32(AIMPUI_TL_PROPID_NODE_HEIGHT, ListRowHeight);
	list->SetValueAsInt32(AIMPUI_TL_PROPID_CHECKBOXES, 0);
	list->SetValueAsInt32(AIMPUI_TL_PROPID_COLUMN_AUTOWIDTH, 1);
	// A cell too narrow for its text shows the whole of it as a hint.
	list->SetValueAsInt32(AIMPUI_TL_PROPID_CELL_HINTS, 1);
	// The rows are known by their places.
	list->SetValueAsInt32(AIMPUI_TL_PROPID_SORTING_MODE, 0);
	list->SetValueAsInt32(AIMPUI_TL_PROPID_ALLOW_MULTISELECT, 0);

	struct Column
	{
		const char *Key;
		const char *Fallback;
		int Width;
	};
	// Shares of the width, which the list divides among them. Wide enough for the captions in Russian under the
	// font of the Linux player, which is the wider one.
	// The address of a request has more room: a site the request came through stands beside it.
	const Column columns[] = {{"ColumnDevice", "Device", 140},
							  {"ColumnKind", "Kind", 95},
							  {"ColumnAddress", "Address", sessions ? 105 : 140},
							  sessions ? Column{"ColumnLastUse", "Last request", 140} : Column{"ColumnState", "State", 105}};
	for (const Column &spec : columns)
	{
		IAIMPUITreeListColumn *column = nullptr;
		if (Failed(list->AddColumn(IID_IAIMPUITreeListColumn, reinterpret_cast<void **>(&column))) || !column)
			continue;
		SetString(FCore, column, AIMPUI_TL_COLUMN_PROPID_CAPTION, Text(spec.Key, spec.Fallback));
		column->SetValueAsInt32(AIMPUI_TL_COLUMN_PROPID_WIDTH, spec.Width);
		column->Release();
	}
	return list;
}

IAIMPUIButton *ConnectionsTab::CreateButton(IAIMPServiceUI *svc, IAIMPUIWinControl *&tail, IUnknown *events, const char *name, int width,
											TAIMPUIControlAlignment side)
{
	auto *button = CreateControl<IAIMPUIButton>(FCore, svc, FForm, tail, events, name, IID_IAIMPUIButton);
	if (!button)
		return nullptr;
	Align(button, side, width, side == ualRight ? RECT{LabelGap, 0, 0, 0} : RECT{0, 0, LabelGap, 0});
	tail = RowRest(FCore, svc, FForm, tail, FFeatures);
	return button;
}

void ConnectionsTab::Build(IAIMPServiceUI *svc, IAIMPUIForm *form, IAIMPUIWinControl *page)
{
	FForm = form;
	const auto buttonRow = [&](IAIMPUIWinControl *parent, const char *name) -> IAIMPUIPanel *
	{
		auto *row = CreateRow(FCore, svc, FForm, parent, name);
		if (row)
			Align(row, ualTop, RowHeight, {RowIndent, ButtonRowGap, 0, GroupBottomPad});
		return row;
	};

	if (auto *group = CreateGroup(FCore, svc, FForm, page, nullptr, "gbRequests", AIMPUI_CHECKMODE_NONE, 0))
	{
		FRequestList = CreateList(svc, group, FRequestListEvents, "tlRequests", RequestRows, false);
		if (auto *row = buttonRow(group, "pnRequestButtons"))
		{
			IAIMPUIWinControl *tail = row;
			FAllowButton = CreateButton(svc, tail, FAllowEvents, "btnAllow", ButtonWidth);
			FDeclineButton = CreateButton(svc, tail, FDeclineEvents, "btnDecline", ButtonWidth);
			row->Release();
		}
		group->Release();
	}

	if (auto *group = CreateGroup(FCore, svc, FForm, page, nullptr, "gbSessions", AIMPUI_CHECKMODE_NONE, GroupGap))
	{
		FSessionList = CreateList(svc, group, FSessionListEvents, "tlSessions", SessionRows, true);
		if (auto *row = buttonRow(group, "pnSessionButtons"))
		{
			IAIMPUIWinControl *tail = row;
			FPermissionsButton = CreateButton(svc, tail, FPermissionsEvents, "btnPermissions", NarrowButtonWidth);
			FRevokeButton = CreateButton(svc, tail, FRevokeEvents, "btnRevoke", RevokeButtonWidth);
			// Away from the two that act on one device.
			FEndAllButton = CreateButton(svc, tail, FEndAllEvents, "btnEndAll", WideButtonWidth, ualRight);
			row->Release();
		}
		group->Release();
	}

	FNotifyCheck = CreateControl<IAIMPUICheckBox>(FCore, svc, FForm, page, FNotifyEvents, "cbNotifyRequests", IID_IAIMPUICheckBox);
	if (FNotifyCheck)
		Align(FNotifyCheck, ualTop, RowHeight, {GroupInset + RowIndent, GroupGap, 0, 0});

	Refresh();
}

void ConnectionsTab::Destroy()
{
	Drop(FRequestList);
	Drop(FSessionList);
	Drop(FAllowButton);
	Drop(FDeclineButton);
	Drop(FPermissionsButton);
	Drop(FRevokeButton);
	Drop(FEndAllButton);
	Drop(FNotifyCheck);
	FRequests.clear();
	FSessions.clear();
	FRequestRows.clear();
	FSessionRows.clear();
	FRequestIds.clear();
	FSessionIds.clear();
	FRequestId.clear();
	FSessionId.clear();
	FForm = nullptr;
}

void ConnectionsTab::Fill(IAIMPUITreeList *list, const Rows &rows, int focus)
{
	list->Clear();
	IAIMPUITreeListNode *root = nullptr;
	if (Failed(list->GetRootNode(IID_IAIMPUITreeListNode, reinterpret_cast<void **>(&root))) || !root)
		return;
	for (std::size_t i = 0; i < rows.size(); ++i)
	{
		IAIMPUITreeListNode *node = nullptr;
		if (Failed(root->Add(&node)) || !node)
			continue;
		for (std::size_t column = 0; column < rows[i].size(); ++column)
			if (IAIMPString *text = StringToIAIMPString(FCore, rows[i][column]))
			{
				node->SetValue(static_cast<INT32>(column), text);
				text->Release();
			}
		if (static_cast<int>(i) == focus)
			list->SetFocused(node);
		node->Release();
	}
	root->Release();
	if (focus < 0)
	{
		list->SetFocused(nullptr);
		list->SelectNone();
	}
}

void ConnectionsTab::Refresh()
{
	if (!FRequestList || !FSessionList)
		return;

	// A list is filled anew only when it shows something else: filling it puts it back to its top.
	const auto show = [this](IAIMPUITreeList *list, Rows &shown, Rows rows, std::vector<std::string> &shownIds, const auto &devices,
							 const std::string &focused)
	{
		std::vector<std::string> ids;
		for (const auto &device : devices)
			ids.push_back(device.Id);
		const int focus = RowToFocus(devices, focused, shownIds.empty());
		if (rows != shown || ids != shownIds)
		{
			FSetting = true;
			Fill(list, rows, focus);
			FSetting = false;
			shown = std::move(rows);
			shownIds = std::move(ids);
		}
		return focus;
	};

	Rows rows;
	FRequests = FAccess.Requests();
	for (const AccessRequest &request : FRequests)
		rows.push_back({request.Name, KindText(request.Kind), AddressText(request),
						request.Allowed ? Text("StateAllowed", "Connecting") : Text("StateWaiting", "Waiting")});
	const int request = show(FRequestList, FRequestRows, std::move(rows), FRequestIds, FRequests, FRequestId);

	rows.clear();
	FSessions = FAccess.Sessions();
	for (const Session &session : FSessions)
		rows.push_back({session.Name, KindText(session.Kind), session.LastAddress, LocalTime(session.LastUsed)});
	const int session = show(FSessionList, FSessionRows, std::move(rows), FSessionIds, FSessions, FSessionId);

	ShowRequest(request);
	ShowSession(session);
}

// An allowed request waits for its device: there is nothing to answer.
void ConnectionsTab::ShowRequest(int row)
{
	FRequestId = IdOfRow(FRequests, row);
	const bool waiting = !FRequestId.empty() && !FRequests[static_cast<std::size_t>(row)].Allowed;
	Enable(FAllowButton, waiting);
	Enable(FDeclineButton, waiting);
}

void ConnectionsTab::ShowSession(int row)
{
	FSessionId = IdOfRow(FSessions, row);
	Enable(FPermissionsButton, !FSessionId.empty());
	Enable(FRevokeButton, !FSessionId.empty());
	Enable(FEndAllButton, !FSessions.empty() || !FRequests.empty());
}

std::string ConnectionsTab::AddressText(const AccessRequest &request) const
{
	if (request.Host.empty())
		return request.Address;
	return std::vformat(Text("AddressVia", "{0} through {1}"), std::make_format_args(request.Address, request.Host));
}

// The page gives anything: it is the player's own. A request that came through another site is asked about once more
// after the window, with the name of the site in full: the row may have no room for it, and the name is what tells
// the owner's own proxy from a site that asks for itself.
void ConnectionsTab::Allow()
{
	if (FInDialog || !FForm)
		return;
	const auto found = std::find_if(FRequests.begin(), FRequests.end(), [&](const AccessRequest &r)
									{ return r.Id == FRequestId; });
	if (found == FRequests.end() || found->Allowed)
		return;
	// As it is now: the lists may be shown anew while the window is open.
	const AccessRequest request = *found;
	DeviceDialogSubject subject;
	subject.Request = true;
	subject.Name = request.Name;
	subject.Details = KindText(request.Kind) + " · " + request.Address;
	subject.Granted = FAccess.Rules().Defaults;
	FInDialog = true;
	const std::optional<DeviceDialogAnswer> answer = ShowDeviceDialog(FCore, FFeatures, FForm, subject);
	const bool sure = answer && (request.Host.empty() ||
								 Ask(FCore, FForm, Text("DeviceAllowCaption", "Allow the connection"),
									 std::vformat(Text("DeviceViaQuestion", "Allow the connection that came through the site {0}?\n"
																			"The request came not by the address of the player: allow it only if this is your own address."),
												  std::make_format_args(request.Host))));
	FInDialog = false;
	// The request may have gone while the windows were open: withdrawn, or too old.
	if (sure && FAccess.Allow(request.Id, answer->Granted, Permissions::All(), answer->Name) == AccessControl::Result::NotFound)
		Tell(Localize(FCore, "AIMPRemoteControlErrors\\accessRequestNotFound", "The request for access is no longer there."));
	Refresh();
}

void ConnectionsTab::Decline()
{
	if (!FRequestId.empty())
		FAccess.Decline(FRequestId);
	Refresh();
}

void ConnectionsTab::EditSession()
{
	if (FInDialog || !FForm)
		return;
	const std::optional<Session> session = FSessionId.empty() ? std::nullopt : FAccess.FindSession(FSessionId);
	if (!session)
		return;
	DeviceDialogSubject subject;
	subject.Name = session->Name;
	subject.Details = KindText(session->Kind) + " · " + session->LastAddress;
	if (const std::string time = LocalTime(session->LastUsed); !time.empty())
		subject.Details += " · " + time;
	subject.Granted = session->Granted;
	FInDialog = true;
	const std::optional<DeviceDialogAnswer> answer = ShowDeviceDialog(FCore, FFeatures, FForm, subject);
	FInDialog = false;
	if (answer)
	{
		// A name of nothing keeps the one there was.
		FAccess.Rename(session->Id, answer->Name);
		// The session may have gone while the window was open: revoked by a device, or left by its own.
		if (FAccess.SetPermissions(session->Id, answer->Granted, Permissions::All()) == AccessControl::Result::NotFound)
			Tell(Localize(FCore, "AIMPRemoteControlErrors\\sessionNotFound", "This connection is no longer there."));
	}
	Refresh();
}

void ConnectionsTab::Revoke()
{
	const std::optional<Session> session = FSessionId.empty() ? std::nullopt : FAccess.FindSession(FSessionId);
	if (!session)
		return;
	if (FInDialog || !FForm)
		return;
	const std::string name = session->Name;
	FInDialog = true;
	// What it loses: the player in the approval mode, what it was given beyond everyone in the open one.
	const std::string question =
		FAccess.Rules().Mode == AccessMode::Open
			? Text("RevokeConfirmOpen", "Revoke the access of the device \"{0}\"?\nIt will keep only the permissions the player gives everyone.")
			: Text("RevokeConfirm", "Revoke the access of the device \"{0}\"?\nTo connect again, it will have to ask for access anew.");
	const bool sure = Ask(FCore, FForm, Text("btnRevoke", "Revoke access"), std::vformat(question, std::make_format_args(name)));
	FInDialog = false;
	if (sure)
		FAccess.Revoke(session->Id);
	Refresh();
}

void ConnectionsTab::EndAll()
{
	if (FInDialog || !FForm)
		return;
	FInDialog = true;
	const std::string question =
		FAccess.Rules().Mode == AccessMode::Open
			? Text("EndAllConfirmOpen", "End all sessions?\nEvery device will keep only the permissions the player gives everyone.")
			: Text("EndAllConfirm", "End all sessions?\nEvery device will have to be allowed again.");
	const bool sure = Ask(FCore, FForm, Text("btnEndAll", "End all sessions"), question);
	FInDialog = false;
	if (sure)
		FAccess.EndAll();
	Refresh();
}

void ConnectionsTab::Tell(const std::string &text)
{
	if (FForm)
		optionsUi::Tell(FCore, FForm, Text("Caption", "Remote Control"), text);
}

bool ConnectionsTab::NotifyRequests() const
{
	return IsChecked(FNotifyCheck, AIMPUI_CHECKBOX_PROPID_STATE);
}

void ConnectionsTab::SetNotifyRequests(bool on)
{
	FSetting = true;
	SetChecked(FNotifyCheck, AIMPUI_CHECKBOX_PROPID_STATE, on);
	FSetting = false;
}
