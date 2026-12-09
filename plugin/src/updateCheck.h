#pragma once

#include <chrono>
#include <condition_variable>
#include <functional>
#include <memory>
#include <mutex>
#include <optional>
#include <string>
#include <thread>

#include "settings.h"

class IAIMPCore;

// Whether a newer release of the plugin is out on GitHub: once a day while the setting is on, and whenever the options
// page asks. Asked through the player's HTTP client with nothing but the address of the plugin's tags; what a release
// is, is decided here (updateReleases.h), never taken from the answer.
class UpdateCheck
{
public:
	enum class State
	{
		Unknown,   // never checked
		Checking,
		UpToDate,
		Available, // Version is out
		Failed,	   // the last check got no answer it could read
	};
	struct Status
	{
		State Is = State::Unknown;
		std::string Version;
		// YYYY-MM-DD, empty where unknown.
		std::string Day;
	};
	// A newer release: its version and the day it came out, YYYY-MM-DD, empty where unknown.
	struct Release
	{
		std::string Version;
		std::string Day;
	};

	UpdateCheck() = default;
	UpdateCheck(const UpdateCheck &) = delete;
	UpdateCheck &operator=(const UpdateCheck &) = delete;
	~UpdateCheck();

	// On the main thread: it reads what the last check found.
	void Start(IAIMPCore *core, bool automatic);
	// On the main thread too; a request under way is cancelled.
	void Stop();

	void SetAutomatic(bool automatic);
	// Runs a check now, whatever the setting; nothing while one is running. Its failure before the next check of
	// its own is due leaves the time of that one as it was.
	void CheckNow();

	Status Current() const;
	// The newer release the last answered check found; it stays while another check runs or fails.
	std::optional<Release> Available() const;

	// Called on the checker's thread whenever Current() or Available() changes.
	void OnChange(std::function<void()> handler);

private:
	struct Completion;
	struct Fetched;
	class RequestEvents;

	// Not the wall clock, which may be set while the check waits.
	using Clock = std::chrono::steady_clock;

	void Run();
	Clock::duration UntilDue() const;
	Status Check();
	Fetched Fetch(const std::string &url);
	void Publish();

	IAIMPCore *FCore = nullptr;
	mutable std::mutex FMutex;
	std::condition_variable FWake;
	std::thread FThread;
	bool FStopping = false;
	bool FAutomatic = true;
	bool FAsked = false;
	bool FRescheduled = false;
	Clock::time_point FFirstDue;
	Clock::time_point FRetryAfter;
	UpdateRecord FRecord;
	Status FStatus;
	std::function<void()> FOnChange;

	// The request under way, for Stop to end the wait for it.
	std::shared_ptr<Completion> FCompletion;
};
