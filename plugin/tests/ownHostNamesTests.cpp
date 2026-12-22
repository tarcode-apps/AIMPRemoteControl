// OwnHostNames: the names a request may reach the computer by, and when the name servers are asked again.
#include "server/ownHostNames.h"

#include <atomic>
#include <chrono>
#include <map>
#include <mutex>
#include <optional>
#include <string>
#include <system_error>
#include <thread>
#include <vector>

#include "check.h"

int main()
{
	std::chrono::steady_clock::time_point now{std::chrono::hours(1)};
	// The addresses are asked about at once, each on a thread of its own.
	std::mutex asking;
	int lookUps = 0;
	std::vector<std::string> askedFor;
	std::map<std::string, std::optional<std::vector<std::string>>> answers;
	answers["192.168.10.240"] = std::vector<std::string>{"Test.Admin.LAN."};
	std::string computer = "VM-WIN-10";
	bool outOfThreads = false;
	OwnHostNames names(
		[&](const std::string &address, std::stop_token)
		{
			std::lock_guard lock(asking);
			++lookUps;
			askedFor.push_back(address);
			if (outOfThreads)
				throw std::system_error(std::make_error_code(std::errc::resource_unavailable_try_again));
			return answers[address];
		},
		[&] { return computer; }, [&] { return now; });
	// Told on the thread that asks, after the waiting requests: the tests wait a moment for it.
	std::atomic<int> changes = 0;
	names.OnChange([&] { ++changes; });
	const auto changedTimes = [&](int count)
	{
		for (int i = 0; i < 100 && changes < count; ++i)
			std::this_thread::sleep_for(std::chrono::milliseconds(10));
		return changes == count;
	};

	Check("the computer's name in lower case", names.Contains("vm-win-10"));
	Check("the computer's name in mDNS", names.Contains("vm-win-10.local"));
	Check("its own names ask no name server", lookUps == 0);

	NetworkAddress address;
	address.Address = "192.168.10.240";
	names.Update({address});
	// The name servers are asked on another thread; a name not known yet waits for their answer.
	Check("a name the router gives, in lower case and without its dot", names.Contains("test.admin.lan"));
	Check("an update asks the name servers", lookUps == 1);
	Check("the names of the address", names.NamesOf("192.168.10.240") == std::vector<std::string>{"test.admin.lan"});
	Check("of another none", names.NamesOf("192.168.10.241").empty());
	Check("the change is told", changedTimes(1));
	Check("about the addresses it is given", askedFor == std::vector<std::string>{"192.168.10.240"});
	Check("a known name asks no name server", lookUps == 1);
	names.Update({address});
	Check("the same addresses again ask no name server", !names.Contains("nothing.lan") && lookUps == 1);

	Check("the computer's name under the router's domain is no name of it", !names.Contains("vm-win-10.admin.lan"));
	Check("an unknown name right after an update asks no name server", lookUps == 1);

	now += OwnHostNames::AskAgainInterval;
	answers["192.168.10.240"] = std::vector<std::string>{"test.admin.lan", "music.admin.lan"};
	Check("a name made on the router since is found", names.Contains("music.admin.lan"));
	Check("by asking the name servers again", lookUps == 2);
	Check("another site's name", !names.Contains("evil.example"));
	Check("which does not ask again so soon", lookUps == 2);
	Check("the names in order", names.NamesOf("192.168.10.240") == std::vector<std::string>{"music.admin.lan", "test.admin.lan"});
	Check("the second change is told", changedTimes(2));

	now += OwnHostNames::AskAgainInterval;
	answers["192.168.10.240"] = std::vector<std::string>{"music.admin.lan"};
	Check("still not one after asking again", !names.Contains("evil.example"));
	Check("a name the router no longer gives is dropped", !names.Contains("test.admin.lan"));

	now += OwnHostNames::AskAgainInterval;
	outOfThreads = true;
	Check("a look-up the system has no means for", !names.Contains("evil.example") && lookUps == 4);
	Check("leaves the names as they were", names.Contains("music.admin.lan"));
	outOfThreads = false;

	now += OwnHostNames::AskAgainInterval;
	answers["192.168.10.240"] = std::nullopt;
	Check("name servers that do not answer are asked", !names.Contains("evil.example") && lookUps == 5);
	Check("and leave the address the names it had", names.Contains("music.admin.lan"));
	Check("which is no change", changedTimes(3) && changes == 3);

	NetworkAddress tunnel;
	tunnel.Address = "10.8.0.2";
	answers["10.8.0.2"] = std::vector<std::string>{"mypc.vpn.example"};
	NetworkAddress loopback;
	loopback.Address = "127.0.0.1";
	loopback.IsLoopback = true;
	names.Update({address, tunnel, loopback});
	Check("a name of another address", names.Contains("mypc.vpn.example"));
	Check("the loopback address is not asked about", lookUps == 7);
	Check("the address with no answer still has its names", names.Contains("music.admin.lan"));

	names.Update({tunnel});
	// A name not known waits for the answer; until then the names are the old ones.
	Check("the names of an address the computer has no more are dropped", !names.Contains("nothing.lan") && !names.Contains("music.admin.lan"));
	Check("the other address keeps its own", names.Contains("mypc.vpn.example"));

	computer = "mypc.example.lan";
	Check("a computer's name given with its domain", names.Contains("mypc.example.lan"));
	Check("and without it", names.Contains("mypc"));
	Check("and in mDNS", names.Contains("mypc.local"));
	Check("the old name of a renamed computer", !names.Contains("vm-win-10"));

#ifdef _WIN32
	// A browser names such a computer in Punycode.
	computer = reinterpret_cast<const char *>(u8"МойПК");
	Check("a computer's name beyond ASCII", names.Contains("xn--i1aceig"));
	Check("and in mDNS", names.Contains("xn--i1aceig.local"));
#endif

	OwnHostNames unnamed([](const std::string &, std::stop_token) { return std::optional<std::vector<std::string>>(); }, [] { return std::string(); },
						 [&] { return now; });
	Check("no name when the computer's is not known", !unnamed.Contains("local") && !unnamed.Contains(""));
	return Finish();
}
