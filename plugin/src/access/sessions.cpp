#include "sessions.h"

#include <algorithm>
#include <utility>

#include <nlohmann/json.hpp>

#include "randomBytes.h"
#include "sha256.h"

namespace
{
	constexpr std::size_t TokenBytes = 32;
	constexpr std::size_t IdBytes = 8;

	std::string StringOf(const nlohmann::json &entry, const char *name)
	{
		const auto value = entry.find(name);
		return value != entry.end() && value->is_string() ? value->get<std::string>() : std::string();
	}

	std::int64_t TimeOf(const nlohmann::json &entry, const char *name)
	{
		const auto value = entry.find(name);
		return value != entry.end() && value->is_number_integer() ? value->get<std::int64_t>() : 0;
	}
}

Sessions::Sessions(AccessClock now) : FNow(std::move(now)) {}

bool Sessions::Load(const std::string &stored)
{
	std::vector<Entry> entries;
	bool whole = true;
	const nlohmann::json list = stored.empty() ? nlohmann::json::array() : nlohmann::json::parse(stored, nullptr, false);
	if (!list.is_array())
		whole = false;
	else
	{
		for (const nlohmann::json &item : list)
		{
			if (!item.is_object())
			{
				whole = false;
				continue;
			}
			Entry entry;
			Session &session = entry.Session;
			session.Id = StringOf(item, "id");
			entry.TokenHash = StringOf(item, "token");
			const std::optional<DeviceKind> kind = DeviceKindFromText(StringOf(item, "kind"));
			const bool known = std::ranges::any_of(entries, [&](const Entry &other)
												   { return other.Session.Id == session.Id || other.TokenHash == entry.TokenHash; });
			if (session.Id.empty() || entry.TokenHash.empty() || !kind || known)
			{
				whole = false;
				continue;
			}
			session.Name = StringOf(item, "name");
			session.Kind = *kind;
			if (const auto granted = item.find("permissions"); granted != item.end() && granted->is_object())
				for (const PermissionField &field : PermissionFields)
					if (const auto value = granted->find(field.Name); value != granted->end() && value->is_boolean())
						session.Granted.*field.Value = value->get<bool>();
			session.Created = TimeOf(item, "created");
			session.LastUsed = TimeOf(item, "lastUsed");
			session.LastAddress = StringOf(item, "address");
			entries.push_back(std::move(entry));
		}
	}
	std::lock_guard lock(FMutex);
	FEntries = std::move(entries);
	return whole;
}

std::string Sessions::Stored() const
{
	nlohmann::json list = nlohmann::json::array();
	std::lock_guard lock(FMutex);
	for (const Entry &entry : FEntries)
	{
		if (!entry.Confirmed)
			continue;
		const Session &session = entry.Session;
		list.push_back({
			{"id", session.Id},
			{"token", entry.TokenHash},
			{"name", session.Name},
			{"kind", ToText(session.Kind)},
			{"permissions", ToJson(session.Granted)},
			{"created", session.Created},
			{"lastUsed", session.LastUsed},
			{"address", session.LastAddress},
		});
	}
	return list.dump();
}

void Sessions::OnChange(std::function<void()> handler)
{
	std::lock_guard lock(FMutex);
	FOnChange = std::move(handler);
}

void Sessions::Changed()
{
	std::function<void()> handler;
	{
		std::lock_guard lock(FMutex);
		handler = FOnChange;
	}
	if (handler)
		handler();
}

Sessions::Opened Sessions::Open(const std::string &name, DeviceKind kind, const Permissions &granted, const std::string &address)
{
	Opened opened;
	opened.Token = RandomHex(TokenBytes);
	Session &session = opened.Session;
	session.Id = RandomHex(IdBytes);
	session.Name = name;
	session.Kind = kind;
	session.Granted = granted;
	session.Created = session.LastUsed = MillisecondsNow(FNow);
	session.LastAddress = address;
	{
		std::lock_guard lock(FMutex);
		FEntries.push_back({session, Sha256Hex(opened.Token), false});
	}
	Changed();
	return opened;
}

std::optional<Session> Sessions::Use(const std::string &token, const std::string &address)
{
	const std::string hash = Sha256Hex(token);
	const std::int64_t now = MillisecondsNow(FNow);
	Session session;
	bool confirmed = false;
	{
		std::lock_guard lock(FMutex);
		const auto entry = std::ranges::find(FEntries, hash, &Entry::TokenHash);
		if (entry == FEntries.end())
			return std::nullopt;
		entry->Session.LastUsed = now;
		entry->Session.LastAddress = address;
		confirmed = !std::exchange(entry->Confirmed, true);
		session = entry->Session;
	}
	if (confirmed)
		Changed();
	return session;
}

std::optional<std::string> Sessions::Prove(const std::string &tokenId, const std::string &nonce) const
{
	std::string hash;
	{
		std::lock_guard lock(FMutex);
		const auto entry = std::ranges::find_if(FEntries, [&](const Entry &candidate)
												{ return Sha256Hex(candidate.TokenHash) == tokenId; });
		if (entry == FEntries.end())
			return std::nullopt;
		hash = entry->TokenHash;
	}
	return HmacSha256Hex(hash, nonce);
}

void Sessions::DropUnconfirmed()
{
	const std::int64_t oldest = MillisecondsNow(FNow) - std::chrono::duration_cast<std::chrono::milliseconds>(UnconfirmedLifetime).count();
	{
		std::lock_guard lock(FMutex);
		if (std::erase_if(FEntries, [&](const Entry &entry)
						  { return !entry.Confirmed && entry.Session.Created <= oldest; }) == 0)
			return;
	}
	Changed();
}

bool Sessions::Touch(const std::string &id, const std::string &address)
{
	const std::int64_t now = MillisecondsNow(FNow);
	std::lock_guard lock(FMutex);
	Entry *entry = FindEntry(id);
	if (!entry)
		return false;
	entry->Session.LastUsed = now;
	entry->Session.LastAddress = address;
	return true;
}

Sessions::Entry *Sessions::FindEntry(const std::string &id)
{
	const auto entry = std::ranges::find(FEntries, id, [](const Entry &e) -> const std::string &
										 { return e.Session.Id; });
	return entry == FEntries.end() ? nullptr : &*entry;
}

const Sessions::Entry *Sessions::FindEntry(const std::string &id) const
{
	return const_cast<Sessions *>(this)->FindEntry(id);
}

bool Sessions::Has(const std::string &id) const
{
	std::lock_guard lock(FMutex);
	return FindEntry(id) != nullptr;
}

std::optional<Session> Sessions::Find(const std::string &id) const
{
	std::lock_guard lock(FMutex);
	const Entry *entry = FindEntry(id);
	return entry ? std::optional<Session>(entry->Session) : std::nullopt;
}

std::vector<Session> Sessions::List() const
{
	std::vector<Session> sessions;
	std::lock_guard lock(FMutex);
	for (const Entry &entry : FEntries)
		sessions.push_back(entry.Session);
	return sessions;
}

bool Sessions::AnyManager() const
{
	std::lock_guard lock(FMutex);
	return std::ranges::any_of(FEntries, [](const Entry &entry)
							   { return entry.Session.Granted.ManageConnections; });
}

bool Sessions::SetPermissions(const std::string &id, const Permissions &granted)
{
	{
		std::lock_guard lock(FMutex);
		Entry *entry = FindEntry(id);
		if (!entry)
			return false;
		if (entry->Session.Granted == granted)
			return true;
		entry->Session.Granted = granted;
	}
	Changed();
	return true;
}

bool Sessions::Rename(const std::string &id, const std::string &name)
{
	const std::string fit = DeviceName(name);
	if (fit.empty())
		return false;
	{
		std::lock_guard lock(FMutex);
		Entry *entry = FindEntry(id);
		if (!entry)
			return false;
		if (entry->Session.Name == fit)
			return true;
		entry->Session.Name = fit;
	}
	Changed();
	return true;
}

bool Sessions::Close(const std::string &id)
{
	{
		std::lock_guard lock(FMutex);
		if (std::erase_if(FEntries, [&](const Entry &entry)
						  { return entry.Session.Id == id; }) == 0)
			return false;
	}
	Changed();
	return true;
}

void Sessions::CloseAll()
{
	{
		std::lock_guard lock(FMutex);
		if (FEntries.empty())
			return;
		FEntries.clear();
	}
	Changed();
}
