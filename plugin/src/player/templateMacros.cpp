#include "templateMacros.h"

#include <algorithm>
#include <stdexcept>

#include "apiCore.h"
#include "apiFileManager.h"
#include "aimpHelper.h"
#include "playerFeatures.h"

namespace
{
	// The section of the player's language file with the names of the categories, by their numbers.
	const char CategoriesSection[] = "Templates.Categories\\";

	void WINAPI TakeMacro(IAIMPString *name, IAIMPString *description, INT32 groupId, IUnknown *, void *userData)
	{
		auto &menu = *static_cast<std::vector<player::MacroCategory> *>(userData);
		auto category = std::find_if(menu.begin(), menu.end(), [groupId](const player::MacroCategory &listed)
									 { return listed.Number == groupId; });
		if (category == menu.end())
			category = menu.insert(menu.end(), {groupId, {}, {}});
		category->Macros.push_back({IAIMPStringToString(name), IAIMPStringToString(description)});
	}

	std::vector<player::MacroCategory> ListedMacros(IAIMPCore *core)
	{
		IAIMPServiceFileInfoFormatterUtils2 *utils = AcquireService<IAIMPServiceFileInfoFormatterUtils2>(core, IID_IAIMPServiceFileInfoFormatterUtils2);
		if (!utils)
			throw std::runtime_error("The player has no list of the macros of templates");
		std::vector<player::MacroCategory> menu;
		const HRESULT result = utils->GetMacros(AIMP_FILEINFO_FORMATTER_ID_BASIC, &menu, &TakeMacro);
		utils->Release();
		if (Failed(result))
			throw std::runtime_error("The player did not list the macros of templates");
		return menu;
	}
}

std::vector<player::MacroCategory> player::TemplateMacros(IAIMPCore *core, const PlayerFeatures &features)
{
	if (!features.Templates.Macros)
		return {};
	std::vector<MacroCategory> menu = ListedMacros(core);
	for (MacroCategory &category : menu)
		category.Title = Localize(core, CategoriesSection + std::to_string(category.Number), {});
	return menu;
}
