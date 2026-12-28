#pragma once

#include <chrono>
#include <condition_variable>
#include <functional>
#include <map>
#include <mutex>
#include <optional>
#include <set>
#include <stop_token>
#include <string>
#include <thread>
#include <vector>

#include "networkInterfaces.h"
#include "reverseDns.h"

// The names a request may reach this computer by: its own, alone and in mDNS, and the ones the name servers give its
// addresses (their PTR records), such as a name set on the router. Another site cannot put its own name there. The
// name servers are asked on threads of its own: an answer may take seconds.
class OwnHostNames
{
public:
	// The names the name servers give an address; nullopt when they gave no answer, which leaves the address the names
	// it had. A stop request ends the look-up: the names are of no use any more.
	using LookUp = std::function<std::optional<std::vector<std::string>>(const std::string &address, std::stop_token stop)>;
	using Clock = std::function<std::chrono::steady_clock::time_point()>;

	// How often a request by an unknown name has the name servers asked again, for a record made since.
	static constexpr std::chrono::seconds AskAgainInterval{30};
	// How long such a request waits for their answer.
	static constexpr std::chrono::seconds AnswerWait{2};

	explicit OwnHostNames(LookUp lookUp = LookUpPtrNames, std::function<std::string()> computerName = HostName,
						  Clock now = std::chrono::steady_clock::now);
	~OwnHostNames();

	// The addresses the computer has now; their names are asked for when the addresses have changed.
	void Update(const std::vector<NetworkAddress> &addresses);

	// Whether `name`, in lower case, is one of the computer's.
	bool Contains(const std::string &name);

	// The names the name servers gave `address`, in lower case and in order; none for an address not asked about.
	std::vector<std::string> NamesOf(const std::string &address);
	// After the names of an address changed. Called on a thread of its own.
	void OnChange(std::function<void()> handler);

private:
	using NamesByAddress = std::map<std::string, std::set<std::string>>;

	bool IsComputerName(const std::string &name) const;
	bool IsGiven(const std::string &name) const;
	NamesByAddress Ask(const std::vector<NetworkAddress> &addresses) const;
	bool IsAsking() const { return FAskRequested || FAsking; }
	void RequestAsk();
	void Run();

	LookUp FLookUp;
	std::function<std::string()> FComputerName;
	Clock FNow;

	std::mutex FMutex;
	std::condition_variable FChanged;
	std::vector<NetworkAddress> FAddresses;
	NamesByAddress FNames;
	std::function<void()> FOnChange;
	bool FAskRequested = false;
	bool FAsking = false;
	bool FAsked = false;
	std::stop_source FStop;
	std::chrono::steady_clock::time_point FLastAsked;
	std::thread FThread;
};
