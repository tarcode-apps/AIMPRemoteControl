#include "optionsDialog.h"

#include "aimpHelper.h"
#include "optionsControls.h"
#include "player/playerFeatures.h"

using namespace optionsUi;

namespace
{
	constexpr int DialogButtonWidth = 110;

	// What the message dialog takes and gives, as the MessageBox of Windows does.
	constexpr DWORD OkWithInfo = 0x40;	        // MB_OK | MB_ICONINFORMATION
	constexpr DWORD YesNoWithWarning = 0x134;	// MB_YESNO | MB_ICONWARNING | MB_DEFBUTTON2
	constexpr HRESULT Yes = 6;					// IDYES

	HRESULT Message(IAIMPCore *core, IAIMPUIForm *owner, const std::string &caption, const std::string &text, DWORD flags)
	{
		IAIMPServiceUI *svc = AcquireService<IAIMPServiceUI>(core, IID_IAIMPServiceUI);
		if (!svc)
			return E_FAIL;
		HRESULT result = E_FAIL;
		IAIMPUIMessageDialog *dialog = nullptr;
		if (Succeeded(svc->QueryInterface(IID_IAIMPUIMessageDialog, reinterpret_cast<void **>(&dialog))) && dialog)
		{
			IAIMPString *title = StringToIAIMPString(core, caption);
			IAIMPString *message = StringToIAIMPString(core, text);
			if (title && message)
				result = dialog->Execute(owner->GetHandle(), title, message, flags);
			if (message)
				message->Release();
			if (title)
				title->Release();
			dialog->Release();
		}
		svc->Release();
		return result;
	}

	// What the frame and the caption of `form`, placed at `bounds`, take of its size. For the players before v6.00,
	// which are Windows ones.
	POINT FrameSize(IAIMPUIForm *form, const RECT &bounds)
	{
#ifdef _WIN32
		const HWND window = form->GetHandle();
		RECT whole = {}, client = {};
		if (GetWindowRect(window, &whole) && GetClientRect(window, &client) && whole.right > whole.left && whole.bottom > whole.top)
		{
			// The player may count in units of its own, not in pixels.
			const LONG width = whole.right - whole.left, height = whole.bottom - whole.top;
			return {MulDiv(width - client.right, bounds.right - bounds.left, width),
					MulDiv(height - client.bottom, bounds.bottom - bounds.top, height)};
		}
#endif
		return {};
	}
}

IAIMPUIForm *optionsUi::CreateDialogForm(IAIMPCore *core, IAIMPServiceUI *svc, IAIMPUIForm *owner, const char *name,
										 const std::string &caption)
{
	IAIMPUIForm *form = nullptr;
	if (IAIMPString *text = StringToIAIMPString(core, name))
	{
		svc->CreateForm(owner->GetHandle(), AIMPUI_SERVICE_CREATEFORM_FLAGS_REGULAR, text, nullptr, &form);
		text->Release();
	}
	if (!form)
		return nullptr;
	form->SetValueAsInt32(AIMPUI_FORM_PROPID_BORDERSTYLE, AIMPUI_FLAGS_BORDERSTYLE_DIALOG);
	form->SetValueAsInt32(AIMPUI_FORM_PROPID_CLOSEBYESCAPE, 1);
	form->SetValueAsInt32(AIMPUI_FORM_PROPID_SHOWONTASKBAR, 0);
	// As wide as it will be shown, so that what wraps its text wraps it as it will be seen.
	form->SetValueAsInt32(AIMPUI_FORM_PROPID_CLIENTWIDTH, DialogWidth);
	SetString(core, form, AIMPUI_FORM_PROPID_CAPTION, caption);
	return form;
}

int optionsUi::AddDialogButtons(IAIMPCore *core, IAIMPServiceUI *svc, IAIMPUIForm *form, const player::PlayerFeatures &features,
								const char *name, const std::string &action)
{
	const std::string prefix = std::string("btn") + name;
	auto *row = CreateRow(core, svc, form, form, ("pn" + std::string(name) + "Buttons").c_str());
	if (!row)
		return 0;
	Align(row, ualTop, RowHeight, {DialogPadding, ButtonRowGap, DialogPadding, 0});
	IAIMPUIWinControl *tail = row;
	const auto button = [&](const std::string &buttonName, const std::string &caption, int result, bool isDefault)
	{
		auto *made = CreateControl<IAIMPUIButton>(core, svc, form, tail, nullptr, buttonName.c_str(), IID_IAIMPUIButton);
		if (!made)
			return;
		SetString(core, made, AIMPUI_BUTTON_PROPID_CAPTION, caption);
		made->SetValueAsInt32(AIMPUI_BUTTON_PROPID_MODALRESULT, result);
		made->SetValueAsInt32(AIMPUI_BUTTON_PROPID_DEFAULT, isDefault ? 1 : 0);
		// The Tab key goes along the row from the left: the action, made after Cancel, comes first in its order, as does
		// the panel it stands in on older players.
		if (isDefault)
		{
			made->SetValueAsInt32(AIMPUI_WINCONTROL_PROPID_TABORDER, 0);
			if (tail != row)
				tail->SetValueAsInt32(AIMPUI_WINCONTROL_PROPID_TABORDER, 0);
		}
		Align(made, ualRight, DialogButtonWidth, {LabelGap, 0, 0, 0});
		made->Release();
		tail = RowRest(core, svc, form, tail, features);
	};
	// From the right edge, as the player and Windows have them: Cancel, then the action to its left.
	button(prefix + "Cancel", FormText(core, "btnCancel", "Cancel"), AIMPUI_FLAGS_MODALRESULT_CANCEL, false);
	button(prefix + "Ok", action, AIMPUI_FLAGS_MODALRESULT_OK, true);
	row->Release();
	return ButtonRowGap + RowHeight + DialogPadding;
}

bool optionsUi::ShowDialog(IAIMPUIForm *form, IAIMPUIForm *owner, int height, const player::PlayerFeatures &features)
{
	// A form of its own is placed on the screen; the page it is over is a form inside the options window.
	POINT origin = {0, 0};
	TAIMPUIControlPlacement page = {};
	owner->ClientToScreen(&origin);
	owner->GetPlacement(&page);
	const int left = origin.x + (page.Bounds.right - page.Bounds.left - DialogWidth) / 2;
	const int top = origin.y + (page.Bounds.bottom - page.Bounds.top - height) / 2;
	TAIMPUIControlPlacement placement = {};
	placement.Alignment = ualNone;
	placement.Bounds = {left, top, left + DialogWidth, top + height};
	form->SetPlacement(placement);
	if (features.Ui.FormClientSize)
	{
		form->SetValueAsInt32(AIMPUI_FORM_PROPID_CLIENTWIDTH, DialogWidth);
		form->SetValueAsInt32(AIMPUI_FORM_PROPID_CLIENTHEIGHT, height);
	}
	else
	{
		const POINT frame = FrameSize(form, placement.Bounds);
		placement.Bounds.right += frame.x;
		placement.Bounds.bottom += frame.y;
		form->SetPlacement(placement);
	}
	return form->ShowModal() == AIMPUI_FLAGS_MODALRESULT_OK;
}

void optionsUi::Tell(IAIMPCore *core, IAIMPUIForm *owner, const std::string &caption, const std::string &text)
{
	Message(core, owner, caption, text, OkWithInfo);
}

bool optionsUi::Ask(IAIMPCore *core, IAIMPUIForm *owner, const std::string &caption, const std::string &question)
{
	return Message(core, owner, caption, question, YesNoWithWarning) == Yes;
}
