#include "optionsDeviceDialog.h"

#include <vector>

#include "aimpHelper.h"
#include "optionsControls.h"
#include "optionsDialog.h"

using namespace optionsUi;

namespace
{
	constexpr const char *DialogName = "AIMPRemoteControlDeviceForm";
	constexpr int CheckHeight = 15;	  // a box sizes itself to its text
	constexpr int GroupCaptionHeight = 16;

	struct PermissionCaption
	{
		bool Permissions::*Value;
		const char *Key;
		const char *Fallback;
	};
	// As the default permissions name them, and the one that is never a default.
	constexpr PermissionCaption PermissionCaptions[] = {
		{&Permissions::DownloadTracks, "cbDownloadTracks", "Allow tracks download"},
		{&Permissions::UploadTracks, "cbUploadTracks", "Allow tracks upload"},
		{&Permissions::BrowseFiles, "cbBrowseFiles", "Allow browsing files on this computer"},
		{&Permissions::PhysicalDeletion, "cbPhysicalDeletion", "Allow removing tracks from disk"},
		{&Permissions::Scheduler, "cbScheduler", "Allow timer functions"},
		{&Permissions::ManageConnections, "cbManageConnections", "Allow managing connections"},
	};
}

std::optional<DeviceDialogAnswer> ShowDeviceDialog(IAIMPCore *core, const player::PlayerFeatures &features, IAIMPUIForm *owner,
												   const DeviceDialogSubject &subject)
{
	const auto text = [&](const char *key, const char *fallback)
	{ return FormText(core, key, fallback); };

	IAIMPServiceUI *svc = AcquireService<IAIMPServiceUI>(core, IID_IAIMPServiceUI);
	if (!svc)
		return std::nullopt;
	IAIMPUIForm *form = CreateDialogForm(core, svc, owner, DialogName,
										 subject.Request ? text("DeviceAllowCaption", "Allow the connection") : text("DeviceCaption", "Device"));
	if (!form)
	{
		svc->Release();
		return std::nullopt;
	}

	std::vector<IAIMPUIControl *> controls;
	const RECT rowMargins = {DialogPadding, RowGap, DialogPadding, 0};
	const int textIndent = DialogPadding + LabelWidth + LabelGap;

	// The name, which the owner may change: the device chose it itself.
	std::vector<IAIMPUIControl *> nameRow;
	IAIMPUIEdit *nameEdit = CreateLabeledEdit(core, svc, form, form, nullptr, "DeviceName", nameRow);
	if (!nameRow.empty())
		SetString(core, nameRow.front(), AIMPUI_LABEL_PROPID_TEXT, text("lbDeviceName", "Device name:"));
	if (nameEdit)
	{
		SetString(core, nameEdit, AIMPUI_BASEEDIT_PROPID_TEXT, subject.Name);
		IAIMPUIControl *row = nullptr;
		// The row of the edit, which CreateLabeledEdit holds by its margins: the dialog's own are wider.
		if (Succeeded(nameEdit->GetValueAsObject(AIMPUI_CONTROL_PROPID_PARENT, IID_IAIMPUIControl, reinterpret_cast<void **>(&row))) && row)
		{
			Align(row, ualTop, RowHeight, {DialogPadding, DialogPadding, DialogPadding, 0});
			row->Release();
		}
	}
	int height = DialogPadding + RowHeight;

	if (IAIMPUILabel *details = CreateNote(core, svc, form, form, "lbDeviceDetails", CheckRowHeight, {textIndent, RowGap, DialogPadding, 0}))
	{
		SetString(core, details, AIMPUI_LABEL_PROPID_TEXT, subject.Details);
		controls.push_back(details);
		height += RowGap + CheckRowHeight;
	}

	std::vector<IAIMPUICheckBox *> checks;
	if (auto *group = CreateGroup(core, svc, form, form, nullptr, "gbDevicePermissions", AIMPUI_CHECKMODE_NONE, GroupGap))
	{
		Align(group, ualTop, 0, {DialogPadding, GroupGap, DialogPadding, 0});
		SetString(core, group, AIMPUI_GROUPBOX_PROPID_CAPTION, text("gbDevicePermissions", "Device permissions"));
		for (const PermissionCaption &caption : PermissionCaptions)
			if (IAIMPUICheckBox *check = CreateCheckBox(core, svc, form, group, nullptr, caption.Key))
			{
				SetString(core, check, AIMPUI_CHECKBOX_PROPID_CAPTION, text(caption.Key, caption.Fallback));
				SetChecked(check, AIMPUI_CHECKBOX_PROPID_STATE, subject.Granted.*caption.Value);
				checks.push_back(check);
			}
		if (!checks.empty())
			Align(checks.back(), ualTop, RowHeight, {RowIndent, RowGap, 0, GroupBottomPad});
		group->Release();
		// The caption, the rows, a box as high as its text, and what is under the last.
		height += GroupGap + GroupCaptionHeight + static_cast<int>(checks.size()) * (CheckHeight + RowGap) + GroupBottomPad;
	}

	height += AddDialogButtons(core, svc, form, features, "Device",
							   subject.Request ? text("btnDeviceAllow", "Allow") : text("btnDeviceSave", "Save"));

	std::optional<DeviceDialogAnswer> answer;
	if (ShowDialog(form, owner, height, features))
	{
		DeviceDialogAnswer given;
		given.Name = nameEdit ? GetPropertyAsString(nameEdit, AIMPUI_BASEEDIT_PROPID_TEXT) : subject.Name;
		for (std::size_t i = 0; i < checks.size(); ++i)
			given.Granted.*PermissionCaptions[i].Value = IsChecked(checks[i], AIMPUI_CHECKBOX_PROPID_STATE);
		answer = given;
	}

	ReleaseAll(checks);
	ReleaseAll(controls);
	ReleaseAll(nameRow);
	if (nameEdit)
		nameEdit->Release();
	form->Destroy(false);
	svc->Release();
	return answer;
}
