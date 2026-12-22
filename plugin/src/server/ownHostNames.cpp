#include "ownHostNames.h"

#include <algorithm>
#include <future>
#include <system_error>

#include <httplib.h>

#include "joinPumpingMessages.h"

namespace
{
	std::string Lower(const std::string &text) { return httplib::detail::case_ignore::to_lower(text); }
}

OwnHostNames::OwnHostNames(LookUp lookUp, std::function<std::string()> computerName, Clock now)
	: FLookUp(std::move(lookUp)), FComputerName(std::move(computerName)), FNow(std::move(now))
{
	FThread = std::thread([this]
						  { Run(); });
}

OwnHostNames::~OwnHostNames()
{
	{
		std::lock_guard lock(FMutex);
		FStop.request_stop();
	}
	FChanged.notify_all();
	JoinPumpingMessages(FThread);
}

void OwnHostNames::Update(const std::vector<NetworkAddress> &addresses)
{
	std::lock_guard lock(FMutex);
	const bool same = std::ranges::equal(addresses, FAddresses, {}, &NetworkAddress::Address, &NetworkAddress::Address);
	FAddresses = addresses;
	if (!FAsked || !same)
		RequestAsk();
}

bool OwnHostNames::Contains(const std::string &name)
{
	if (IsComputerName(name))
		return true;
	std::unique_lock lock(FMutex);
	if (IsGiven(name))
		return true;
	if (!IsAsking() && (!FAsked || FNow() - FLastAsked >= AskAgainInterval))
		RequestAsk();
	FChanged.wait_for(lock, AnswerWait, [this]
					  { return FStop.stop_requested() || !IsAsking(); });
	return IsGiven(name);
}

std::vector<std::string> OwnHostNames::NamesOf(const std::string &address)
{
	std::lock_guard lock(FMutex);
	const auto given = FNames.find(address);
	return given == FNames.end() ? std::vector<std::string>() : std::vector<std::string>(given->second.begin(), given->second.end());
}

void OwnHostNames::OnChange(std::function<void()> handler)
{
	std::lock_guard lock(FMutex);
	FOnChange = std::move(handler);
}

bool OwnHostNames::IsGiven(const std::string &name) const
{
	return std::ranges::any_of(FNames, [&](const auto &given)
							   { return given.second.contains(name); });
}

// The names of the addresses the name servers have answered about.
OwnHostNames::NamesByAddress OwnHostNames::Ask(const std::vector<NetworkAddress> &addresses) const
{
	NamesByAddress answered;
	try
	{
		std::vector<std::pair<std::string, std::future<std::optional<std::vector<std::string>>>>> asked;
		for (const NetworkAddress &address : addresses)
			if (!address.IsLoopback)
				asked.emplace_back(address.Address, std::async(std::launch::async, FLookUp, address.Address, FStop.get_token()));
		for (auto &[address, answer] : asked)
			if (const std::optional<std::vector<std::string>> found = answer.get())
			{
				std::set<std::string> &names = answered[address];
				for (const std::string &item : *found)
				{
					std::string name = Lower(item);
					if (!name.empty() && name.back() == '.')
						name.pop_back();
					if (!name.empty())
						names.insert(std::move(name));
				}
			}
	}
	catch (const std::system_error &)
	{
		// No thread or descriptor left to ask with. Thrown further it would end the player; it is no answer.
	}
	return answered;
}

// Windows gives its name without the domain; Linux may give it with one.
bool OwnHostNames::IsComputerName(const std::string &name) const
{
	const std::string computer = Lower(ToAsciiHostName(FComputerName()));
	if (computer.empty())
		return false;
	const std::string shortName = computer.substr(0, computer.find('.'));
	return name == computer || name == shortName || name == shortName + ".local";
}

void OwnHostNames::RequestAsk()
{
	FAskRequested = true;
	FAsked = true;
	FLastAsked = FNow();
	FChanged.notify_all();
}

void OwnHostNames::Run()
{
	std::unique_lock lock(FMutex);
	while (true)
	{
		FChanged.wait(lock, [this]
					  { return FStop.stop_requested() || FAskRequested; });
		if (FStop.stop_requested())
			break;
		FAskRequested = false;
		FAsking = true;
		const std::vector<NetworkAddress> addresses = FAddresses;
		lock.unlock();

		NamesByAddress answered = Ask(addresses);

		lock.lock();
		const NamesByAddress before = FNames;
		std::erase_if(FNames, [&](const auto &given)
					  { return std::ranges::find(addresses, given.first, &NetworkAddress::Address) == addresses.end(); });
		for (auto &[address, names] : answered)
			FNames.insert_or_assign(address, std::move(names));
		FAsking = false;
		FChanged.notify_all();
		if (FNames != before && FOnChange)
		{
			const std::function<void()> changed = FOnChange;
			lock.unlock();
			changed();
			lock.lock();
		}
	}
}
