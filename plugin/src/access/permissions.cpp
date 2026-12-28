#include "permissions.h"

#include <algorithm>
#include <iterator>

Permissions Permissions::All()
{
	Permissions all;
	for (const PermissionField &field : PermissionFields)
		all.*field.Value = true;
	return all;
}

nlohmann::json ToJson(const Permissions &permissions)
{
	nlohmann::json json = nlohmann::json::object();
	for (const PermissionField &field : PermissionFields)
		json[field.Name] = permissions.*field.Value;
	return json;
}

std::optional<Permissions> PermissionsFromJson(const nlohmann::json &json)
{
	if (!json.is_object() || json.size() != std::size(PermissionFields))
		return std::nullopt;
	Permissions permissions;
	for (const PermissionField &field : PermissionFields)
	{
		const auto value = json.find(field.Name);
		if (value == json.end() || !value->is_boolean())
			return std::nullopt;
		permissions.*field.Value = value->get<bool>();
	}
	return permissions;
}

bool GivesBeyond(const Permissions &wanted, const Permissions &before, const Permissions &held)
{
	return std::ranges::any_of(PermissionFields, [&](const PermissionField &field)
							   { return wanted.*field.Value && !(before.*field.Value) && !(held.*field.Value); });
}
