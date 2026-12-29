#include "optionsFrame.h"

#include <algorithm>
#include <format>
#include <set>

#include "access/accessControl.h"
#include "aimpHelper.h"
#include "mainThreadRunner.h"
#include "networkInterfaces.h"
#include "optionsControls.h"
#include "player/playerFeatures.h"
#include "pluginInfo.h"
#include "server/listenerStatus.h"
#include "server/ownHostNames.h"
#include "server/remoteControlServer.h"
#include "updates/updateCheck.h"
#include "updates/updateReleases.h"

using namespace optionsUi;

namespace
{
	// The columns of the addresses; the names have the rest of the row.
	constexpr int NetworkColumnWidth = 170;
	constexpr int AddressColumnWidth = 140;
	// The rows of the addresses that show whole; with more, the next one shows in half, for the list to look
	// scrollable.
	constexpr std::size_t MaxAddressRows = 4;
	constexpr int AddressRowGap = 2;
	// Of the scroll box, and of the rows within it from there.
	constexpr int AddressBoxBorder = 2;
	constexpr int AddressBoxIndent = 4;
}

class OptionsFrame::WheelEvents : public IUnknownImpl<IAIMPUIMouseWheelEvents>
{
public:
	explicit WheelEvents(OptionsFrame &frame) : FFrame(frame) {}

	BOOL isOurRIID(REFIID riid) override { return EqualGUID(riid, IID_IAIMPUIMouseWheelEvents); }

	BOOL WINAPI OnMouseWheel(IUnknown *, INT32 WheelDelta, INT32, INT32, WORD) override
	{
		FFrame.ScrollAddressBox(WheelDelta < 0);
		return true;
	}

private:
	OptionsFrame &FFrame;
};

class OptionsFrame::ActionEvents : public IUnknownImpl<IAIMPActionEvent>
{
public:
	explicit ActionEvents(std::function<void()> handler) : FHandler(std::move(handler)) {}

	BOOL isOurRIID(REFIID riid) override { return EqualGUID(riid, IID_IAIMPActionEvent); }
	void WINAPI OnExecute(IUnknown *) override { FHandler(); }

private:
	std::function<void()> FHandler;
};

OptionsFrame::OptionsFrame(IAIMPCore *Core, const player::PlayerFeatures &features, const ListenerStatus &listenerStatus,
						   OwnHostNames &hostNames, UpdateCheck &updates, AccessControl &access, SettingsChangedHandler onSettingsChanged)
	: FCore(Core), FFeatures(features), FListenerStatus(listenerStatus), FHostNames(hostNames), FUpdates(updates),
	  FOnSettingsChanged(std::move(onSettingsChanged))
{
	FConnections = std::make_unique<ConnectionsTab>(Core, features, access, [this]
													{ OnControlChanged(); });
	FOldApp = std::make_unique<OldAppTab>(Core, [this]
										  { OnControlChanged(); });
	FEvents = new ChangeEvents([this]
							   { OnControlChanged(); });
	FEvents->AddRef();
	FBrowseEvents = new ChangeEvents([this]
									 { OnBrowseUploadFolder(); });
	FBrowseEvents->AddRef();
	FCheckNowEvents = new ChangeEvents([this]
									   { FUpdates.CheckNow(); });
	FCheckNowEvents->AddRef();
}

BOOL OptionsFrame::isOurRIID(REFIID riid)
{
	return EqualGUID(riid, IID_IAIMPOptionsDialogFrame);
}

HRESULT WINAPI OptionsFrame::GetName(IAIMPString **S)
{
	*S = StringToIAIMPString(FCore, FormText(FCore, "Caption", PLUGIN_NAME));
	return *S ? S_OK : E_FAIL;
}

HWND WINAPI OptionsFrame::CreateFrame(HWND ParentWnd)
{
	if (FForm)
		return FForm->GetHandle();

	IAIMPServiceUI *svc = nullptr;
	if (Failed(FCore->QueryInterface(IID_IAIMPServiceUI, reinterpret_cast<void **>(&svc))))
		return 0;

	IAIMPString *name = StringToIAIMPString(FCore, FormName);
	HRESULT r = svc->CreateForm(ParentWnd, AIMPUI_SERVICE_CREATEFORM_FLAGS_CHILD, name, nullptr, &FForm);
	if (name)
		name->Release();

	if (Succeeded(r) && FForm)
	{
		// Players up to v5.30 frame a child form unless told not to.
		FForm->SetValueAsInt32(AIMPUI_FORM_PROPID_BORDERSTYLE, AIMPUI_FLAGS_BORDERSTYLE_NONE);
		BuildControls(svc);
		LoadFromSettings();
	}
	svc->Release();

	return FForm ? FForm->GetHandle() : 0;
}

// A tab each for the settings of access, the devices, the updates and the old app: all of them do not fit the
// options window. The version and the plugin's links go with the updates, the links of the old app with its tab.
void OptionsFrame::BuildControls(IAIMPServiceUI *svc)
{
	auto *pages = CreateControl<IAIMPUIPageControl>(FCore, svc, FForm, FForm, nullptr, "pcPages", IID_IAIMPUIPageControl);
	if (!pages)
		return;
	Align(pages, ualClient);
	if (IAIMPUITabSheet *access = AddPage(pages, "tsAccess", "Access"))
	{
		BuildConnectionGroup(svc, access);
		BuildAccessGroup(svc, access);
		BuildFeaturesGroup(svc, access);
		FClipboardEdit = CreateControl<IAIMPUIEdit>(FCore, svc, FForm, access, nullptr, "edClipboard", IID_IAIMPUIEdit);
		if (FClipboardEdit)
			FClipboardEdit->SetValueAsInt32(AIMPUI_CONTROL_PROPID_VISIBLE, 0);
		access->Release();
	}
	FConnectionsSheet = AddPage(pages, "tsConnections", "Devices");
	if (FConnectionsSheet)
		FConnections->Build(svc, FForm, FConnectionsSheet);
	if (IAIMPUITabSheet *updates = AddPage(pages, "tsUpdates", "Updates"))
	{
		BuildUpdatesGroup(svc, updates);
		CreateLinkRow(FCore, svc, FForm, updates, FFeatures, "pnAbout",
					  {{"lbLinkForum", "", PLUGIN_URL_FORUM},
					   {"lbLinkGitHub", "GitHub", PLUGIN_URL_GITHUB},
					   {"lbVersion", std::string(PLUGIN_NAME) + " " + PLUGIN_VERSION_STRING, nullptr}});
		updates->Release();
	}
	if (IAIMPUITabSheet *oldApp = AddPage(pages, "tsOldApp", "Old app"))
	{
		FOldApp->Build(svc, FForm, oldApp, FFeatures);
		oldApp->Release();
	}
	FPages = pages;
	if (FOpenConnections)
		ActivateConnectionsTab();
}

void OptionsFrame::ActivateConnectionsTab()
{
	if (FPages && FConnectionsSheet)
		FPages->SetValueAsObject(AIMPUI_PAGECONTROL_PROPID_ACTIVE, FConnectionsSheet);
}

void OptionsFrame::ShowConnections()
{
	if (FForm)
		FConnections->Refresh();
}

void OptionsFrame::OpenConnections()
{
	// The tab is chosen both as the page is made and after it is shown: a page that was there is not made anew,
	// and one made now is shown on its first tab.
	FOpenConnections = true;
	if (auto *dialog = AcquireService<IAIMPServiceOptionsDialog>(FCore, IID_IAIMPServiceOptionsDialog))
	{
		// Makes the page when the options were closed, and comes back at once.
		dialog->FrameShow(this, 1);
		dialog->Release();
	}
	FOpenConnections = false;
	ActivateConnectionsTab();
	ShowConnections();
}

IAIMPUITabSheet *OptionsFrame::AddPage(IAIMPUIPageControl *pages, const char *name, const char *caption)
{
	IAIMPString *nameStr = StringToIAIMPString(FCore, name);
	IAIMPUITabSheet *page = nullptr;
	if (nameStr)
	{
		pages->Add(nameStr, &page);
		nameStr->Release();
	}
	if (page)
		SetString(FCore, page, AIMPUI_TABSHEET_PROPID_CAPTION, FormText(FCore, name, caption));
	return page;
}

void OptionsFrame::BuildConnectionGroup(IAIMPServiceUI *svc, IAIMPUIWinControl *page)
{
	auto *group = CreateGroup(FCore, svc, FForm, page, nullptr, "gbConnection", AIMPUI_CHECKMODE_NONE, 0);
	if (!group)
		return;

	FPlayerNameEdit = CreateLabeledEdit(FCore, svc, FForm, group, FEvents, "PlayerName", FConnectionChildren);
	if (FPlayerNameEdit)
		SetString(FCore, FPlayerNameEdit, AIMPUI_EDIT_PROPID_TEXTHINT, HostName());

	// A table of the addresses, a row each, the box of an interface on its first: one with a list control would
	// have no links. The first rows show and the rest scroll, so that the page has the same height whatever the
	// computer.
	if (auto *header = CreateRow(FCore, svc, FForm, group, "pnAddressHeader"))
	{
		Align(header, ualTop, CheckRowHeight, {RowIndent, RowGap, 0, 0});
		IAIMPUIWinControl *tail = header;
		const auto column = [&](const char *name, int width, const std::string &hint)
		{
			auto *label = CreateControl<IAIMPUILabel>(FCore, svc, FForm, tail, nullptr, name, IID_IAIMPUILabel);
			if (!label)
				return;
			label->SetValueAsInt32(AIMPUI_LABEL_PROPID_AUTOSIZE, 0);
			label->SetValueAsInt32(AIMPUI_LABEL_PROPID_TEXTALIGNVERT, AIMPUI_ALIGN_CENTER);
			if (!hint.empty())
				SetString(FCore, label, AIMPUI_CONTROL_PROPID_HINT, hint);
			if (width)
			{
				Align(label, ualLeft, width);
				tail = RowRest(FCore, svc, FForm, tail, FFeatures);
			}
			else
				Align(label, ualClient);
			label->Release();
		};
		column("lbColumnNetwork", NetworkColumnWidth, {});
		column("lbColumnAddress", AddressColumnWidth,
			   FormText(FCore, "lbConnectionHint", "Open one of these addresses in a browser or enter it in the app"));
		column("lbColumnName", 0,
			   FormText(FCore, "NameColumnHint",
						"The name the network knows this address by, such as one set on the router.\nThe player opens by it too."));
		header->Release();
	}

	// A row per address, loopback first, grouped by interface.
	std::vector<NetworkAddress> addresses = ListIPv4Addresses();
	std::stable_partition(addresses.begin(), addresses.end(), [](const NetworkAddress &a)
						  { return a.IsLoopback; });
	std::vector<std::pair<NetworkAddress, std::vector<std::string>>> interfaces;
	for (const NetworkAddress &a : addresses)
	{
		auto known = std::find_if(interfaces.begin(), interfaces.end(),
								  [&](const auto &i)
								  { return i.first.InterfaceId == a.InterfaceId; });
		if (known != interfaces.end())
			known->second.push_back(a.Address);
		else
			interfaces.push_back({a, {a.Address}});
	}

	const int inset = FFeatures.Ui.PanelInset;
	// Only rows that do not fit get a scroll box: players up to v5.11 paint it in the window's colour, over that of
	// the tab, and it has no transparency to set. The border makes a list of it. Before v5.40 what stands
	// beside a scroll box is laid out anew as it scrolls, and jumps: a panel of its own stops that from v5.11 on.
	IAIMPUIScrollBox *box = nullptr;
	if (addresses.size() > MaxAddressRows)
	{
		auto *holder = CreateRow(FCore, svc, FForm, group, "pnAddresses");
		if (!holder)
		{
			group->Release();
			return;
		}
		constexpr int boxHeight = static_cast<int>(MaxAddressRows) * (CheckRowHeight + AddressRowGap) + AddressRowGap + CheckRowHeight / 2;
		// The rows line up with the rest of the group, not the border.
		Align(holder, ualTop, boxHeight, {RowIndent - AddressBoxBorder - AddressBoxIndent, 0, 0, GroupBottomPad});
		WheelEvents *wheel = FFeatures.Ui.ScrollBoxWheel ? nullptr : new WheelEvents(*this);
		if (wheel)
			wheel->AddRef();
		box = CreateControl<IAIMPUIScrollBox>(FCore, svc, FForm, holder, wheel, "sbAddresses", IID_IAIMPUIScrollBox);
		Drop(wheel);
		holder->Release();
		if (!box)
		{
			group->Release();
			return;
		}
		// The inset of the panel stays on the right, where the edit of the name has it too.
		Align(box, ualClient, 0, {-inset, -inset, 0, -inset});
		FAddressBox = box;
		ShowAddressBoxBorder();
	}
	IAIMPUIWinControl *rows = box ? static_cast<IAIMPUIWinControl *>(box) : group;

	const std::string port = std::to_string(AIMPRemoteControlServer::DefaultPort);
	const std::string taken = FormText(FCore, "PortInUse", "port is in use");
	const std::string takenHint = Localize(FCore, "AIMPRemoteControlMessages\\PortInUse",
										   "Remote Control: cannot listen on {0} - the port is in use by another program");
	std::size_t rowCount = 0;
	for (const auto &[a, interfaceAddresses] : interfaces)
	{
		const std::string label = a.IsLoopback ? "localhost" : (a.InterfaceName.empty() ? a.InterfaceId : a.InterfaceName);
		bool first = true;
		for (const std::string &address : interfaceAddresses)
		{
			const std::string index = std::to_string(rowCount++);
			auto *row = CreateRow(FCore, svc, FForm, rows, ("pnAddress" + index).c_str());
			if (!row)
				continue;
			if (box)
				Align(row, ualTop, CheckRowHeight, {AddressBoxIndent, AddressRowGap, 0, 0});
			else
				Align(row, ualTop, CheckRowHeight, {RowIndent, AddressRowGap, 0, rowCount == addresses.size() ? GroupBottomPad : 0});

			// A cell of its own: a box sizes itself to its caption.
			if (auto *cell = CreateRow(FCore, svc, FForm, row, ("pnNetwork" + index).c_str()))
			{
				// The row is no higher than the box, which the insets of two panels would cut.
				Align(cell, ualLeft, NetworkColumnWidth, {0, -inset, 0, -inset});
				const std::string name = "cbInterface" + std::to_string(FInterfaceChecks.size());
				if (IAIMPUICheckBox *check = first ? CreateCheckBox(FCore, svc, FForm, cell, FEvents, name.c_str()) : nullptr)
				{
					Align(check, ualClient, 0, {-inset, -inset, -inset, -inset});
					SetString(FCore, check, AIMPUI_CHECKBOX_PROPID_CAPTION, label);
					SetString(FCore, check, AIMPUI_CONTROL_PROPID_HINT, label);
					FInterfaceChecks.push_back({a.InterfaceId, check});
				}
				cell->Release();
			}
			first = false;
			IAIMPUIWinControl *tail = RowRest(FCore, svc, FForm, row, FFeatures);

			const std::string endpoint = address + ":" + port;
			AddressLabels labels{address};
			labels.Link = CreateLink(svc, tail, "lbAddress" + index, AddressColumnWidth);
			if (labels.Link)
			{
				SetString(FCore, labels.Link, AIMPUI_LABEL_PROPID_TEXT, endpoint);
				SetString(FCore, labels.Link, AIMPUI_LABEL_PROPID_URL, "http://" + endpoint + "/");
				labels.Link->SetValueAsObject(AIMPUI_CONTROL_PROPID_POPUPMENU, CreateCopyMenu(svc, labels.Link));
			}
			labels.Taken = CreateControl<IAIMPUIValidationLabel>(FCore, svc, FForm, tail, nullptr, ("lbAddressTaken" + index).c_str(),
																 IID_IAIMPUIValidationLabel);
			if (labels.Taken)
			{
				labels.Taken->SetValueAsInt32(AIMPUI_LABEL_PROPID_AUTOSIZE, 1);
				labels.Taken->SetValueAsInt32(AIMPUI_LABEL_PROPID_TEXTALIGNVERT, AIMPUI_ALIGN_CENTER);
				labels.Taken->SetValueAsInt32(AIMPUI_VALIDATIONLABEL_PROPID_GLYPH, AIMPUI_VALIDATIONLABEL_GLYPH_ERROR);
				SetString(FCore, labels.Taken, AIMPUI_LABEL_PROPID_TEXT, endpoint + " - " + taken);
				SetString(FCore, labels.Taken, AIMPUI_CONTROL_PROPID_HINT, std::vformat(takenHint, std::make_format_args(endpoint)));
				Align(labels.Taken, ualLeft, 0, {0, -1, LabelGap, 1});
			}
			tail = RowRest(FCore, svc, FForm, tail, FFeatures);
			labels.Name = CreateLink(svc, tail, "lbAddressName" + index, 0);
			if (labels.Name)
				labels.NameMenu = CreateCopyMenu(svc, labels.Name);
			FAddressLabels.push_back(labels);
			row->Release();
		}
	}
	group->Release();
	ShowTakenAddresses();
	ShowHostNames();
}

// Player v5.00 works out the bar and the border of a scroll box before the page has its size, and not again: a border
// set once the page is there has it do so.
void OptionsFrame::ShowAddressBoxBorder()
{
	FAddressBox->SetValueAsInt32(AIMPUI_SCROLLBOX_PROPID_BORDERS, AIMPUI_FLAGS_BORDERS_NONE);
	AddRef();
	const std::shared_ptr<OptionsFrame> self(this, [](OptionsFrame *f)
											 { f->Release(); });
	PostToMainThread(FCore, [self]
					 {
		if (self->FAddressBox)
			self->FAddressBox->SetValueAsInt32(AIMPUI_SCROLLBOX_PROPID_BORDERS,
											   self->FFeatures.Ui.ScrollBoxBorderWhole ? 1 : AIMPUI_FLAGS_BORDERS_ALL); });
}

// By a row, for the players whose scroll box does not heed the wheel: brings in the nearest row that is out of sight.
void OptionsFrame::ScrollAddressBox(bool down)
{
	if (!FAddressBox)
		return;
	TAIMPUIControlPlacement place = {};
	FAddressBox->GetPlacement(&place);
	const int height = place.Bounds.bottom - place.Bounds.top;

	IAIMPUIControl *next = nullptr;
	int nextTop = 0;
	for (INT32 i = 0; i < FAddressBox->GetControlCount(); ++i)
	{
		IAIMPUIControl *row = nullptr;
		if (Failed(FAddressBox->GetControl(i, IID_IAIMPUIControl, reinterpret_cast<void **>(&row))))
			continue;
		row->GetPlacement(&place);
		const int top = place.Bounds.top;
		const bool hidden = down ? place.Bounds.bottom > height : top < 0;
		if (hidden && (!next || (down ? top < nextTop : top > nextTop)))
		{
			std::swap(next, row);
			nextTop = top;
		}
		Drop(row);
	}
	if (next)
		FAddressBox->MakeVisible(next);
	Drop(next);
}

// A label for a link, of a column's width or, with none, of the rest of the row.
IAIMPUIControl *OptionsFrame::CreateLink(IAIMPServiceUI *svc, IAIMPUIWinControl *parent, const std::string &name, int width)
{
	auto *link = CreateControl<IAIMPUILabel>(FCore, svc, FForm, parent, nullptr, name.c_str(), IID_IAIMPUILabel);
	if (!link)
		return nullptr;
	link->SetValueAsInt32(AIMPUI_LABEL_PROPID_AUTOSIZE, 0);
	link->SetValueAsInt32(AIMPUI_LABEL_PROPID_TEXTALIGNVERT, AIMPUI_ALIGN_CENTER);
	if (width)
		Align(link, ualLeft, width, {0, -1, 0, 1});
	else
		Align(link, ualClient, 0, {0, -1, 0, 1});
	return link;
}

// The menu of a link: the one item copies what the link shows when it is chosen.
IAIMPUIPopupMenu *OptionsFrame::CreateCopyMenu(IAIMPServiceUI *svc, IAIMPUIControl *link)
{
	IAIMPUIPopupMenu *menu = nullptr;
	if (Failed(svc->CreateObject(FForm, nullptr, IID_IAIMPUIPopupMenu, reinterpret_cast<void **>(&menu))) || !menu)
		return nullptr;
	IAIMPUIMenuItem *item = nullptr;
	IAIMPString *id = StringToIAIMPString(FCore, "miCopy");
	if (id && Succeeded(menu->Add(id, &item)) && item)
	{
		SetString(FCore, item, AIMP_MENUITEM_PROPID_CAPTION, FormText(FCore, "Copy", "Copy"));
		auto *copy = new ActionEvents([this, link]
									  { CopyToClipboard(GetPropertyAsString(link, AIMPUI_LABEL_PROPID_TEXT)); });
		copy->AddRef();
		item->SetValueAsObject(AIMP_MENUITEM_PROPID_EVENT, copy);
		copy->Release();
		item->Release();
	}
	if (id)
		id->Release();
	FMenus.push_back(menu);
	return menu;
}

// Through an edit the page keeps out of sight: the SDK has no clipboard of its own, and the edit's is the player's,
// on every system it runs on.
void OptionsFrame::CopyToClipboard(const std::string &text)
{
	if (!FClipboardEdit || text.empty())
		return;
	SetString(FCore, FClipboardEdit, AIMPUI_BASEEDIT_PROPID_TEXT, text);
	FClipboardEdit->SelectAll();
	FClipboardEdit->CopyToClipboard();
}

void OptionsFrame::ShowHostNames()
{
	if (!FForm)
		return;
	const std::string port = std::to_string(AIMPRemoteControlServer::DefaultPort);
	for (const AddressLabels &labels : FAddressLabels)
	{
		if (!labels.Name)
			continue;
		const std::vector<std::string> names = FHostNames.NamesOf(labels.Address);
		std::string all;
		for (const std::string &name : names)
			all += (all.empty() ? "" : ", ") + name;
		// With the port, as the address beside it: what is copied opens the player when pasted.
		const std::string shown = names.empty() ? std::string() : names.front() + ":" + port;
		SetString(FCore, labels.Name, AIMPUI_LABEL_PROPID_TEXT, shown);
		SetString(FCore, labels.Name, AIMPUI_LABEL_PROPID_URL, shown.empty() ? std::string() : "http://" + shown + "/");
		SetString(FCore, labels.Name, AIMPUI_CONTROL_PROPID_HINT, all);
		labels.Name->SetValueAsObject(AIMPUI_CONTROL_PROPID_POPUPMENU, shown.empty() ? nullptr : labels.NameMenu);
	}
}

void OptionsFrame::ShowTakenAddresses()
{
	if (!FForm)
		return;
	const std::set<std::string> takenAddresses = FListenerStatus.TakenAddresses();
	for (const AddressLabels &labels : FAddressLabels)
	{
		const bool taken = labels.Taken && takenAddresses.contains(labels.Address);
		labels.Link->SetValueAsInt32(AIMPUI_CONTROL_PROPID_VISIBLE, taken ? 0 : 1);
		if (labels.Taken)
			labels.Taken->SetValueAsInt32(AIMPUI_CONTROL_PROPID_VISIBLE, taken ? 1 : 0);
	}
}

// The mode is one of two, each with what it means beside it; the note under them is for the chosen one.
void OptionsFrame::BuildAccessGroup(IAIMPServiceUI *svc, IAIMPUIWinControl *page)
{
	auto *group = CreateGroup(FCore, svc, FForm, page, nullptr, "gbAccess", AIMPUI_CHECKMODE_NONE, GroupGap);
	if (!group)
		return;
	const auto radio = [&](const char *name)
	{
		auto *box = CreateControl<IAIMPUIRadioBox>(FCore, svc, FForm, group, FEvents, name, IID_IAIMPUIRadioBox);
		if (box)
			Align(box, ualTop, RowHeight, {RowIndent, RowGap, 0, 0});
		return box;
	};
	FApprovalRadio = radio("rbAccessApproval");
	FOpenRadio = radio("rbAccessOpen");
	FAccessNote = CreateNote(FCore, svc, FForm, group, "lbAccessNote", AccessNoteHeight, {RowIndent, RowGap, 0, GroupBottomPad});
	group->Release();
}

void OptionsFrame::BuildFeaturesGroup(IAIMPServiceUI *svc, IAIMPUIWinControl *page)
{
	auto *group = CreateGroup(FCore, svc, FForm, page, nullptr, "gbFeatures", AIMPUI_CHECKMODE_NONE, GroupGap);
	if (!group)
		return;

	FSchedulerCheck = CreateCheckBox(FCore, svc, FForm, group, FEvents, "cbScheduler");
	FDownloadTracksCheck = CreateCheckBox(FCore, svc, FForm, group, FEvents, "cbDownloadTracks");
	FPhysicalDeletionCheck = CreateCheckBox(FCore, svc, FForm, group, FEvents, "cbPhysicalDeletion");
	FBrowseFilesCheck = CreateCheckBox(FCore, svc, FForm, group, FEvents, "cbBrowseFiles");
	FUploadTracksCheck = CreateCheckBox(FCore, svc, FForm, group, FEvents, "cbUploadTracks");

	// Its label against the edit, away from the checkboxes' edge, reads as part of
	// the upload above it.
	FUploadFolderEdit = CreateLabeledEdit(FCore, svc, FForm, group, FEvents, "UploadFolder", FUploadChildren,
										  AIMPUI_ALIGN_FAR, GroupBottomPad);
	if (FUploadFolderEdit)
	{
		IAIMPUIEditButton *button = nullptr;
		if (Succeeded(FUploadFolderEdit->AddButton(FBrowseEvents, &button)) && button)
			button->Release();
	}

	group->Release();
}

void OptionsFrame::BuildUpdatesGroup(IAIMPServiceUI *svc, IAIMPUIWinControl *page)
{
	auto *group = CreateGroup(FCore, svc, FForm, page, nullptr, "gbUpdates", AIMPUI_CHECKMODE_NONE, 0);
	if (!group)
		return;

	FCheckUpdatesCheck = CreateCheckBox(FCore, svc, FForm, group, FEvents, "cbCheckUpdates");

	if (auto *row = CreateRow(FCore, svc, FForm, group, "pnCheckUpdates"))
	{
		Align(row, ualTop, RowHeight, {RowIndent, ButtonRowGap, 0, GroupBottomPad});

		FCheckNowButton = CreateControl<IAIMPUIButton>(FCore, svc, FForm, row, FCheckNowEvents, "btnCheckUpdates", IID_IAIMPUIButton);
		if (FCheckNowButton)
			Align(FCheckNowButton, ualLeft, ButtonWidth);
		IAIMPUIWinControl *rest = RowRest(FCore, svc, FForm, row, FFeatures);
		const auto addLabel = [&](const char *name) -> IAIMPUIControl *
		{
			auto *label = CreateControl<IAIMPUILabel>(FCore, svc, FForm, rest, nullptr, name, IID_IAIMPUILabel);
			if (!label)
				return nullptr;
			label->SetValueAsInt32(AIMPUI_LABEL_PROPID_AUTOSIZE, 1);
			label->SetValueAsInt32(AIMPUI_LABEL_PROPID_TEXTALIGNVERT, AIMPUI_ALIGN_CENTER);
			Align(label, ualLeft, 0, {LabelGap, 0, 0, 0});
			return label;
		};
		FUpdateStatus = addLabel("lbUpdateStatus");
		FUpdateLink = addLabel("lbUpdateLink");
		row->Release();
	}
	group->Release();
	ShowUpdateStatus();
}

void OptionsFrame::ShowUpdateStatus()
{
	if (!FForm)
		return;
	const UpdateCheck::Status status = FUpdates.Current();
	const auto text = [&](const char *key, const char *fallback)
	{ return FormText(FCore, key, fallback); };
	std::string shown;
	switch (status.Is)
	{
	case UpdateCheck::State::Unknown:
		break;
	case UpdateCheck::State::Checking:
		shown = text("UpdateChecking", "Checking...");
		break;
	case UpdateCheck::State::UpToDate:
		shown = text("UpdateUpToDate", "The latest version is installed");
		break;
	case UpdateCheck::State::Available:
		break;
	case UpdateCheck::State::Failed:
		shown = text("UpdateFailed", "Could not check for updates");
		break;
	}
	const bool available = status.Is == UpdateCheck::State::Available;
	if (FUpdateStatus)
	{
		SetString(FCore, FUpdateStatus, AIMPUI_LABEL_PROPID_TEXT, shown);
		FUpdateStatus->SetValueAsInt32(AIMPUI_CONTROL_PROPID_VISIBLE, available ? 0 : 1);
	}
	if (FUpdateLink)
	{
		if (const std::optional<ReleaseVersion> version = available ? ParseReleaseVersion(status.Version) : std::nullopt)
		{
			const std::string label = version->ToString();
			SetString(FCore, FUpdateLink, AIMPUI_LABEL_PROPID_TEXT,
					  std::vformat(text("UpdateAvailable", "Version {0} is available"), std::make_format_args(label)));
			SetString(FCore, FUpdateLink, AIMPUI_LABEL_PROPID_URL, ReleasePage(*version));
		}
		FUpdateLink->SetValueAsInt32(AIMPUI_CONTROL_PROPID_VISIBLE, available ? 1 : 0);
	}
	if (FCheckNowButton)
		FCheckNowButton->SetValueAsInt32(AIMPUI_CONTROL_PROPID_ENABLED, status.Is == UpdateCheck::State::Checking ? 0 : 1);
}

void OptionsFrame::ShowChosenState()
{
	const bool approval = IsChecked(FApprovalRadio, AIMPUI_CHECKBOX_PROPID_STATE);
	SetEnabled(FUploadChildren, IsChecked(FUploadTracksCheck, AIMPUI_CHECKBOX_PROPID_STATE));
	if (FAccessNote)
		SetString(FCore, FAccessNote, AIMPUI_LABEL_PROPID_TEXT,
				  approval ? FormText(FCore, "AccessNoteApproval", "The traffic is not encrypted and can be intercepted in the network.")
						   : FormText(FCore, "AccessNoteOpen", "To give a device more permissions, request access from it."));
	FOldApp->Update(approval);
}

void OptionsFrame::LoadFromSettings()
{
	FSettings = Settings::Load(FCore);
	const Settings::FeatureSettings &f = FSettings.Features;

	FLoading = true;
	if (FPlayerNameEdit)
		SetString(FCore, FPlayerNameEdit, AIMPUI_BASEEDIT_PROPID_TEXT, FSettings.PlayerName);
	SetChecked(FOpenRadio, AIMPUI_CHECKBOX_PROPID_STATE, FSettings.Access.Mode == AccessMode::Open);
	SetChecked(FApprovalRadio, AIMPUI_CHECKBOX_PROPID_STATE, FSettings.Access.Mode == AccessMode::Approval);
	FConnections->SetNotifyRequests(FSettings.Access.NotifyRequests);
	FOldApp->Load(FSettings.OldApp);

	SetChecked(FPhysicalDeletionCheck, AIMPUI_CHECKBOX_PROPID_STATE, f.PhysicalDeletion);
	SetChecked(FBrowseFilesCheck, AIMPUI_CHECKBOX_PROPID_STATE, f.BrowseFiles);
	SetChecked(FDownloadTracksCheck, AIMPUI_CHECKBOX_PROPID_STATE, f.DownloadTracks);
	SetChecked(FUploadTracksCheck, AIMPUI_CHECKBOX_PROPID_STATE, f.UploadTracks);
	if (FUploadFolderEdit)
		SetString(FCore, FUploadFolderEdit, AIMPUI_BASEEDIT_PROPID_TEXT, f.EffectiveUploadFolder());
	SetChecked(FSchedulerCheck, AIMPUI_CHECKBOX_PROPID_STATE, f.Scheduler);
	SetChecked(FCheckUpdatesCheck, AIMPUI_CHECKBOX_PROPID_STATE, FSettings.Updates.Check);

	const std::vector<std::string> &excluded = FSettings.Network.ExcludedInterfaces;
	for (const InterfaceCheck &c : FInterfaceChecks)
		SetChecked(c.Check, AIMPUI_CHECKBOX_PROPID_STATE,
				   std::find(excluded.begin(), excluded.end(), c.Id) == excluded.end());
	FLoading = false;

	ShowChosenState();
	FConnections->Refresh();
}

void OptionsFrame::SaveToSettings()
{
	// A page whose controls were not made has nothing to say of the settings.
	if (!FForm || !FPages)
		return;

	Settings s = FSettings;
	if (FPlayerNameEdit)
		s.PlayerName = Settings::PlayerNameForStorage(GetPropertyAsString(FPlayerNameEdit, AIMPUI_BASEEDIT_PROPID_TEXT));

	s.OldApp = FOldApp->Read();
	if (FApprovalRadio)
		s.Access.Mode = IsChecked(FApprovalRadio, AIMPUI_CHECKBOX_PROPID_STATE) ? AccessMode::Approval : AccessMode::Open;
	s.Access.NotifyRequests = FConnections->NotifyRequests();

	Settings::FeatureSettings &f = s.Features;
	f.PhysicalDeletion = IsChecked(FPhysicalDeletionCheck, AIMPUI_CHECKBOX_PROPID_STATE);
	f.BrowseFiles = IsChecked(FBrowseFilesCheck, AIMPUI_CHECKBOX_PROPID_STATE);
	f.DownloadTracks = IsChecked(FDownloadTracksCheck, AIMPUI_CHECKBOX_PROPID_STATE);
	f.UploadTracks = IsChecked(FUploadTracksCheck, AIMPUI_CHECKBOX_PROPID_STATE);
	if (FUploadFolderEdit)
		f.UploadFolder = Settings::FeatureSettings::UploadFolderForStorage(
			GetPropertyAsString(FUploadFolderEdit, AIMPUI_BASEEDIT_PROPID_TEXT));
	f.Scheduler = IsChecked(FSchedulerCheck, AIMPUI_CHECKBOX_PROPID_STATE);
	s.Updates.Check = IsChecked(FCheckUpdatesCheck, AIMPUI_CHECKBOX_PROPID_STATE);

	std::vector<std::string> &excluded = s.Network.ExcludedInterfaces;
	for (const InterfaceCheck &c : FInterfaceChecks)
	{
		const bool exclude = !IsChecked(c.Check, AIMPUI_CHECKBOX_PROPID_STATE);
		const auto it = std::find(excluded.begin(), excluded.end(), c.Id);
		if (exclude && it == excluded.end())
			excluded.push_back(c.Id);
		else if (!exclude && it != excluded.end())
			excluded.erase(it);
	}

	s.Save(FCore);
	FSettings = s;
	FLoading = true;
	FOldApp->Saved(FSettings.OldApp);
	if (FPlayerNameEdit)
		SetString(FCore, FPlayerNameEdit, AIMPUI_BASEEDIT_PROPID_TEXT, FSettings.PlayerName);
	FLoading = false;
	ShowChosenState();

	if (FOnSettingsChanged)
		FOnSettingsChanged(FSettings);
}

void OptionsFrame::OnControlChanged()
{
	if (FLoading)
		return;

	ShowChosenState();

	IAIMPServiceOptionsDialog *dlg = nullptr;
	if (Succeeded(FCore->QueryInterface(IID_IAIMPServiceOptionsDialog, reinterpret_cast<void **>(&dlg))))
	{
		dlg->FrameModified(this);
		dlg->Release();
	}
}

void OptionsFrame::OnBrowseUploadFolder()
{
	if (!FForm || !FUploadFolderEdit)
		return;

	IAIMPServiceUI *svc = nullptr;
	if (Failed(FCore->QueryInterface(IID_IAIMPServiceUI, reinterpret_cast<void **>(&svc))))
		return;

	IAIMPUIBrowseFolderDialog *dialog = nullptr;
	if (Succeeded(svc->QueryInterface(IID_IAIMPUIBrowseFolderDialog, reinterpret_cast<void **>(&dialog))) && dialog)
	{
		IAIMPString *current = StringToIAIMPString(FCore, GetPropertyAsString(FUploadFolderEdit, AIMPUI_BASEEDIT_PROPID_TEXT));
		IAIMPObjectList *selection = nullptr;
		if (Succeeded(dialog->Execute(FForm->GetHandle(), AIMPUI_FLAGS_BROWSEFOLDER_CUSTOMPATHS, current, &selection)) &&
			selection)
		{
			IAIMPString *folder = nullptr;
			if (selection->GetCount() > 0 &&
				Succeeded(selection->GetObject(0, IID_IAIMPString, reinterpret_cast<void **>(&folder))) && folder)
			{
				FUploadFolderEdit->SetValueAsObject(AIMPUI_BASEEDIT_PROPID_TEXT, folder);
				folder->Release();
			}
			selection->Release();
		}
		if (current)
			current->Release();
		dialog->Release();
	}
	svc->Release();
}

void WINAPI OptionsFrame::DestroyFrame()
{
	FConnections->Destroy();
	FOldApp->Destroy();
	Drop(FConnectionsSheet);
	Drop(FPages);
	Drop(FOpenRadio);
	Drop(FApprovalRadio);
	Drop(FAccessNote);
	ReleaseAll(FConnectionChildren);
	Drop(FPlayerNameEdit);
	ReleaseAll(FUploadChildren);
	for (InterfaceCheck &c : FInterfaceChecks)
		c.Check->Release();
	FInterfaceChecks.clear();
	for (AddressLabels &labels : FAddressLabels)
	{
		Drop(labels.Link);
		Drop(labels.Taken);
		Drop(labels.Name);
	}
	FAddressLabels.clear();
	Drop(FAddressBox);
	for (IAIMPUIPopupMenu *menu : FMenus)
		menu->Release();
	FMenus.clear();
	Drop(FClipboardEdit);
	Drop(FPhysicalDeletionCheck);
	Drop(FBrowseFilesCheck);
	Drop(FDownloadTracksCheck);
	Drop(FUploadTracksCheck);
	Drop(FUploadFolderEdit);
	Drop(FSchedulerCheck);
	Drop(FCheckUpdatesCheck);
	Drop(FCheckNowButton);
	Drop(FUpdateStatus);
	Drop(FUpdateLink);
	if (FForm)
	{
		FForm->Destroy(false);
		FForm = nullptr;
	}
}

void WINAPI OptionsFrame::Notification(INT32 ID)
{
	switch (ID)
	{
	case AIMP_SERVICE_OPTIONSDIALOG_NOTIFICATION_LOAD:
		LoadFromSettings();
		break;
	case AIMP_SERVICE_OPTIONSDIALOG_NOTIFICATION_SAVE:
		SaveToSettings();
		break;
	default:
		break;
	}
}
