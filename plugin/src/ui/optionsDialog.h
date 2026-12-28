#pragma once

#include <string>

#include "apiCore.h"
#include "apiGUI.h"

namespace player
{
	struct PlayerFeatures;
}

// The windows the options page opens over itself: modal, on the player's thread. Its own are in the player's look,
// in the middle of the page; its messages and questions are the player's message dialog, which sizes itself to its
// text and has the buttons of the player, in its order.
namespace optionsUi
{
	constexpr int DialogWidth = 440;
	constexpr int DialogPadding = 12;

	// A window of `name` with `caption`, closed by Escape; null where the player made none.
	IAIMPUIForm *CreateDialogForm(IAIMPCore *core, IAIMPServiceUI *svc, IAIMPUIForm *owner, const char *name,
								  const std::string &caption);

	// The row of the buttons under what is above it: the action, which Enter presses, and Cancel at the right edge.
	// Returns the height it takes, the padding under it included.
	int AddDialogButtons(IAIMPCore *core, IAIMPServiceUI *svc, IAIMPUIForm *form, const player::PlayerFeatures &features,
						 const char *name, const std::string &action);

	// Shows `form`, `height` high, in the middle of `owner` until it is closed; whether its action closed it.
	bool ShowDialog(IAIMPUIForm *form, IAIMPUIForm *owner, int height, const player::PlayerFeatures &features);

	// Tells `text` in a message of `caption` with OK alone.
	void Tell(IAIMPCore *core, IAIMPUIForm *owner, const std::string &caption, const std::string &text);

	// Asks `question` in a message of `caption` with Yes and No; whether Yes was chosen. No is pressed by Enter, as
	// what is asked about cannot be undone.
	bool Ask(IAIMPCore *core, IAIMPUIForm *owner, const std::string &caption, const std::string &question);
}
