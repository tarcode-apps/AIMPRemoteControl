#include "remoteControlServer.h"

#include <algorithm>
#include <atomic>
#include <cstdlib>
#include <filesystem>
#include <map>
#include <memory>
#include <mutex>
#include <optional>
#include <regex>
#include <set>
#include <stdexcept>
#include <string>
#include <thread>

#include <httplib.h>
#include <nlohmann/json.hpp>

#include "access/accessControl.h"
#include "joinPumpingMessages.h"
#include "listenerStatus.h"
#include "moduleDirectory.h"
#include "networkWatcher.h"
#include "ownHostNames.h"
#include "pluginInfo.h"
#include "requestOrigin.h"
#include "requestResource.h"
#include "requestScope.h"
#include "utf8Path.h"
#include "apiController.h"
#include "apiErrors.h"

namespace
{
	// Workers httplib starts with and may grow to, per listener; grown on demand.
	const std::size_t BaseWorkers = CPPHTTPLIB_THREAD_POOL_COUNT;
	constexpr std::size_t MaxWorkers = 64;
	// Kept free of long requests, for everything else.
	constexpr std::size_t ReservedWorkers = 8;
	// The app keeps four long polls, but starts with two Digest sessions and holds
	// eight for its first ten minutes (seen in a capture); a browser adds a stream
	// per tab.
	constexpr std::size_t MaxLongRequestsPerClient = 16;
	// Connections waiting for a worker beyond this are closed instead of queued.
	constexpr std::size_t MaxQueuedConnections = 64;

	// What the requests of one listener share.
	struct ListenerState
	{
		std::atomic<bool> Closing{false};
		std::mutex Mutex;
		std::map<std::string, std::size_t> LongRequests; // by client address
		std::size_t LongRequestCount = 0;
	};

	// The request a worker thread is answering; see requestScope.h.
	struct CurrentRequest
	{
		std::shared_ptr<ListenerState> Listener;
		std::string ClientAddress;
		std::function<bool()> ConnectionClosed;
		AccessControl *Access = nullptr;
		// The Host of the request, and who knows the computer's names.
		std::string Host;
		OwnHostNames *Names = nullptr;
		std::optional<std::string> SessionId;
		// Let in without a session, as the open mode lets anyone.
		bool ByOpenMode = false;
		// Who let in a request outside /api, and its revision then.
		IRequestGuard *Guard = nullptr;
		std::uint64_t GuardRevision = 0;
	};
	thread_local CurrentRequest Current;

	// One listener per address and port. httplib's default lets another process listen on
	// the same one (SO_REUSEADDR on Windows, SO_REUSEPORT on Linux), and a second player
	// would then share the connections instead of being told the port is taken.
	void ExclusivePort(socket_t sock)
	{
#ifdef _WIN32
		httplib::set_socket_opt(sock, SOL_SOCKET, SO_EXCLUSIVEADDRUSE, 1);
#else
		// Lets a restart listen while the old connections are in TIME_WAIT.
		httplib::set_socket_opt(sock, SOL_SOCKET, SO_REUSEADDR, 1);
#endif
	}
}

bool requestScope::AccessLost()
{
	if (!Current.Access)
		return false;
	if (Current.SessionId)
		return !Current.Access->HasSession(*Current.SessionId);
	if (Current.Guard)
		return Current.Guard->Revision() != Current.GuardRevision;
	return Current.ByOpenMode && Current.Access->Rules().Mode != AccessMode::Open;
}

bool requestScope::Cancelled()
{
	return (Current.Listener && Current.Listener->Closing.load()) || (Current.ConnectionClosed && Current.ConnectionClosed()) ||
		   AccessLost();
}

std::optional<std::string> requestScope::SessionId()
{
	return Current.SessionId;
}

Permissions requestScope::Permissions()
{
	if (!Current.Access)
		throw std::logic_error("permissions are asked outside a request");
	return Current.Access->PermissionsOf(Current.SessionId);
}

std::string requestScope::ClientAddress()
{
	return Current.ClientAddress;
}

std::string requestScope::ForeignHost()
{
	std::string name = NameInHost(Current.Host);
	if (name.empty() || !Current.Names || Current.Names->Contains(name))
		return {};
	// A browser sends a name in ASCII; what is not is shown as such, not as the bytes somebody chose.
	for (char &c : name)
		if (c < 0x21 || c > 0x7e)
			c = '?';
	return name;
}

std::optional<requestScope::LongRequestSlot> requestScope::TakeLongRequestSlot()
{
	if (!Current.Listener)
		throw std::logic_error("a long request slot is taken outside a request");
	std::shared_ptr<ListenerState> state = Current.Listener;
	const std::string address = Current.ClientAddress;
	{
		std::lock_guard lock(state->Mutex);
		std::size_t &mine = state->LongRequests[address];
		if (mine >= MaxLongRequestsPerClient || state->LongRequestCount >= MaxWorkers - ReservedWorkers)
		{
			if (mine == 0)
				state->LongRequests.erase(address);
			return std::nullopt;
		}
		++mine;
		++state->LongRequestCount;
	}
	return LongRequestSlot([state, address]
						   {
		std::lock_guard lock(state->Mutex);
		--state->LongRequestCount;
		if (--state->LongRequests[address] == 0)
			state->LongRequests.erase(address); });
}

struct AIMPRemoteControlServer::Impl : IEndpointRouteBuilder
{
	struct Listener
	{
		std::string Address;
		std::shared_ptr<ListenerState> State = std::make_shared<ListenerState>();
		std::unique_ptr<httplib::Server> Http;
		std::thread Thread;
	};

	static constexpr std::size_t MaxJsonPayload = static_cast<std::size_t>(16) * 1024 * 1024;
	// Of a request anyone may send, whatever the access mode.
	static constexpr std::size_t MaxPublicPayload = 4096;
	static constexpr const char *TicketParameter = "ticket";

	enum class RouteKind
	{
		// A file of the web client, or nothing: public.
		Static,
		// What a device does before it has a session.
		PublicApi,
		Api,
		// Outside /api: a protocol of its own, let in by its guard.
		Guarded
	};

	std::vector<std::unique_ptr<IApiController>> Commands;
	std::vector<std::function<void(httplib::Server &)>> Routes;
	std::vector<std::regex> UploadPaths;
	std::vector<std::regex> AuthenticatedPaths;
	std::vector<std::regex> PublicPaths;
	IRequestGuard *Guard = nullptr;
	AccessControl &Access;
	OwnHostNames &HostNames;
	NetworkWatcher &Network;
	ListenerStatus &Status;
	MessageLocalizer LocalizeMessage;

	std::mutex ListenersMutex;
	std::vector<Listener> Listeners;
	std::function<void(const std::string &, unsigned short)> BindFailure;
	std::set<std::string> ReportedBindFailures;
	unsigned short Port = DefaultPort;
	bool Running = false;

	const std::filesystem::path WwwRoot = ModuleDirectory() / "wwwroot";

	Impl(std::vector<std::unique_ptr<IApiController>> commands, AccessControl &access, OwnHostNames &hostNames, NetworkWatcher &network,
		 ListenerStatus &listenerStatus, MessageLocalizer localize)
		: Commands(std::move(commands)), Access(access), HostNames(hostNames), Network(network), Status(listenerStatus),
		  LocalizeMessage(std::move(localize))
	{
		for (auto &cmd : Commands)
			cmd->Register(*this);

		AddStaticFileFallback();

		Network.Subscribe([this](const std::vector<NetworkAddress> &allowed)
						  {
							  HostNames.Update(allowed);
							  return Reconcile(allowed); });
	}

	void GuardOutsideApi(IRequestGuard &guard) override
	{
		Guard = &guard;
	}

	void MapPost(const std::string &pathPattern, HttpPostHandler handler) override
	{
		Routes.push_back([pathPattern, handler = std::move(handler)](httplib::Server &http)
						 { http.Post(pathPattern, [handler](const httplib::Request &req, httplib::Response &res)
									 {
				const HttpContent content = handler(req.body);
				res.status = content.Status;
				res.set_content(content.Body, content.ContentType); }); });
	}

	void MapGet(const std::string &pathPattern, HttpGetHandler handler) override
	{
		AuthenticatedPaths.emplace_back(pathPattern);
		Routes.push_back([this, pathPattern, handler = std::move(handler)](httplib::Server &http)
						 { http.Get(pathPattern, [this, handler](const httplib::Request &req, httplib::Response &res)
									{
				std::optional<HttpContent> content;
				try
				{
					content = handler(ParseRequest(req));
				}
				catch (const ApiError &e)
				{
					SetApiError(res, e);
					return;
				}
				if (!content)
				{
					res.status = 404;
					return;
				}
				// Left unset for a file, httplib answers a range request with 206.
				if (content->FilePath.empty() || content->Status != 200)
					res.status = content->Status;
				// If-Range (RFC 9110 13.1.5), which httplib answers for its mounted files alone: a 200 is sent whole.
				// A file with no tag is of no version a client could name, so it is sent whole too.
				// Under any 2xx httplib still answers 416 to a range past the end of the file.
				else if (!req.ranges.empty() && req.has_header("If-Range") && req.get_header_value("If-Range") != content->ETag)
					res.status = 200;
				if (!content->ETag.empty())
					res.set_header("ETag", content->ETag);
				for (const auto &[name, value] : content->Headers)
					res.set_header(name, value);
				if (!content->FilePath.empty())
					res.set_file_content(content->FilePath, content->ContentType);
				else if (!content->ContentType.empty())
					res.set_content(content->Body, content->ContentType); }); });
	}

	static ApiRequest ParseRequest(const httplib::Request &req)
	{
		ApiRequest request;
		for (std::size_t i = 1; i < req.matches.size(); ++i)
			request.PathMatches.push_back(req.matches[i].str());
		request.Query.insert(req.params.begin(), req.params.end());
		return request;
	}

	void SetApiError(httplib::Response &res, const ApiError &e) const
	{
		res.status = e.Status();
		res.set_header("Cache-Control", "no-store");
		nlohmann::json error = {{"code", e.Code()}, {"message", LocalizeMessage(std::string("AIMPRemoteControlErrors\\") + e.Code())}};
		error.update(e.Details());
		res.set_content(nlohmann::json{{"error", std::move(error)}}.dump(), "application/json");
	}

	// What is left of a body refused before its end is never read: httplib closes
	// the connection after any error status, so a refusal neither waits for
	// gigabytes it is going to throw away nor takes them for the next request.
	class UploadBody : public IUploadBody
	{
	public:
		UploadBody(const httplib::Request &req, const httplib::ContentReader &reader) : FRequest(req), FReader(reader) {}

		std::uint64_t DeclaredSize() const override
		{
			return FRequest.has_header("Content-Length") ? std::strtoull(FRequest.get_header_value("Content-Length").c_str(), nullptr, 10) : 0;
		}

		bool ReadFiles(const std::function<bool(const UploadPart &)> &begin,
					   const std::function<bool(const char *, std::size_t)> &write) override
		{
			if (!FRequest.is_multipart_form_data())
				return false;
			// A closing listener ends an upload as it ends a long wait: a slow
			// client would otherwise hold the player's exit until its last byte.
			// So does the end of the session it came with.
			const auto closing = []
			{ return (Current.Listener && Current.Listener->Closing.load()) || requestScope::AccessLost(); };
			// Text fields are skipped, and count among the parts.
			bool isFile = false;
			std::size_t parts = 0;
			return FReader(
				[&](const httplib::FormData &part)
				{
					if (closing() || ++parts > MaxUploadParts)
						return false;
					isFile = !part.filename.empty();
					return !isFile || begin({part.name, part.filename, part.content_type});
				},
				[&](const char *data, std::size_t size)
				{ return !closing() && (!isFile || write(data, size)); });
		}

	private:
		const httplib::Request &FRequest;
		const httplib::ContentReader &FReader;
	};

	void MapUpload(const std::string &pathPattern, HttpUploadHandler handler) override
	{
		UploadPaths.emplace_back(pathPattern);
		Routes.push_back([pathPattern, handler = std::move(handler)](httplib::Server &http)
						 { http.Post(pathPattern, httplib::Server::HandlerWithContentReader(
													  [handler](const httplib::Request &req, httplib::Response &res, const httplib::ContentReader &reader)
													  {
				UploadBody body(req, reader);
				res.status = handler(ParseRequest(req).PathMatches, body); })); });
	}

	void MapApiUpload(const std::string &pathPattern, ApiUploadHandler handler) override
	{
		UploadPaths.emplace_back(pathPattern);
		Routes.push_back([this, pathPattern, handler = std::move(handler)](httplib::Server &http)
						 { http.Post(pathPattern, httplib::Server::HandlerWithContentReader(
													  [this, handler](const httplib::Request &req, httplib::Response &res, const httplib::ContentReader &reader)
													  {
				UploadBody body(req, reader);
				try
				{
					res.set_content(handler(ParseRequest(req), body).dump(), "application/json");
				}
				catch (const ApiError &e)
				{
					SetApiError(res, e);
				} })); });
	}

	using HttpRoute = httplib::Server &(httplib::Server::*)(const std::string &, httplib::Server::Handler);

	static HttpRoute RouteFor(HttpMethod method)
	{
		switch (method)
		{
		case HttpMethod::Get:
			return &httplib::Server::Get;
		case HttpMethod::Post:
			return static_cast<HttpRoute>(&httplib::Server::Post);
		case HttpMethod::Put:
			return static_cast<HttpRoute>(&httplib::Server::Put);
		case HttpMethod::Patch:
			return static_cast<HttpRoute>(&httplib::Server::Patch);
		case HttpMethod::Delete:
			return static_cast<HttpRoute>(&httplib::Server::Delete);
		}
		throw std::invalid_argument("unsupported API method");
	}

	void MapApi(HttpMethod method, const std::string &pathPattern, ApiHandler handler) override
	{
		AuthenticatedPaths.emplace_back(pathPattern);
		AddApiRoute(method, pathPattern, std::move(handler));
	}

	void MapPublicApi(HttpMethod method, const std::string &pathPattern, ApiHandler handler) override
	{
		PublicPaths.emplace_back(pathPattern);
		AddApiRoute(method, pathPattern, std::move(handler));
	}

	void AddApiRoute(HttpMethod method, const std::string &pathPattern, ApiHandler handler)
	{
		const HttpRoute route = RouteFor(method);
		Routes.push_back([this, route, pathPattern, handler = std::move(handler)](httplib::Server &http)
						 { (http.*route)(pathPattern, [this, handler](const httplib::Request &req, httplib::Response &res)
										   {
				ApiRequest request = ParseRequest(req);
				try
				{
					if (!req.body.empty())
					{
						request.Body = nlohmann::json::parse(req.body, nullptr, false);
						if (request.Body.is_discarded())
							throw ApiError(400, "invalidJson");
					}
					res.set_content(handler(request).dump(), "application/json");
				}
				catch (const ApiError &e)
				{
					SetApiError(res, e);
				} }); });
	}

	class EventStream : public IEventStream
	{
	public:
		explicit EventStream(httplib::DataSink &sink) : FSink(sink) {}

		bool Send(const std::string &event, const std::string &data) override
		{
			std::string message = "event: " + event + "\n";
			std::size_t start = 0;
			while (true)
			{
				const std::size_t end = data.find('\n', start);
				message += "data: " + data.substr(start, end == std::string::npos ? std::string::npos : end - start) + "\n";
				if (end == std::string::npos)
					break;
				start = end + 1;
			}
			return Write(message + "\n");
		}

		bool Ping() override { return Send("ping", "{}"); }

		bool Write(const std::string &text)
		{
			return FSink.is_writable() && FSink.write(text.data(), text.size());
		}

	private:
		httplib::DataSink &FSink;
	};

	void MapEventStream(const std::string &pathPattern, EventStreamHandler handler) override
	{
		AuthenticatedPaths.emplace_back(pathPattern);
		Routes.push_back([pathPattern, handler = std::move(handler)](httplib::Server &http)
						 { http.Get(pathPattern, [handler](const httplib::Request &, httplib::Response &res)
									{
				// Held until the response is done: the provider below goes with it.
				auto slot = requestScope::TakeLongRequestSlot();
				if (!slot)
				{
					res.status = 503;
					res.set_header("Retry-After", "3");
					return;
				}
				// no-transform keeps compressing proxies from buffering the stream; the Next dev
				// server gzips proxied responses and would hold events back until its buffer fills.
				res.set_header("Cache-Control", "no-cache, no-transform");
				res.set_header("X-Accel-Buffering", "no");
				res.set_chunked_content_provider("text/event-stream", [handler, held = std::make_shared<requestScope::LongRequestSlot>(std::move(*slot))](std::size_t, httplib::DataSink &sink)
												 {
					EventStream stream(sink);
					if (stream.Write("retry: 3000\n\n"))
						handler(stream);
					sink.done();
					return true; }); }); });
	}

	bool IsUploadRequest(const httplib::Request &req) const
	{
		return req.method == "POST" &&
			   std::any_of(UploadPaths.begin(), UploadPaths.end(), [&](const std::regex &pattern)
						   { return std::regex_match(req.path, pattern); });
	}

	// A chunked body, whose size is unknown, only an upload may send.
	bool PayloadTooLarge(const httplib::Request &req, RouteKind kind) const
	{
		const bool upload = IsUploadRequest(req);
		if (!upload && httplib::detail::is_chunked_transfer_encoding(req.headers))
			return true;
		if (!req.has_header("Content-Length"))
			return false;
		const std::uint64_t limit = upload ? MaxUploadSize : kind == RouteKind::PublicApi ? MaxPublicPayload : MaxJsonPayload;
		return std::strtoull(req.get_header_value("Content-Length").c_str(), nullptr, 10) > limit;
	}

	void AddStaticFileFallback()
	{
		Routes.push_back([this](httplib::Server &http)
						 { http.Get(".*", [this](const httplib::Request &req, httplib::Response &res)
									{ ServeStaticFile(req, res); }); });
	}

	// Whether the request may reach its handler; answers it when not.
	bool Admit(const httplib::Request &req, httplib::Response &res)
	{
		const RouteKind kind = KindOf(req);
		if (!AdmitSite(req, res, kind))
			return false;
		switch (kind)
		{
		case RouteKind::Static:
		case RouteKind::PublicApi:
			break;
		case RouteKind::Api:
			if (!AdmitApi(req, res))
				return false;
			break;
		case RouteKind::Guarded:
			if (!AdmitGuarded(req, res))
				return false;
			break;
		}
		if (PayloadTooLarge(req, kind))
		{
			res.status = 413;
			return false;
		}
		return true;
	}

	RouteKind KindOf(const httplib::Request &req) const
	{
		const auto matches = [&](const std::vector<std::regex> &patterns)
		{
			return std::any_of(patterns.begin(), patterns.end(), [&](const std::regex &pattern)
							   { return std::regex_match(req.path, pattern); });
		};
		if (matches(PublicPaths))
			return RouteKind::PublicApi;
		if ((req.method == "GET" || req.method == "HEAD") && !matches(AuthenticatedPaths))
			return RouteKind::Static;
		return req.path.starts_with("/api/") ? RouteKind::Api : RouteKind::Guarded;
	}

	// Answers 403 to what may be a request of a page of another site. Before authentication: a challenge would have
	// the browser ask for the password.
	bool AdmitSite(const httplib::Request &req, httplib::Response &res, RouteKind kind)
	{
		if (req.has_header("Origin") &&
			!IsOwnOrigin(req.get_header_value("Origin"), req.get_header_value("Host"), req.get_header_value("X-Forwarded-Host")))
		{
			res.status = 403;
			return false;
		}
		// The name is asked of what answers without credentials, which a page that reached the player by another
		// site's name has none of: everything in the open mode, and outside /api what its guard lets anyone into.
		if (kind == RouteKind::Guarded ? !(Guard && Guard->IsOpen()) : Access.Rules().Mode != AccessMode::Open)
			return true;
		if (const std::string name = NameInHost(req.get_header_value("Host")); !name.empty() && !HostNames.Contains(name))
		{
			res.status = 403;
			res.set_content(LocalizeMessage("AIMPRemoteControlMessages\\ForeignHost"), "text/plain; charset=utf-8");
			return false;
		}
		return true;
	}

	// The revision is taken first: a guard that changes meanwhile ends the request it let in before the change.
	bool AdmitGuarded(const httplib::Request &req, httplib::Response &res)
	{
		if (!Guard)
			return true;
		Current.Guard = Guard;
		Current.GuardRevision = Guard->Revision();
		return Guard->Admit(req, res);
	}

	// By the token of a session, or by a ticket where a request can carry no header; without either, or with one of no
	// session, as the access mode has it. A refusal names the Bearer scheme, on which no browser asks for a password.
	bool AdmitApi(const httplib::Request &req, httplib::Response &res)
	{
		AccessControl::Credentials credentials;
		credentials.Address = req.remote_addr;
		if (const auto header = req.headers.find("Authorization"); header != req.headers.end())
			credentials.Token = BearerToken(header->second);
		if ((req.method == "GET" || req.method == "HEAD") && req.has_param(TicketParameter))
		{
			credentials.Ticket = req.get_param_value(TicketParameter);
			credentials.Resource = ResourceOf(req);
			std::erase_if(credentials.Resource.Query, [](const auto &parameter)
						  { return parameter.first == TicketParameter; });
		}
		const AccessControl::Admission admission = Access.Admit(credentials);
		switch (admission.Verdict)
		{
		case AccessControl::Verdict::Session:
			Current.SessionId = admission.SessionId;
			return true;
		case AccessControl::Verdict::Open:
			Current.ByOpenMode = true;
			return true;
		case AccessControl::Verdict::Refused:
			res.status = 401;
			res.set_header("WWW-Authenticate", "Bearer");
			return false;
		}
		throw std::logic_error("unknown admission");
	}

	static bool IsInside(const std::filesystem::path &root, const std::filesystem::path &path)
	{
		return std::mismatch(root.begin(), root.end(), path.begin(), path.end()).first == root.end();
	}

	std::optional<std::filesystem::path> ResolveStaticFile(const std::string &path) const
	{
		if (path.empty() || path.front() != '/')
			return std::nullopt;

		std::error_code ec;
		const std::filesystem::path root = std::filesystem::weakly_canonical(WwwRoot, ec);
		if (ec || root.empty())
			return std::nullopt;

		const std::optional<std::filesystem::path> relative = TryPathFromUtf8(path.substr(1));
		if (!relative)
			return std::nullopt;
		const std::filesystem::path target = std::filesystem::weakly_canonical(root / *relative, ec);
		if (ec || !IsInside(root, target))
			return std::nullopt;

		if (std::filesystem::is_regular_file(target, ec))
			return target;

		const std::filesystem::path directoryIndex = target / "index.html";
		if (std::filesystem::is_regular_file(directoryIndex, ec))
			return directoryIndex;

		return std::nullopt;
	}

	void ServeStaticFile(const httplib::Request &req, httplib::Response &res) const
	{
		res.set_header("Cache-Control", "no-cache");

		if (const auto file = ResolveStaticFile(req.path))
		{
			res.set_file_content(PathToUtf8(*file));
			return;
		}

		res.status = 404;
		const std::filesystem::path notFound = WwwRoot / "404.html";
		std::error_code ec;
		if (std::filesystem::is_regular_file(notFound, ec))
			res.set_file_content(PathToUtf8(notFound));
	}

	bool Reconcile(const std::vector<NetworkAddress> &allowed)
	{
		std::lock_guard lock(ListenersMutex);
		if (!Running)
			return true;

		const auto wanted = [&](const std::string &address)
		{
			return std::any_of(allowed.begin(), allowed.end(), [&](const NetworkAddress &a)
							   { return a.Address == address; });
		};
		for (auto it = Listeners.begin(); it != Listeners.end();)
		{
			if (wanted(it->Address))
				++it;
			else
			{
				Close(*it);
				it = Listeners.erase(it);
			}
		}

		std::erase_if(ReportedBindFailures, [&](const std::string &address)
					  { return !wanted(address); });

		bool complete = true;
		for (const NetworkAddress &a : allowed)
		{
			const bool bound = std::any_of(Listeners.begin(), Listeners.end(), [&](const Listener &l)
										   { return l.Address == a.Address; });
			if (bound || Open(a.Address))
			{
				ReportedBindFailures.erase(a.Address);
				continue;
			}
			complete = false;
			if (ReportedBindFailures.insert(a.Address).second && BindFailure)
				BindFailure(a.Address, Port);
		}
		Status.SetTakenAddresses(ReportedBindFailures);
		return complete;
	}

	bool Open(const std::string &address)
	{
		Listener listener;
		listener.Address = address;
		listener.Http = std::make_unique<httplib::Server>();
		listener.Http->set_socket_options(ExclusivePort);
		listener.Http->set_payload_max_length(static_cast<std::size_t>(MaxUploadSize));
		listener.Http->set_default_headers({{PLUGIN_VERSION_HEADER, PLUGIN_VERSION_STRING}});
		listener.Http->new_task_queue = []
		{ return new httplib::ThreadPool(BaseWorkers, MaxWorkers, MaxQueuedConnections); };
		listener.Http->set_pre_routing_handler([this, state = listener.State](const httplib::Request &req, httplib::Response &res)
											   {
			Current = {state, req.remote_addr, req.is_connection_closed, &Access, req.get_header_value("Host"), &HostNames};
			return Admit(req, res) ? httplib::Server::HandlerResponse::Unhandled : httplib::Server::HandlerResponse::Handled; });
		for (const auto &route : Routes)
			route(*listener.Http);
		if (!listener.Http->bind_to_port(address, Port))
			return false;
		httplib::Server *http = listener.Http.get();
		listener.Thread = std::thread([http]
									  { http->listen_after_bind(); });
		Listeners.push_back(std::move(listener));
		return true;
	}

	static void Close(Listener &listener)
	{
		listener.State->Closing = true;
		listener.Http->stop();
		if (listener.Thread.joinable())
			JoinPumpingMessages(listener.Thread);
	}

	void CloseAll()
	{
		std::lock_guard lock(ListenersMutex);
		Running = false;
		for (Listener &listener : Listeners)
			Close(listener);
		Listeners.clear();
	}
};

AIMPRemoteControlServer::AIMPRemoteControlServer(std::vector<std::unique_ptr<IApiController>> commands, AccessControl &access,
												 OwnHostNames &hostNames, NetworkWatcher &network, ListenerStatus &listenerStatus,
												 MessageLocalizer localize)
	: FImpl(std::make_unique<Impl>(std::move(commands), access, hostNames, network, listenerStatus, std::move(localize))) {}

AIMPRemoteControlServer::~AIMPRemoteControlServer() { Stop(); }

bool AIMPRemoteControlServer::Start(unsigned short port)
{
	{
		std::lock_guard lock(FImpl->ListenersMutex);
		FImpl->Port = port;
		FImpl->Running = true;
	}
	return true;
}

void AIMPRemoteControlServer::OnBindFailure(std::function<void(const std::string &address, unsigned short port)> handler)
{
	std::lock_guard lock(FImpl->ListenersMutex);
	FImpl->BindFailure = std::move(handler);
}

void AIMPRemoteControlServer::Stop()
{
	if (FImpl)
		FImpl->CloseAll();
}
