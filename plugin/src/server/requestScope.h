#pragma once

#include <functional>
#include <optional>
#include <string>
#include <utility>

#include "access/permissions.h"

// What a handler knows of the request it answers beyond its arguments. The
// server sets it on the worker thread before the handler runs; every worker
// belongs to one listener, so it always describes the request at hand.
namespace requestScope
{
	// Whether the request is no longer worth answering: its client went away, the
	// listener it came through is closing, as when its network interface went
	// away, or what let it in holds no more: its session was closed, the open mode
	// it came by is off, or the guard of its route would not let it in now. A long
	// wait ends early then, so that neither a gone client nor a closing listener
	// waits out a ten-minute long poll, and a device that was put out hears
	// nothing more.
	bool Cancelled();
	// The last of those: what let the request in holds no more.
	bool AccessLost();

	// The session the request came with; none for one let in without.
	std::optional<std::string> SessionId();

	// What the request may do now: the permissions of its session, the default
	// ones without a session.
	::Permissions Permissions();

	std::string ClientAddress();

	// The name the request was sent to, when it is none of the computer's; empty
	// for an address and for a name of the computer. May wait for the name servers
	// as the check of such names does. Where the access mode leaves the name
	// unchecked, it is what tells a request made through another site.
	std::string ForeignHost();

	// A place among the requests that stay open long, as event streams and long
	// polls do; each holds a worker thread all the while, so they are capped per
	// client and per listener, leaving workers for everything else.
	class LongRequestSlot
	{
	public:
		explicit LongRequestSlot(std::function<void()> release) : FRelease(std::move(release)) {}
		LongRequestSlot(LongRequestSlot &&other) noexcept : FRelease(std::exchange(other.FRelease, nullptr)) {}
		LongRequestSlot(const LongRequestSlot &) = delete;
		LongRequestSlot &operator=(const LongRequestSlot &) = delete;
		LongRequestSlot &operator=(LongRequestSlot &&) = delete;
		~LongRequestSlot()
		{
			if (FRelease)
				FRelease();
		}

	private:
		std::function<void()> FRelease;
	};

	// None when the client, or all clients of the listener together, hold too many.
	std::optional<LongRequestSlot> TakeLongRequestSlot();
}
