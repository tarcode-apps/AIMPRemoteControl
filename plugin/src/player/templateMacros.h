#pragma once

#include <string>
#include <vector>

class IAIMPCore;

namespace player
{
	struct PlayerFeatures;

	struct Macro
	{
		// As a template takes it, with its arguments.
		std::string Text;
		// What the player's menu writes after the macro on its line.
		std::string Description;
	};

	struct MacroCategory
	{
		// The player's own number of the category, which its language keeps the name under.
		int Number = 0;
		std::string Title;
		std::vector<Macro> Macros;
	};

	// The macros a template of a playlist may use, as the player lists them, by its categories
	// in its order, in the words of its language; the title is empty where the language has
	// none. A player that cannot list them (Templates.Macros) has none.
	std::vector<MacroCategory> TemplateMacros(IAIMPCore *core, const PlayerFeatures &features);
}
