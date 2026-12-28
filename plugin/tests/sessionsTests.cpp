// Sessions: the devices that were let in, what the profile keeps of them, and when a token stops opening the door.
#include "access/sessions.h"

#include <chrono>
#include <string>

#include "check.h"
#include "sha256.h"

int main()
{
	std::chrono::system_clock::time_point now{std::chrono::hours(500000)};
	const auto clock = [&]
	{ return now; };
	const auto ms = [](std::chrono::system_clock::time_point time)
	{ return std::chrono::duration_cast<std::chrono::milliseconds>(time.time_since_epoch()).count(); };

	Sessions sessions(clock);
	int changes = 0;
	sessions.OnChange([&]
					  { ++changes; });

	Permissions upload;
	upload.UploadTracks = true;
	const Sessions::Opened phone = sessions.Open("Телефон", DeviceKind::App, upload, "192.168.1.5");
	Check("an opened session has a token of 32 bytes", phone.Token.size() == 64);
	Check("and is told as opened", changes == 1);
	Check("its start is the time of its opening", phone.Session.Created == ms(now) && phone.Session.LastUsed == ms(now));

	now += std::chrono::minutes(5);
	const std::optional<Session> used = sessions.Use(phone.Token, "192.168.1.9");
	Check("its token names it", used && used->Id == phone.Session.Id && used->Name == "Телефон" && used->Kind == DeviceKind::App);
	Check("with what it was given", used && used->Granted == upload);
	Check("a use is remembered: when and where from", used && used->LastUsed == ms(now) && used->LastAddress == "192.168.1.9");
	Check("the first one makes the session one to keep, a change to save", changes == 2);
	sessions.Use(phone.Token, "192.168.1.9");
	Check("a later one is no change to save", changes == 2);
	Check("another token names none", !sessions.Use(std::string(64, '0'), "192.168.1.9"));
	Check("neither does the session's open number", !sessions.Use(phone.Session.Id, "192.168.1.9"));
	Check("no session manages connections yet", !sessions.AnyManager());

	const std::string nonce = "000102030405060708090a0b0c0d0e0f";
	{
		const std::string kept = Sha256Hex(phone.Token);
		Check("the player proves that it has the session of a token, by what it keeps of the token",
			  sessions.Prove(Sha256Hex(kept), nonce) == HmacSha256Hex(kept, nonce));
		Check("what it keeps names no session, nor does the token", !sessions.Prove(kept, nonce) && !sessions.Prove(phone.Token, nonce));
		Check("and a token it gave nobody has none", !sessions.Prove(Sha256Hex(Sha256Hex(std::string(64, '0'))), nonce));
	}

	const std::string stored = sessions.Stored();
	Check("the stored list holds no token", stored.find(phone.Token) == std::string::npos);
	Sessions loaded(clock);
	Check("the stored list is read whole", loaded.Load(stored));
	Check("no list is a whole one too", Sessions(clock).Load("") && Sessions(clock).Load("[]"));
	const std::optional<Session> again = loaded.Use(phone.Token, "192.168.1.5");
	Check("a loaded list knows the token", again && again->Id == phone.Session.Id && again->Name == "Телефон");
	Check("and all of the session", again && again->Granted == upload && again->Kind == DeviceKind::App && again->Created == phone.Session.Created);

	Permissions manager = upload;
	manager.ManageConnections = true;
	Check("permissions change", sessions.SetPermissions(phone.Session.Id, manager) && sessions.Find(phone.Session.Id)->Granted == manager);
	Check("which is a change to save", changes == 3);
	Check("the same ones are none", sessions.SetPermissions(phone.Session.Id, manager) && changes == 3);
	Check("now a session manages connections", sessions.AnyManager());
	Check("no permissions for a session that is not there", !sessions.SetPermissions("0000", manager));

	const Sessions::Opened browser = sessions.Open("Chrome", DeviceKind::Browser, {}, "192.168.1.7");
	Check("sessions are listed oldest first", sessions.List().size() == 2 && sessions.List().front().Id == phone.Session.Id);
	Check("tokens and numbers differ", browser.Token != phone.Token && browser.Session.Id != phone.Session.Id);

	changes = 0;
	Check("a session closes", sessions.Close(phone.Session.Id) && changes == 1);
	Check("once", !sessions.Close(phone.Session.Id) && changes == 1);
	Check("its token opens nothing after that", !sessions.Use(phone.Token, "192.168.1.5") && !sessions.Has(phone.Session.Id));
	Check("the other session stays", sessions.Use(browser.Token, "192.168.1.7") && sessions.Touch(browser.Session.Id, "192.168.1.8"));
	Check("kept from its first use", changes == 2);
	Check("a touch is a use", sessions.Find(browser.Session.Id)->LastAddress == "192.168.1.8");
	Check("nobody manages connections any more", !sessions.AnyManager());

	sessions.CloseAll();
	Check("all sessions close at once", sessions.List().empty() && !sessions.Use(browser.Token, "192.168.1.7") && changes == 3);
	sessions.CloseAll();
	Check("closing none is no change", changes == 3);

	{
		Sessions fresh(clock);
		const Sessions::Opened lost = fresh.Open("Lost answer", DeviceKind::App, {}, "192.168.1.5");
		const Sessions::Opened came = fresh.Open("Came", DeviceKind::App, {}, "192.168.1.6");
		Check("a session whose token was not used is not stored", fresh.Stored().find(lost.Session.Id) == std::string::npos);
		Check("a proof is no use of the token",
			  fresh.Prove(Sha256Hex(Sha256Hex(lost.Token)), nonce) && fresh.Stored().find(lost.Session.Id) == std::string::npos);
		now += Sessions::UnconfirmedLifetime - std::chrono::seconds(1);
		fresh.DropUnconfirmed();
		Check("and waits for its device a while", fresh.Has(lost.Session.Id));
		fresh.Use(came.Token, "192.168.1.6");
		Check("a used one is stored", fresh.Stored().find(came.Session.Id) != std::string::npos);
		now += std::chrono::seconds(1);
		fresh.DropUnconfirmed();
		Check("then it is closed", !fresh.Has(lost.Session.Id) && !fresh.Use(lost.Token, "192.168.1.5"));
		Check("the used one stays", fresh.Has(came.Session.Id));
	}

	Check("a list that cannot be read is told so", !loaded.Load("no list at all"));
	Check("and is no sessions", loaded.List().empty() && !loaded.Use(phone.Token, "192.168.1.5"));
	const bool whole = loaded.Load(R"([{"id":"a1","token":"t1","name":"One","kind":"browser"},
		{"id":"a1","token":"t2","name":"Same number","kind":"browser"},
		{"id":"a3","name":"No token","kind":"browser"},
		{"id":"a4","token":"t4","name":"No such kind","kind":"fridge"},
		"not a session",
		{"id":"a5","token":"t5","name":"Two","kind":"app","permissions":{"scheduler":true,"uploadTracks":"yes"},"created":7,"lastUsed":9,"address":"10.0.0.1"}])");
	const std::vector<Session> kept = loaded.List();
	Check("of a damaged list the whole sessions are kept", kept.size() == 2 && kept[0].Name == "One" && kept[1].Name == "Two");
	Check("and the rest is told of", !whole);
	Check("with what can be read of them", kept.size() == 2 && kept[1].Granted.Scheduler && !kept[1].Granted.UploadTracks &&
												kept[1].Created == 7 && kept[1].LastUsed == 9 && kept[1].LastAddress == "10.0.0.1");
	return Finish();
}
