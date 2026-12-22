#include "oldAppTab.h"

#include <string>

#include "aimpHelper.h"
#include "ui/optionsControls.h"

using namespace optionsUi;

namespace
{
	constexpr int HintHeight = 32;	   // two lines of what the old app is
	constexpr int AuthNoteHeight = 64; // four lines of the note under the password, a sentence a line

	// The app's own site, and its topic on 4PDA, where it is found now.
	constexpr const char *AppUrl = "https://aimpremote.blogspot.com";
	constexpr const char *ForumUrl = "https://4pda.to/forum/index.php?showtopic=499539";
}

OldAppTab::OldAppTab(IAIMPCore *core, std::function<void()> onChanged) : FCore(core)
{
	FEvents = new ChangeEvents(std::move(onChanged));
	FEvents->AddRef();
}

OldAppTab::~OldAppTab()
{
	FEvents->Release();
}

void OldAppTab::Build(IAIMPServiceUI *svc, IAIMPUIForm *form, IAIMPUIWinControl *page, const player::PlayerFeatures &features)
{
	FEnabledCheck = CreateControl<IAIMPUICheckBox>(FCore, svc, form, page, FEvents, "cbOldApp", IID_IAIMPUICheckBox);
	if (FEnabledCheck)
		Align(FEnabledCheck, ualTop, RowHeight, {RowIndent, 0, 0, 0});

	FHint = CreateNote(FCore, svc, form, page, "lbOldAppHint", HintHeight, {RowIndent, 0, RowIndent, 0});

	FAuthGroup = CreateGroup(FCore, svc, form, page, FEvents, "gbAuth", AIMPUI_CHECKMODE_TOGGLE_ENABLED, GroupGap);
	if (FAuthGroup)
	{
		FUserEdit = CreateLabeledEdit(FCore, svc, form, FAuthGroup, FEvents, "User", FAuthChildren);
		FPassEdit = CreateLabeledEdit(FCore, svc, form, FAuthGroup, FEvents, "Pass", FAuthChildren);
		if (FPassEdit)
			FPassEdit->SetValueAsInt32(AIMPUI_EDIT_PROPID_PASSWORDCHAR, static_cast<INT32>('*'));

		// No top gap: they belong to the password row.
		const auto addHint = [&](const char *name) -> IAIMPUIControl *
		{
			auto *hint = CreateNote(FCore, svc, form, FAuthGroup, name, RowHeight, {RowIndent + LabelWidth + LabelGap, 0, 0, 0});
			if (hint)
				FAuthChildren.push_back(hint);
			return hint;
		};
		FPassHint = addHint("lbPassHint");
		FPassNeeded = addHint("lbPassNeeded");
		if (FPassNeeded)
			FPassNeeded->SetValueAsInt32(AIMPUI_LABEL_PROPID_TEXTSTYLE, AIMPUI_FLAGS_FONT_BOLD);
	}

	FAuthNote = CreateNote(FCore, svc, form, page, "lbAuthNote", AuthNoteHeight, {RowIndent, GroupGap, RowIndent, 0});

	CreateLinkRow(FCore, svc, form, page, features, "pnOldAppLinks",
				  {{"lbLinkOldAppForum", "4PDA", ForumUrl}, {"lbLinkApp", "", AppUrl}});
}

void OldAppTab::Destroy()
{
	Drop(FEnabledCheck);
	Drop(FHint);
	ReleaseAll(FAuthChildren);
	FPassHint = nullptr;
	FPassNeeded = nullptr;
	Drop(FPassEdit);
	Drop(FUserEdit);
	Drop(FAuthGroup);
	Drop(FAuthNote);
}

void OldAppTab::Load(const Settings::OldAppSettings &settings)
{
	FSettings = settings;
	SetChecked(FEnabledCheck, AIMPUI_CHECKBOX_PROPID_STATE, settings.Enabled);
	SetChecked(FAuthGroup, AIMPUI_GROUPBOX_PROPID_CHECKED, settings.Auth.Enabled);
	if (FUserEdit)
		SetString(FCore, FUserEdit, AIMPUI_BASEEDIT_PROPID_TEXT, settings.Auth.Username);
	if (FPassEdit)
		SetString(FCore, FPassEdit, AIMPUI_BASEEDIT_PROPID_TEXT, "");
}

// Whether the tab holds a password for the user it names: one typed in, or the one saved for that very user. A
// saved one belongs to the name it was made with.
bool OldAppTab::HasPassword() const
{
	if (FPassEdit && !GetPropertyAsString(FPassEdit, AIMPUI_BASEEDIT_PROPID_TEXT).empty())
		return true;
	const std::string username = FUserEdit ? GetPropertyAsString(FUserEdit, AIMPUI_BASEEDIT_PROPID_TEXT) : std::string();
	return !FSettings.Auth.Ha1.empty() && username == FSettings.Auth.Username;
}

Settings::OldAppSettings OldAppTab::Read() const
{
	Settings::OldAppSettings settings = FSettings;
	settings.Enabled = IsChecked(FEnabledCheck, AIMPUI_CHECKBOX_PROPID_STATE);
	Settings::AuthSettings &auth = settings.Auth;
	// Without a password the app would be let in while the tab showed authentication on; it is saved off, and the
	// warning under the password says so.
	if (FAuthGroup)
		auth.Enabled = IsChecked(FAuthGroup, AIMPUI_GROUPBOX_PROPID_CHECKED) && HasPassword();
	if (FUserEdit)
		auth.Username = GetPropertyAsString(FUserEdit, AIMPUI_BASEEDIT_PROPID_TEXT);
	const std::string password = FPassEdit ? GetPropertyAsString(FPassEdit, AIMPUI_BASEEDIT_PROPID_TEXT) : std::string();
	if (!password.empty())
		auth.Ha1 = Settings::AuthSettings::ComputeHa1(auth.Username, password);
	else if (auth.Username != FSettings.Auth.Username)
		auth.Ha1.clear();
	return settings;
}

void OldAppTab::Saved(const Settings::OldAppSettings &settings)
{
	FSettings = settings;
	if (FPassEdit)
		SetString(FCore, FPassEdit, AIMPUI_BASEEDIT_PROPID_TEXT, "");
}

void OldAppTab::Update(bool approval)
{
	const bool enabled = IsChecked(FEnabledCheck, AIMPUI_CHECKBOX_PROPID_STATE);
	const bool auth = IsChecked(FAuthGroup, AIMPUI_GROUPBOX_PROPID_CHECKED);
	if (FAuthGroup)
		FAuthGroup->SetValueAsInt32(AIMPUI_CONTROL_PROPID_ENABLED, enabled ? 1 : 0);
	SetEnabled(FAuthChildren, enabled && auth);
	const bool password = auth && HasPassword();
	const bool needed = auth && !password;
	if (FPassHint)
		FPassHint->SetValueAsInt32(AIMPUI_CONTROL_PROPID_VISIBLE, needed ? 0 : 1);
	if (FPassNeeded)
		FPassNeeded->SetValueAsInt32(AIMPUI_CONTROL_PROPID_VISIBLE, needed ? 1 : 0);

	// The password is of the old app's protocol, the mode of everything else: each leaves a way the other does
	// not close.
	if (!FAuthNote)
		return;
	if (approval && !password)
		SetString(FCore, FAuthNote, AIMPUI_LABEL_PROPID_TEXT,
				  FormText(FCore, "AuthNoteNoPassword",
						   "In the approval mode the old app still controls the player without being allowed, while it has no "
						   "password.\nSet a password or turn the old app off to close this way."));
	else if (!approval && password)
		SetString(FCore, FAuthNote, AIMPUI_LABEL_PROPID_TEXT,
				  FormText(FCore, "AuthNoteOpenMode",
						   "In the open mode the password is asked of the old app only: the web client and the new app "
						   "control the player without it."));
	FAuthNote->SetValueAsInt32(AIMPUI_CONTROL_PROPID_VISIBLE, enabled && approval != password ? 1 : 0);
}
