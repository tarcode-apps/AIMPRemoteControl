#pragma once

#include <functional>
#include <initializer_list>
#include <string>
#include <utility>
#include <vector>

#include "aimpHelper.h"
#include "apiCore.h"
#include "apiGUI.h"
#include "IUnknownImpl.h"
#include "player/playerFeatures.h"

// What the tabs of the options page are built with.
namespace optionsUi
{
	class ChangeEvents : public IUnknownImpl<IAIMPUIChangeEvents>
	{
	public:
		explicit ChangeEvents(std::function<void()> handler) : FHandler(std::move(handler)) {}

		BOOL isOurRIID(REFIID riid) override { return EqualGUID(riid, IID_IAIMPUIChangeEvents); }
		void WINAPI OnChanged(IUnknown *) override { FHandler(); }

	private:
		std::function<void()> FHandler;
	};

	constexpr int RowHeight = 24;	  // one edit line
	constexpr int RowGap = 4;		  // vertical space between rows
	constexpr int LabelWidth = 110;	  // wide enough for the Russian "Username:"
	constexpr int LabelGap = 6;		  // between a label and its edit
	constexpr int RowIndent = 8;	  // extra left inset of rows inside a group
	constexpr int GroupInset = 7;	  // left inset of the frame of a group, which a row beside the groups adds to line up
	constexpr int GroupGap = 8;		  // vertical space between groups
	constexpr int LinkGap = 12;		  // horizontal space between the links of a row
	constexpr int CheckRowHeight = 17;  // natural height of an autosized checkbox row
	constexpr int GroupBottomPad = 6; // space under the last row of a group
	constexpr int ButtonWidth = 140;	  // wide enough for the Russian "Check now"
	constexpr int AccessNoteHeight = 16; // one line of the note under the access modes
	constexpr int ButtonRowGap = 10;  // vertical space above a row with a button, which is not a setting of the rows before it

	constexpr const char *FormName = "AIMPRemoteControlOptionsForm";

	// A text of the page from the language files.
	inline std::string FormText(IAIMPCore *core, const char *key, const std::string &fallback)
	{
		return Localize(core, std::string(FormName) + "\\" + key, fallback);
	}

	template <typename T>
	T *CreateControl(IAIMPCore *core, IAIMPServiceUI *svc, IAIMPUIForm *form, IAIMPUIWinControl *parent,
					 IUnknown *events, const char *name, REFIID iid)
	{
		IAIMPString *nameStr = StringToIAIMPString(core, name);
		T *control = nullptr;
		svc->CreateControl(form, parent, nameStr, events, iid, reinterpret_cast<void **>(&control));
		if (nameStr)
			nameStr->Release();
		return control;
	}

	inline void SetString(IAIMPCore *core, IAIMPPropertyList *target, int propId, const std::string &text)
	{
		if (IAIMPString *s = StringToIAIMPString(core, text))
		{
			target->SetValueAsObject(propId, s);
			s->Release();
		}
	}

	// AIMP reports a checked state as -1 (Delphi True), not AIMPUI_CHECKSTATE_CHECKED.
	inline bool IsChecked(IAIMPPropertyList *control, int propId)
	{
		INT32 state = AIMPUI_CHECKSTATE_UNCHECKED;
		if (control)
			control->GetValueAsInt32(propId, &state);
		return state != AIMPUI_CHECKSTATE_UNCHECKED;
	}

	inline void SetChecked(IAIMPPropertyList *control, int propId, bool checked)
	{
		if (control)
			control->SetValueAsInt32(propId, checked ? AIMPUI_CHECKSTATE_CHECKED : AIMPUI_CHECKSTATE_UNCHECKED);
	}

	inline void SetEnabled(const std::vector<IAIMPUIControl *> &controls, bool enabled)
	{
		for (IAIMPUIControl *c : controls)
			c->SetValueAsInt32(AIMPUI_CONTROL_PROPID_ENABLED, enabled ? 1 : 0);
	}

	template <typename T>
	void ReleaseAll(std::vector<T *> &controls)
	{
		for (T *c : controls)
			c->Release();
		controls.clear();
	}

	template <typename T>
	inline void Drop(T *&p)
	{
		if (p)
		{
			p->Release();
			p = nullptr;
		}
	}

	// Each control starts where its alignment puts the ones made after it: players up to
	// v5.10 stack controls by their position less the margin, not by when they were made.
	// Side by side they heed neither; see RowRest.
	inline void Align(IAIMPUIControl *control, TAIMPUIControlAlignment alignment, int size = 0, RECT margins = {})
	{
		static int made = 0;
		const int start = alignment == ualRight || alignment == ualBottom ? 100000 - ++made : ++made;
		TAIMPUIControlPlacement placement = {};
		placement.Alignment = alignment;
		placement.AlignmentMargins = margins;
		const int left = start + margins.left, top = start + margins.top;
		placement.Bounds = {left, top, left + size, top + size};
		control->SetPlacement(placement);
	}

	// A panel that only holds a row of controls; the caller aligns it.
	inline IAIMPUIPanel *CreateRow(IAIMPCore *core, IAIMPServiceUI *svc, IAIMPUIForm *form, IAIMPUIWinControl *parent, const char *name)
	{
		auto *row = CreateControl<IAIMPUIPanel>(core, svc, form, parent, nullptr, name, IID_IAIMPUIPanel);
		if (row)
		{
			row->SetValueAsInt32(AIMPUI_PANEL_PROPID_TRANSPARENT, 1);
			row->SetValueAsInt32(AIMPUI_PANEL_PROPID_BORDERS, 0);
		}
		return row;
	}

	// A label of a set height whose text wraps.
	inline IAIMPUILabel *CreateNote(IAIMPCore *core, IAIMPServiceUI *svc, IAIMPUIForm *form, IAIMPUIWinControl *parent, const char *name,
									int height, RECT margins)
	{
		auto *note = CreateControl<IAIMPUILabel>(core, svc, form, parent, nullptr, name, IID_IAIMPUILabel);
		if (!note)
			return nullptr;
		note->SetValueAsInt32(AIMPUI_LABEL_PROPID_AUTOSIZE, 0);
		note->SetValueAsInt32(AIMPUI_LABEL_PROPID_WORDWRAP, 1);
		Align(note, ualTop, height, margins);
		return note;
	}

	// Where a row goes on after a control aligned to one of its sides. Players up to v5.10
	// line such controls up in an order of their own, so there the rest of the row is a
	// panel holding the next control; later ones keep the row, as v5.30 cuts off what
	// nested panels hold.
	inline IAIMPUIWinControl *RowRest(IAIMPCore *core, IAIMPServiceUI *svc, IAIMPUIForm *form, IAIMPUIWinControl *row,
							   const player::PlayerFeatures &features)
	{
		if (features.Ui.SideAlignmentInOrder)
			return row;
		static int made = 0;
		const std::string name = "pnRest" + std::to_string(made++);
		auto *rest = CreateRow(core, svc, form, row, name.c_str());
		if (!rest)
			return row;
		Align(rest, ualClient);
		// Held by the form.
		rest->Release();
		return rest;
	}

	// A label of a row of links; empty text for the caption of the language files, a null URL for plain text.
	struct LinkLabel
	{
		const char *Name;
		std::string Text;
		const char *Url;
	};

	// A row at the bottom of a page with labels from its right edge to the left, in the order given.
	inline void CreateLinkRow(IAIMPCore *core, IAIMPServiceUI *svc, IAIMPUIForm *form, IAIMPUIWinControl *page,
							  const player::PlayerFeatures &features, const char *name, std::initializer_list<LinkLabel> labels)
	{
		auto *row = CreateRow(core, svc, form, page, name);
		if (!row)
			return;
		Align(row, ualBottom, RowHeight, {RowIndent, GroupGap, 0, 0});

		IAIMPUIWinControl *tail = row;
		for (const LinkLabel &link : labels)
		{
			auto *label = CreateControl<IAIMPUILabel>(core, svc, form, tail, nullptr, link.Name, IID_IAIMPUILabel);
			if (!label)
				continue;
			label->SetValueAsInt32(AIMPUI_LABEL_PROPID_AUTOSIZE, 1);
			label->SetValueAsInt32(AIMPUI_LABEL_PROPID_TEXTALIGNVERT, AIMPUI_ALIGN_CENTER);
			if (!link.Text.empty())
				SetString(core, label, AIMPUI_LABEL_PROPID_TEXT, link.Text);
			if (link.Url)
				SetString(core, label, AIMPUI_LABEL_PROPID_URL, link.Url);
			Align(label, ualRight, 0, {LinkGap, 0, 0, 0});
			label->Release();
			tail = RowRest(core, svc, form, tail, features);
		}
		row->Release();
	}

	inline IAIMPUIGroupBox *CreateGroup(IAIMPCore *core, IAIMPServiceUI *svc, IAIMPUIForm *form, IAIMPUIWinControl *page,
								 IUnknown *events, const char *name, int checkMode, int topGap)
	{
		auto *group = CreateControl<IAIMPUIGroupBox>(core, svc, form, page, events, name, IID_IAIMPUIGroupBox);
		if (!group)
			return nullptr;
		group->SetValueAsInt32(AIMPUI_GROUPBOX_PROPID_CHECKMODE, checkMode);
		group->SetValueAsInt32(AIMPUI_GROUPBOX_PROPID_AUTOSIZE, 1);
		// Players up to v5.11 paint a group in the window's colour unless told, over that of the tab.
		group->SetValueAsInt32(AIMPUI_GROUPBOX_PROPID_TRANSPARENT, 1);
		Align(group, ualTop, 0, {0, topGap, 0, 0});
		return group;
	}

	inline IAIMPUICheckBox *CreateCheckBox(IAIMPCore *core, IAIMPServiceUI *svc, IAIMPUIForm *form,
									IAIMPUIWinControl *parent, IUnknown *events, const char *name)
	{
		auto *check = CreateControl<IAIMPUICheckBox>(core, svc, form, parent, events, name, IID_IAIMPUICheckBox);
		if (check)
			Align(check, ualTop, RowHeight, {RowIndent, RowGap, 0, 0});
		return check;
	}

	inline IAIMPUIEdit *CreateLabeledEdit(IAIMPCore *core, IAIMPServiceUI *svc, IAIMPUIForm *form,
								   IAIMPUIWinControl *parent, IUnknown *events,
								   const char *baseName,
								   std::vector<IAIMPUIControl *> &children,
								   int labelAlign = AIMPUI_ALIGN_NEAR, int bottomGap = 0)
	{
		const std::string rowName = std::string("pn") + baseName;
		auto *row = CreateRow(core, svc, form, parent, rowName.c_str());
		if (!row)
			return nullptr;
		Align(row, ualTop, RowHeight, {RowIndent, RowGap, 0, bottomGap});

		const std::string labelName = std::string("lb") + baseName;
		if (auto *label = CreateControl<IAIMPUILabel>(core, svc, form, row, nullptr, labelName.c_str(), IID_IAIMPUILabel))
		{
			label->SetValueAsInt32(AIMPUI_LABEL_PROPID_AUTOSIZE, 0);
			label->SetValueAsInt32(AIMPUI_LABEL_PROPID_TEXTALIGN, labelAlign);
			label->SetValueAsInt32(AIMPUI_LABEL_PROPID_TEXTALIGNVERT, AIMPUI_ALIGN_CENTER);
			Align(label, ualLeft, LabelWidth, {0, 0, LabelGap, 0});
			children.push_back(label);
		}

		const std::string editName = std::string("ed") + baseName;
		auto *edit = CreateControl<IAIMPUIEdit>(core, svc, form, row, events, editName.c_str(), IID_IAIMPUIEdit);
		if (edit)
		{
			Align(edit, ualClient);
			edit->AddRef();
			children.push_back(edit);
		}
		row->Release();
		return edit;
	}
}
