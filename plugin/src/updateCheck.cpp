#include "updateCheck.h"

#include <algorithm>
#include <atomic>
#include <cstdint>
#include <utility>

#include "aimpHelper.h"
#include "apiInternet.h"
#include "joinPumpingMessages.h"
#include "mainThreadRunner.h"
#include "pluginInfo.h"
#include "updateReleases.h"

namespace
{
	const std::string Api = "https://api.github.com/repos/" PLUGIN_GITHUB_OWNER "/" PLUGIN_GITHUB_REPO;

	// The player has started up by then.
	constexpr std::chrono::minutes FirstCheckDelay{2};
	constexpr std::chrono::hours CheckInterval{24};
	constexpr std::chrono::hours RetryInterval{1};
	// The time of the last check is the wall clock's, which may be set while the check waits: looked at this often.
	constexpr std::chrono::hours LongestWait{1};
	constexpr std::chrono::seconds RequestTimeout{60};
	// How long the client is given to let go of the events of a request that has ended or been cancelled. Players
	// before v6.0 do not drop a request that waits for an answer until their own timeout of 30 seconds.
	constexpr std::chrono::seconds LetGoTimeout{40};
	// A list of the plugin's tags is some 330 bytes a tag, a release a few kilobytes.
	constexpr INT64 MaxAnswerSize = 1024 * 1024;
	// Releases above the plugin's looked for one published, newest first: a tag may be there before its release.
	constexpr int MaxReleasesTried = 3;
	// What the HTTP client tells for an answer of this status.
	constexpr INT32 NotFound = 404;
	// The events come on a thread of the client's own, not through the main thread (v6.0; earlier players ignore it).
	constexpr DWORD RequestFlags =
		AIMP_SERVICE_HTTPCLIENT_FLAGS_ASYNC_ACCEPT | AIMP_SERVICE_HTTPCLIENT_FLAGS_ASYNC_PROGRESS | AIMP_SERVICE_HTTPCLIENT_FLAGS_ASYNC_COMPLETE;

	struct Releaser
	{
		void operator()(IUnknown *object) const { object->Release(); }
	};
	template <typename T>
	using Held = std::unique_ptr<T, Releaser>;

	// Seconds since 1970 by the wall clock, as the time of the last check is kept.
	std::int64_t Today()
	{
		return std::chrono::duration_cast<std::chrono::seconds>(std::chrono::system_clock::now().time_since_epoch()).count();
	}
}

// How a request goes, shared with its events, which the client may call after the check has stopped waiting.
struct UpdateCheck::Completion
{
	std::mutex Mutex;
	std::condition_variable Changed;
	bool Completed = false;
	bool Succeeded = false;
	INT32 Code = 0;
	// More of an answer has come than a check reads.
	bool Oversized = false;
	// The check is stopping.
	bool Stopped = false;
	// The client has let the events go: it calls them no more.
	bool LetGo = false;
};

struct UpdateCheck::Fetched
{
	enum class Outcome
	{
		Answered,
		NotFound,
		Failed,
	};
	Outcome Is;
	std::string Body;
};

class UpdateCheck::RequestEvents : public IAIMPHTTPClientEvents
{
public:
	explicit RequestEvents(std::shared_ptr<Completion> completion) : FCompletion(std::move(completion)) {}
	virtual ~RequestEvents()
	{
		Tell([](Completion &completion)
			 { completion.LetGo = true; });
	}

	HRESULT __unknwncall QueryInterface(REFIID riid, LPVOID *ppv) override
	{
		if (!ppv)
			return E_POINTER;
		if (!EqualGUID(riid, IID_IUnknown) && !EqualGUID(riid, IID_IAIMPHTTPClientEvents))
		{
			*ppv = nullptr;
			return E_NOINTERFACE;
		}
		*ppv = this;
		AddRef();
		return S_OK;
	}
	DWORD __unknwncall AddRef() override { return ++FReferences; }
	DWORD __unknwncall Release() override
	{
		const DWORD left = --FReferences;
		if (left == 0)
			delete this;
		return left;
	}

	// No size where the answer does not tell it (0, or -1 on Linux): OnProgress sees to those.
	void WINAPI OnAccept(IAIMPString *, const INT64 ContentSize, BOOL *Allow) override
	{
		if (Allow && ContentSize > MaxAnswerSize)
			*Allow = 0;
	}
	void WINAPI OnComplete(IAIMPErrorInfo *ErrorInfo, BOOL Canceled) override
	{
		INT32 code = 0;
		if (ErrorInfo)
		{
			IAIMPString *message = nullptr;
			IAIMPString *details = nullptr;
			ErrorInfo->GetInfo(&code, &message, &details);
			if (message)
				message->Release();
			if (details)
				details->Release();
		}
		Tell([&](Completion &completion)
			 {
			completion.Completed = true;
			completion.Succeeded = !ErrorInfo && !Canceled;
			completion.Code = code; });
	}
	void WINAPI OnProgress(const INT64 Downloaded, const INT64 Total) override
	{
		if (Downloaded > MaxAnswerSize || Total > MaxAnswerSize)
			Tell([](Completion &completion)
				 { completion.Oversized = true; });
	}

private:
	template <typename Change>
	void Tell(Change change)
	{
		{
			std::lock_guard lock(FCompletion->Mutex);
			change(*FCompletion);
		}
		FCompletion->Changed.notify_all();
	}

	std::atomic<DWORD> FReferences{0};
	std::shared_ptr<Completion> FCompletion;
};

UpdateCheck::~UpdateCheck()
{
	Stop();
}

void UpdateCheck::Start(IAIMPCore *core, bool automatic)
{
	FCore = core;
	// Read from the player's settings, which anyone may have written: only what a check could have found is taken.
	FRecord = UpdateRecord::Load(core);
	const std::optional<ReleaseVersion> available = ParseReleaseVersion(FRecord.Available);
	// The plugin may have been updated since.
	if (!available || *available <= PluginReleaseVersion())
	{
		FRecord.Available.clear();
		FRecord.AvailableDay.clear();
	}
	else if (!IsReleaseDay(FRecord.AvailableDay))
		FRecord.AvailableDay.clear();
	FStatus = !FRecord.Available.empty() ? Status{State::Available, FRecord.Available, FRecord.AvailableDay}
			  : FRecord.LastCheck > 0	 ? Status{State::UpToDate, {}, {}}
										 : Status{};
	FAutomatic = automatic;
	FFirstDue = Clock::now() + FirstCheckDelay;
	// An error outside a check, such as a task the player did not take, ends the checks, not the player.
	FThread = std::thread([this]
						  {
		try
		{
			Run();
		}
		catch (...)
		{
			std::lock_guard lock(FMutex);
			FStatus = {State::Failed, {}, {}};
		} });
}

void UpdateCheck::Stop()
{
	std::shared_ptr<Completion> completion;
	{
		std::lock_guard lock(FMutex);
		FStopping = true;
		FOnChange = nullptr;
		completion = FCompletion;
	}
	if (completion)
	{
		{
			std::lock_guard lock(completion->Mutex);
			completion->Stopped = true;
		}
		completion->Changed.notify_all();
	}
	FWake.notify_all();
	// The thread waits for the client to let the request go: it calls the events until then, and the plugin's code is
	// gone after this. Players before v6.0 call them on this thread.
	JoinPumpingMessages(FThread);
}

void UpdateCheck::SetAutomatic(bool automatic)
{
	{
		std::lock_guard lock(FMutex);
		FAutomatic = automatic;
		FRescheduled = true;
	}
	FWake.notify_all();
}

void UpdateCheck::CheckNow()
{
	{
		std::lock_guard lock(FMutex);
		if (FStatus.Is == State::Checking)
			return;
		FAsked = true;
	}
	FWake.notify_all();
}

UpdateCheck::Status UpdateCheck::Current() const
{
	std::lock_guard lock(FMutex);
	return FStatus;
}

std::optional<UpdateCheck::Release> UpdateCheck::Available() const
{
	std::lock_guard lock(FMutex);
	if (FRecord.Available.empty())
		return std::nullopt;
	return Release{FRecord.Available, FRecord.AvailableDay};
}

void UpdateCheck::OnChange(std::function<void()> handler)
{
	std::lock_guard lock(FMutex);
	FOnChange = std::move(handler);
}

// How long until the next check of its own, none or less when it is due. The last answered check is timed by the wall
// clock, the one kept across restarts.
UpdateCheck::Clock::duration UpdateCheck::UntilDue() const
{
	Clock::duration wait = std::max(FFirstDue, FRetryAfter) - Clock::now();
	const std::int64_t today = Today();
	// A time ahead of the clock's is not that of a check: the clock has been set back.
	if (FRecord.LastCheck > 0 && FRecord.LastCheck <= today)
		wait = std::max<Clock::duration>(wait, std::chrono::seconds(FRecord.LastCheck - today) + CheckInterval);
	return wait;
}

// One check at a time, whoever wants it: the one asked for and the one that is due are the same check.
void UpdateCheck::Run()
{
	std::unique_lock lock(FMutex);
	while (!FStopping)
	{
		const auto woken = [&]
		{ return FStopping || FAsked || FRescheduled; };
		if (FAutomatic)
			FWake.wait_for(lock, std::min<Clock::duration>(UntilDue(), LongestWait), woken);
		else
			FWake.wait(lock, woken);
		if (FStopping)
			return;
		FRescheduled = false;
		const bool due = FAutomatic && UntilDue() <= Clock::duration::zero();
		if (!std::exchange(FAsked, false) && !due)
			continue;

		FStatus = {State::Checking, {}, {}};
		lock.unlock();
		Publish();
		Status found{State::Failed, {}, {}};
		// Whatever goes wrong in a check, such as no memory for an answer, fails that check alone.
		try
		{
			found = Check();
		}
		catch (...)
		{
		}
		lock.lock();
		if (FStopping)
			return;
		// What the last answered check found still holds for the hello.
		std::optional<UpdateRecord> answered;
		if (found.Is != State::Failed)
		{
			FRecord.LastCheck = Today();
			FRecord.Available = found.Version;
			FRecord.AvailableDay = found.Day;
			answered = FRecord;
		}
		// A check asked for that failed ahead of the time of the next one leaves that time as it was.
		else if (FAutomatic && UntilDue() <= Clock::duration::zero())
			FRetryAfter = Clock::now() + RetryInterval;
		FStatus = found;
		lock.unlock();
		if (answered)
			PostToMainThread(FCore, [core = FCore, record = std::move(*answered)]
							 { record.Save(core); });
		Publish();
		lock.lock();
	}
}

void UpdateCheck::Publish()
{
	std::function<void()> handler;
	{
		std::lock_guard lock(FMutex);
		handler = FOnChange;
	}
	if (handler)
		handler();
}

UpdateCheck::Status UpdateCheck::Check()
{
	const Fetched tags = Fetch(Api + "/git/matching-refs/tags/plugin-v");
	if (tags.Is != Fetched::Outcome::Answered)
		return {State::Failed, {}, {}};
	const std::optional<std::vector<ReleaseVersion>> versions = TaggedVersions(tags.Body);
	if (!versions)
		return {State::Failed, {}, {}};

	int tried = 0;
	for (const ReleaseVersion &version : *versions)
	{
		if (version <= PluginReleaseVersion() || tried++ == MaxReleasesTried)
			break;
		const Fetched release = Fetch(Api + "/releases/tags/" + ReleaseTag(version));
		if (release.Is == Fetched::Outcome::NotFound)
			continue;
		if (release.Is != Fetched::Outcome::Answered)
			return {State::Failed, {}, {}};
		if (const std::optional<std::string> day = PublishedReleaseDay(release.Body, version))
			return {State::Available, version.ToString(), *day};
	}
	return {State::UpToDate, {}, {}};
}

// No lock of the check's is held over a call of the client: the main thread, which may be waiting for the lock, is
// where players before v6.0 run the events.
UpdateCheck::Fetched UpdateCheck::Fetch(const std::string &url)
{
	const Held<IAIMPServiceHTTPClient> http(AcquireService<IAIMPServiceHTTPClient>(FCore, IID_IAIMPServiceHTTPClient));
	const Held<IAIMPString> address(StringToIAIMPString(FCore, url));
	IAIMPMemoryStream *stream = nullptr;
	if (Failed(FCore->CreateObject(IID_IAIMPMemoryStream, reinterpret_cast<void **>(&stream))))
		stream = nullptr;
	const Held<IAIMPMemoryStream> answer(stream);
	if (!http || !address || !answer)
		return {Fetched::Outcome::Failed, {}};

	const auto completion = std::make_shared<Completion>();
	{
		std::lock_guard lock(FMutex);
		if (FStopping)
			return {Fetched::Outcome::Failed, {}};
		FCompletion = completion;
	}
	TTaskHandle task = 0;
	bool started = false;
	{
		Held<RequestEvents> events(new RequestEvents(completion));
		events->AddRef();
		started = Succeeded(http->Get(address.get(), RequestFlags, answer.get(), events.get(), nullptr, &task));
	}

	Fetched fetched{Fetched::Outcome::Failed, {}};
	if (started)
	{
		std::unique_lock wait(completion->Mutex);
		completion->Changed.wait_for(wait, RequestTimeout, [&]
									 { return completion->Completed || completion->Oversized || completion->Stopped; });
		if (!completion->Completed)
		{
			wait.unlock();
			http->Cancel(task, 0);
			wait.lock();
		}
		// Stop waits for this.
		completion->Changed.wait_for(wait, LetGoTimeout, [&]
									 { return completion->LetGo; });
		const bool whole = completion->Completed && !completion->Oversized && !completion->Stopped;
		if (whole && completion->Succeeded)
			fetched.Is = Fetched::Outcome::Answered;
		else if (whole && completion->Code == NotFound)
			fetched.Is = Fetched::Outcome::NotFound;
	}
	{
		std::lock_guard lock(FMutex);
		FCompletion = nullptr;
	}
	if (fetched.Is == Fetched::Outcome::Answered)
	{
		const INT64 size = answer->GetSize();
		if (size > MaxAnswerSize)
			fetched.Is = Fetched::Outcome::Failed;
		else if (size > 0 && answer->GetData())
			fetched.Body.assign(static_cast<const char *>(answer->GetData()), static_cast<std::size_t>(size));
	}
	return fetched;
}
