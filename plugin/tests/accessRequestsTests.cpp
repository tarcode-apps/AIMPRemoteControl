// AccessRequests: the list of devices asking to be let in: its limit, who is pushed out of it, how long a request
// lives and what its device learns. With the names the devices call themselves by.
#include "access/accessRequests.h"

#include <chrono>
#include <string>
#include <vector>

#include "check.h"

namespace
{
	std::vector<std::string> Names(const std::vector<AccessRequest> &rows)
	{
		std::vector<std::string> names;
		for (const AccessRequest &row : rows)
			names.push_back(row.Name);
		return names;
	}

	// The rows that wait for an answer.
	std::vector<std::string> Waiting(const std::vector<AccessRequest> &rows)
	{
		std::vector<std::string> names;
		for (const AccessRequest &row : rows)
			if (!row.Allowed)
				names.push_back(row.Name);
		return names;
	}
}

int main()
{
	std::chrono::system_clock::time_point now{std::chrono::hours(500000)};
	const auto clock = [&]
	{ return now; };
	using State = AccessRequests::State;

	{
		AccessRequests requests(clock);
		int changes = 0;
		requests.OnChange([&]
						  { ++changes; });

		const AccessRequests::Made phone = requests.Make("Phone", DeviceKind::App, "192.168.1.5");
		Check("a request has a secret of 32 bytes and another number for its row", phone.Secret.size() == 64 && phone.Request.Id != phone.Secret);
		Check("its row is listed", Names(requests.Rows()) == std::vector<std::string>{"Phone"} && changes == 1);
		Check("as one sent to the player itself", requests.Rows().front().Host.empty());
		Check("the device learns that it waits", requests.Ask(phone.Secret) && requests.Ask(phone.Secret)->State == State::Pending);
		Check("the row's number tells nothing", !requests.Ask(phone.Request.Id));
		Check("neither does the secret allow", !requests.Allow(phone.Secret, {}));

		Permissions upload;
		upload.UploadTracks = true;
		Check("a request is allowed by its row's number", requests.Allow(phone.Request.Id, upload, "My phone") && changes == 2);
		const std::vector<AccessRequest> allowedRows = requests.Rows();
		Check("its row stays until the device comes, with the name it was given",
			  allowedRows.size() == 1 && allowedRows.front().Allowed && allowedRows.front().Name == "My phone");
		Check("once", !requests.Allow(phone.Request.Id, upload) && !requests.Decline(phone.Request.Id) && changes == 2);
		const std::optional<AccessRequests::Answer> allowed = requests.Ask(phone.Secret);
		Check("the device learns what it was given", allowed && allowed->State == State::Allowed && allowed->Granted == upload &&
														  allowed->Request.Name == "My phone" && allowed->Request.Kind == DeviceKind::App);
		Check("and the row leaves the list", requests.Rows().empty() && changes == 3);
		Check("once too", !requests.Ask(phone.Secret) && changes == 3);

		const AccessRequests::Made guest = requests.Make("Guest", DeviceKind::Browser, "192.168.1.7", "music.example.com");
		Check("a request made through another site names it", requests.Rows().front().Host == "music.example.com" &&
																  requests.Ask(guest.Secret)->Request.Host == "music.example.com");
		Check("a request is declined", requests.Decline(guest.Request.Id) && requests.Rows().empty());
		const std::optional<AccessRequests::Answer> declined = requests.Ask(guest.Secret);
		Check("and its device learns so", declined && declined->State == State::Declined);
		const AccessRequests::Made repeated = requests.Make("Guest", DeviceKind::Browser, "192.168.1.7");
		Check("it may ask again at once", Names(requests.Rows()) == std::vector<std::string>{"Guest"});

		changes = 0;
		Check("a device withdraws its request", requests.Withdraw(repeated.Secret) && requests.Rows().empty() && changes == 1);
		Check("which is gone then", !requests.Withdraw(repeated.Secret) && !requests.Ask(repeated.Secret) && changes == 1);
	}

	{
		AccessRequests requests(clock);
		const AccessRequests::Made early = requests.Make("Early", DeviceKind::Browser, "192.168.1.5");
		now += std::chrono::minutes(4);
		const AccessRequests::Made late = requests.Make("Late", DeviceKind::Browser, "192.168.1.6");
		requests.Allow(late.Request.Id, {});
		now += std::chrono::minutes(6) - std::chrono::seconds(1);
		Check("a request lives ten minutes", Waiting(requests.Rows()) == std::vector<std::string>{"Early"});
		now += std::chrono::seconds(1);
		Check("and no longer", Waiting(requests.Rows()).empty() && !requests.Ask(early.Secret) && !requests.Allow(early.Request.Id, {}));
		Check("an allowed one is shown as long as its answer waits", Names(requests.Rows()) == std::vector<std::string>{"Late"});
		Check("an answer waits for its device as long", requests.Ask(late.Secret).has_value());
		const AccessRequests::Made answered = requests.Make("Answered", DeviceKind::Browser, "192.168.1.6");
		requests.Decline(answered.Request.Id);
		now += std::chrono::minutes(10);
		Check("and no longer either", !requests.Ask(answered.Secret));

		int changes = 0;
		requests.OnChange([&]
						  { ++changes; });
		const AccessRequests::Made slow = requests.Make("Slow", DeviceKind::Browser, "192.168.1.5");
		now += std::chrono::minutes(10) - std::chrono::seconds(2);
		requests.Allow(slow.Request.Id, {});
		now += std::chrono::seconds(5);
		const std::optional<AccessRequests::Answer> told = requests.Ask(slow.Secret);
		Check("an answer given at the last moment still reaches its device", told && told->State == State::Allowed);

		changes = 0;
		requests.Make("Forgotten", DeviceKind::Browser, "192.168.1.5");
		now += std::chrono::minutes(10);
		Check("a request that grew too old is told of when the list is next looked at", requests.Rows().empty() && changes == 2);
		Check("once", requests.Rows().empty() && changes == 2);

		changes = 0;
		const AccessRequests::Made unclaimed = requests.Make("Unclaimed", DeviceKind::Browser, "192.168.1.5");
		requests.Allow(unclaimed.Request.Id, {});
		now += std::chrono::minutes(10);
		Check("so is an allowed one whose device never came", requests.Rows().empty() && changes == 3);
		const AccessRequests::Made withdrawn = requests.Make("Withdrawn", DeviceKind::Browser, "192.168.1.5");
		requests.Allow(withdrawn.Request.Id, {});
		changes = 0;
		Check("and an allowed one its device withdraws", requests.Withdraw(withdrawn.Secret) && requests.Rows().empty() && changes == 1);
	}

	{
		AccessRequests requests(clock);
		std::vector<AccessRequests::Made> flood;
		for (int i = 1; i <= 7; ++i)
		{
			flood.push_back(requests.Make("Flood " + std::to_string(i), DeviceKind::Browser, "192.168.1.66"));
			now += std::chrono::seconds(1);
		}
		const AccessRequests::Made phone = requests.Make("Phone", DeviceKind::App, "192.168.1.5");
		Check("the list takes eight rows", requests.Rows().size() == AccessRequests::MaxPending);
		const AccessRequests::Made laptop = requests.Make("Laptop", DeviceKind::Browser, "192.168.1.6");
		Check("a ninth one pushes out the oldest row of the address with the most",
			  Names(requests.Rows()) == std::vector<std::string>{"Flood 2", "Flood 3", "Flood 4", "Flood 5", "Flood 6", "Flood 7", "Phone", "Laptop"});
		Check("whose device is told that its request is gone", !requests.Ask(flood[0].Secret));
		requests.Make("Flood 8", DeviceKind::Browser, "192.168.1.66");
		requests.Make("Flood 9", DeviceKind::Browser, "192.168.1.66");
		Check("an address that floods pushes out its own rows",
			  Names(requests.Rows()) == std::vector<std::string>{"Flood 4", "Flood 5", "Flood 6", "Flood 7", "Phone", "Laptop", "Flood 8", "Flood 9"});
		Check("the others keep waiting", requests.Ask(phone.Secret) && requests.Ask(laptop.Secret));
	}

	{
		AccessRequests requests(clock);
		for (int i = 1; i <= 8; ++i)
			requests.Make("Flood " + std::to_string(i), DeviceKind::Browser, "192.168.1.66");
		requests.Make("Phone", DeviceKind::App, "192.168.1.5");
		const std::vector<std::string> names = Names(requests.Rows());
		Check("one address cannot hold the whole list", names.size() == 8 && names.front() == "Flood 2" && names.back() == "Phone");
	}

	{
		AccessRequests requests(clock);
		for (int i = 1; i <= 4; ++i)
		{
			requests.Make("First " + std::to_string(i), DeviceKind::Browser, "192.168.1.5");
			requests.Make("Second " + std::to_string(i), DeviceKind::Browser, "192.168.1.6");
		}
		requests.Make("Third", DeviceKind::Browser, "192.168.1.7");
		Check("of addresses with as many rows, the one that asked first gives way", Names(requests.Rows()).front() == "Second 1");
		const std::vector<AccessRequest> rows = requests.Rows();
		for (int i = 0; i < 6; ++i)
			requests.Allow(rows[static_cast<std::size_t>(i)].Id, {});
		for (int i = 1; i <= 8; ++i)
			requests.Make("More " + std::to_string(i), DeviceKind::Browser, "192.168.1.8");
		Check("answers that wait for their devices take no places of the requests", Waiting(requests.Rows()).size() == AccessRequests::MaxPending &&
																					  requests.Rows().size() == AccessRequests::MaxPending + 6);
		requests.Clear();
		Check("the list is cleared at once", requests.Rows().empty());
	}

	{
		AccessRequests requests(clock);
		const AccessRequests::Made early = requests.Make("Early", DeviceKind::Browser, "192.168.1.5");
		const AccessRequests::Made kept = requests.Make("Kept", DeviceKind::Browser, "192.168.1.6");
		requests.Allow(kept.Request.Id, {});
		for (std::size_t i = 0; i < AccessRequests::MaxAnswered; ++i)
		{
			now += std::chrono::seconds(1);
			requests.Decline(requests.Make("Declined", DeviceKind::Browser, "192.168.1.7").Request.Id);
		}
		requests.Allow(early.Request.Id, {});
		const std::optional<AccessRequests::Answer> answer = requests.Ask(early.Secret);
		Check("an answer beyond the cap pushes out another, not itself", answer && answer->State == AccessRequests::State::Allowed);
		Check("and a declined one before an allowed one", requests.Ask(kept.Secret).has_value());
	}

	Check("a device's name is taken as it is", DeviceName("Chrome on Windows") == "Chrome on Windows");
	Check("without the spaces around it", DeviceName("  Phone \t") == "Phone");
	Check("in one line", DeviceName("Phone\r\nAllow me") == "Phone  Allow me");
	Check("cut to its limit", DeviceName(std::string(300, 'a')).size() == MaxDeviceNameBytes);
	// 200 two-byte letters, the limit being 256 bytes.
	std::string cyrillic;
	for (int i = 0; i < 200; ++i)
		cyrillic += "\xD0\x96";
	Check("between characters", DeviceName("a" + cyrillic).size() == MaxDeviceNameBytes - 1);
	Check("a name of spaces is none", DeviceName(" \n ").empty() && DeviceName("").empty());
	// A zero width space, a right-to-left override, a no-break space and a control character of the second set.
	Check("what shows nothing is left out", DeviceName("Pho\xE2\x80\x8Bne\xE2\x80\xAE") == "Phone" && DeviceName("\xE2\x80\x8B").empty());
	Check("and what shows a space is one", DeviceName("My\xC2\xA0phone\xC2\x85") == "My phone");
	Check("other letters are kept", DeviceName("\xD0\x96\xF0\x9F\x93\xB1") == "\xD0\x96\xF0\x9F\x93\xB1");
	Check("a name of a site is kept to the length a name of the DNS may have",
		  OneLine(std::string(300, 'a'), MaxHostNameBytes).size() == 253 && OneLine("music.example.com", MaxHostNameBytes) == "music.example.com");

	Check("device kinds have names", DeviceKindFromText("browser") == DeviceKind::Browser && DeviceKindFromText("app") == DeviceKind::App);
	Check("and only these", !DeviceKindFromText("Browser") && !DeviceKindFromText(""));
	return Finish();
}
