#pragma once

#include <functional>
#include <memory>
#include <string>
#include <vector>

#include "apiCore.h"
#include "apiOptions.h"
#include "apiGUI.h"
#include "IUnknownImpl.h"

#include "oldApp/oldAppTab.h"
#include "optionsConnectionsTab.h"
#include "settings.h"

class AccessControl;
class ListenerStatus;
class OwnHostNames;
class UpdateCheck;

namespace player
{
	struct PlayerFeatures;
}

class OptionsFrame : public IUnknownImpl<IAIMPOptionsDialogFrame>
{
public:
	using SettingsChangedHandler = std::function<void(const Settings &)>;

	OptionsFrame(IAIMPCore *Core, const player::PlayerFeatures &features, const ListenerStatus &listenerStatus,
				 OwnHostNames &hostNames, UpdateCheck &updates, AccessControl &access, SettingsChangedHandler onSettingsChanged);

	// Marks the addresses whose port is taken; the server's look at the network after
	// the settings are applied brings it too.
	void ShowTakenAddresses();
	// Shows the names the name servers give the addresses.
	void ShowHostNames();
	// Shows what the update check is doing or has found.
	void ShowUpdateStatus();
	// Shows the devices as they are now: those asking to be let in and those that were.
	void ShowConnections();
	// Opens the player's options on this page, on its tab of the connections.
	void OpenConnections();

	BOOL isOurRIID(REFIID riid) override;

	HRESULT WINAPI GetName(IAIMPString **S) override;
	HWND WINAPI CreateFrame(HWND ParentWnd) override;
	void WINAPI DestroyFrame() override;
	void WINAPI Notification(INT32 ID) override;

private:
	using ChangeEvents = optionsUi::ChangeEvents;
	class ActionEvents;
	class WheelEvents;

	void BuildControls(IAIMPServiceUI *svc);
	void ActivateConnectionsTab();
	void BuildAccessGroup(IAIMPServiceUI *svc, IAIMPUIWinControl *page);
	IAIMPUITabSheet *AddPage(IAIMPUIPageControl *pages, const char *name, const char *caption);
	void BuildConnectionGroup(IAIMPServiceUI *svc, IAIMPUIWinControl *page);
	void ShowAddressBoxBorder();
	void ScrollAddressBox(bool down);
	IAIMPUIControl *CreateLink(IAIMPServiceUI *svc, IAIMPUIWinControl *parent, const std::string &name, int width);
	IAIMPUIPopupMenu *CreateCopyMenu(IAIMPServiceUI *svc, IAIMPUIControl *link);
	void CopyToClipboard(const std::string &text);
	void BuildFeaturesGroup(IAIMPServiceUI *svc, IAIMPUIWinControl *page);
	void BuildUpdatesGroup(IAIMPServiceUI *svc, IAIMPUIWinControl *page);
	void LoadFromSettings();
	void SaveToSettings();
	void OnControlChanged();
	void OnBrowseUploadFolder();
	void ShowChosenState();

	IAIMPCore *FCore;
	const player::PlayerFeatures &FFeatures;
	const ListenerStatus &FListenerStatus;
	OwnHostNames &FHostNames;
	UpdateCheck &FUpdates;
	SettingsChangedHandler FOnSettingsChanged;
	ChangeEvents *FEvents = nullptr;
	ChangeEvents *FBrowseEvents = nullptr;
	ChangeEvents *FCheckNowEvents = nullptr;

	IAIMPUIForm *FForm = nullptr;
	IAIMPUIPageControl *FPages = nullptr;
	IAIMPUITabSheet *FConnectionsSheet = nullptr;
	// The page is being opened on the tab of the connections.
	bool FOpenConnections = false;
	std::unique_ptr<ConnectionsTab> FConnections;
	std::unique_ptr<OldAppTab> FOldApp;

	// Connection group
	IAIMPUIEdit *FPlayerNameEdit = nullptr;
	std::vector<IAIMPUIControl *> FConnectionChildren;
	struct InterfaceCheck
	{
		std::string Id;
		IAIMPUICheckBox *Check;
	};
	std::vector<InterfaceCheck> FInterfaceChecks;
	// A row of the table of the addresses. One of the first two shows: the link, or the note that the port is taken.
	// Then the link of the address's name, with its menu while there is a name.
	struct AddressLabels
	{
		std::string Address;
		IAIMPUIControl *Link = nullptr;
		IAIMPUIControl *Taken = nullptr;
		IAIMPUIControl *Name = nullptr;
		IAIMPUIPopupMenu *NameMenu = nullptr;
	};
	std::vector<AddressLabels> FAddressLabels;
	// Holds the rows when there are too many to show at once.
	IAIMPUIScrollBox *FAddressBox = nullptr;
	// Of the links; held here, set on them.
	std::vector<IAIMPUIPopupMenu *> FMenus;
	// Out of sight: what copies a link.
	IAIMPUIEdit *FClipboardEdit = nullptr;

	// Access mode group
	IAIMPUIRadioBox *FOpenRadio = nullptr;
	IAIMPUIRadioBox *FApprovalRadio = nullptr;
	IAIMPUIControl *FAccessNote = nullptr;

	// Features group
	IAIMPUICheckBox *FPhysicalDeletionCheck = nullptr;
	IAIMPUICheckBox *FDownloadTracksCheck = nullptr;
	IAIMPUICheckBox *FUploadTracksCheck = nullptr;
	IAIMPUIEdit *FUploadFolderEdit = nullptr;
	IAIMPUICheckBox *FBrowseFilesCheck = nullptr;
	std::vector<IAIMPUIControl *> FUploadChildren;
	IAIMPUICheckBox *FSchedulerCheck = nullptr;

	// Updates group; one of the two labels shows beside the button: the state of the check, or the link to the
	// release it found.
	IAIMPUICheckBox *FCheckUpdatesCheck = nullptr;
	IAIMPUIButton *FCheckNowButton = nullptr;
	IAIMPUIControl *FUpdateStatus = nullptr;
	IAIMPUIControl *FUpdateLink = nullptr;

	Settings FSettings;
	bool FLoading = false;
};
