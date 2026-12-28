#include "reverseDns.h"

#include <algorithm>
#include <atomic>
#include <chrono>

#include <asio.hpp>

#ifdef _WIN32
#include <windns.h>
#else
#include <arpa/nameser.h>
#include <nlohmann/json.hpp>
#include <resolv.h>
#endif

namespace
{
	// `4.3.2.1.in-addr.arpa` for 1.2.3.4.
	std::string ReverseName(const asio::ip::address_v4 &address)
	{
		const asio::ip::address_v4::bytes_type bytes = address.to_bytes();
		return std::to_string(bytes[3]) + "." + std::to_string(bytes[2]) + "." + std::to_string(bytes[1]) + "." +
			   std::to_string(bytes[0]) + ".in-addr.arpa";
	}

#ifdef _WIN32
	// Windows itself waits 12 seconds for a name server that is not there.
	constexpr DWORD AnswerTimeout = 3000;

	struct Query
	{
		DNS_QUERY_RESULT Result = {};
		DNS_QUERY_CANCEL Cancel = {};
		HANDLE Completed = CreateEventW(nullptr, TRUE, FALSE, nullptr);
		std::atomic<bool> Cancelled = false;

		~Query()
		{
			if (Completed)
				CloseHandle(Completed);
		}

		void CancelOnce()
		{
			if (WaitForSingleObject(Completed, 0) == WAIT_TIMEOUT && !Cancelled.exchange(true))
				DnsCancelQuery(&Cancel);
		}
	};

	void WINAPI OnCompleted(PVOID context, PDNS_QUERY_RESULT)
	{
		SetEvent(static_cast<Query *>(context)->Completed);
	}

	std::string ToUtf8(const wchar_t *text)
	{
		const int size = WideCharToMultiByte(CP_UTF8, 0, text, -1, nullptr, 0, nullptr, nullptr);
		std::string result(size > 0 ? static_cast<std::size_t>(size - 1) : 0, '\0');
		if (size > 1)
			WideCharToMultiByte(CP_UTF8, 0, text, -1, result.data(), size, nullptr, nullptr);
		return result;
	}
#else
	constexpr std::chrono::seconds AnswerTimeout{3};
	constexpr const char *ResolvedSocket = "/run/systemd/resolve/io.systemd.Resolve";
	// SD_RESOLVED_DNS | SD_RESOLVED_NO_SYNTHESIZE | SD_RESOLVED_NO_CACHE: the name servers alone, without the
	// computer's own name, which systemd-resolved answers with for the computer's addresses.
	constexpr int ResolvedFlags = 1 | 1 << 11 | 1 << 12;
	constexpr std::size_t MaxReplySize = 64 * 1024;

	// Asks systemd-resolved over its own interface, `socket` being connected to it.
	std::optional<std::vector<std::string>> AskResolved(asio::io_context &io, asio::local::stream_protocol::socket &socket,
														const asio::ip::address_v4 &address, const std::stop_token &stop)
	{
		const asio::ip::address_v4::bytes_type bytes = address.to_bytes();
		std::string request = nlohmann::json{
			{"method", "io.systemd.Resolve.ResolveAddress"},
			{"parameters", {{"family", AF_INET}, {"address", nlohmann::json::array({bytes[0], bytes[1], bytes[2], bytes[3]})}, {"flags", ResolvedFlags}}},
		}.dump();
		// A message ends with a zero byte.
		request.push_back('\0');
		std::error_code ec;
		asio::write(socket, asio::buffer(request), ec);
		if (ec)
			return std::nullopt;

		std::string reply;
		std::size_t length = 0;
		asio::async_read_until(socket, asio::dynamic_buffer(reply, MaxReplySize), '\0', [&](std::error_code error, std::size_t size)
							   { length = error ? 0 : size; });
		{
			const std::stop_callback onStop(stop, [&io]
											{ io.stop(); });
			io.run_for(AnswerTimeout);
		}
		if (length == 0)
			return std::nullopt;
		const nlohmann::json answer = nlohmann::json::parse(reply.begin(), reply.begin() + static_cast<std::ptrdiff_t>(length - 1), nullptr, false);
		if (!answer.is_object() || !answer.contains("parameters") || !answer["parameters"].is_object())
			return std::nullopt;
		const nlohmann::json &parameters = answer["parameters"];
		std::vector<std::string> names;
		if (const auto error = answer.find("error"); error != answer.end())
		{
			// The name servers' own answer that there is no such name (the code 3) or no such record of it; any
			// other error is theirs not answering.
			const bool noName = *error == "io.systemd.Resolve.DNSError" && parameters.contains("rcode") && parameters["rcode"] == 3;
			if (noName || *error == "io.systemd.Resolve.NoSuchResourceRecord")
				return names;
			return std::nullopt;
		}
		const auto found = parameters.find("names");
		if (found == parameters.end() || !found->is_array())
			return std::nullopt;
		for (const nlohmann::json &item : *found)
			if (item.is_object() && item.contains("name") && item["name"].is_string())
				names.push_back(item["name"].get<std::string>());
		return names;
	}

	std::optional<std::vector<std::string>> AskResolver(const std::string &name)
	{
		struct __res_state state = {};
		if (res_ninit(&state) != 0)
			return std::nullopt;
		state.retrans = 1;
		state.retry = 1;
		unsigned char answer[NS_PACKETSZ * 4];
		// The length is that of the whole answer, of which a longer one is cut to the buffer.
		const int length = std::min<int>(res_nquery(&state, name.c_str(), ns_c_in, ns_t_ptr, answer, sizeof(answer)), sizeof(answer));
		std::optional<std::vector<std::string>> names;
		ns_msg message;
		if (length > 0 && ns_initparse(answer, length, &message) == 0)
		{
			names.emplace();
			for (int i = 0; i < ns_msg_count(message, ns_s_an); ++i)
			{
				ns_rr record;
				char host[NS_MAXDNAME];
				if (ns_parserr(&message, ns_s_an, i, &record) == 0 && ns_rr_type(record) == ns_t_ptr &&
					dn_expand(ns_msg_base(message), ns_msg_end(message), ns_rr_rdata(record), host, sizeof(host)) >= 0)
					names->emplace_back(host);
			}
		}
		// The name servers' own answer that there is no such name or no such record of it.
		else if (length < 0 && (state.res_h_errno == HOST_NOT_FOUND || state.res_h_errno == NO_DATA))
			names.emplace();
		res_nclose(&state);
		return names;
	}
#endif
}

std::optional<std::vector<std::string>> LookUpPtrNames(const std::string &ipv4, std::stop_token stop)
{
	std::error_code ec;
	const asio::ip::address_v4 address = asio::ip::make_address_v4(ipv4, ec);
	if (ec || stop.stop_requested())
		return std::nullopt;
	const std::string name = ReverseName(address);

#ifdef _WIN32
	const std::wstring wideName(name.begin(), name.end());
	Query query;
	// Without the event nothing tells when the query has let go of `query`.
	if (!query.Completed)
		return std::nullopt;
	query.Result.Version = DNS_QUERY_RESULTS_VERSION1;
	DNS_QUERY_REQUEST request = {};
	request.Version = DNS_QUERY_REQUEST_VERSION1;
	request.QueryName = wideName.c_str();
	request.QueryType = DNS_TYPE_PTR;
	// Wire only: asked about one of its own addresses, Windows answers with the computer's name otherwise.
	request.QueryOptions = DNS_QUERY_WIRE_ONLY | DNS_QUERY_BYPASS_CACHE;
	request.pQueryCompletionCallback = OnCompleted;
	request.pQueryContext = &query;

	DNS_STATUS status = DnsQueryEx(&request, &query.Result, &query.Cancel);
	if (status == DNS_REQUEST_PENDING)
	{
		{
			const std::stop_callback onStop(stop, [&query]
											{ query.CancelOnce(); });
			if (WaitForSingleObject(query.Completed, AnswerTimeout) == WAIT_TIMEOUT)
				query.CancelOnce();
			// A cancelled query completes too.
			WaitForSingleObject(query.Completed, INFINITE);
		}
		status = query.Result.QueryStatus;
	}
	std::vector<std::string> names;
	if (status == ERROR_SUCCESS)
		for (PDNS_RECORD record = query.Result.pQueryRecords; record; record = record->pNext)
			if (record->wType == DNS_TYPE_PTR && record->Data.PTR.pNameHost)
				names.push_back(ToUtf8(record->Data.PTR.pNameHost));
	if (query.Result.pQueryRecords)
		DnsRecordListFree(query.Result.pQueryRecords, DnsFreeRecordList);
	// The name servers' own answer that there is no such name or no such record of it is an answer too.
	if (status == ERROR_SUCCESS || status == DNS_ERROR_RCODE_NAME_ERROR || status == DNS_INFO_NO_RECORDS)
		return names;
	return std::nullopt;
#else
	asio::io_context io;
	asio::local::stream_protocol::socket resolved(io);
	resolved.connect(asio::local::stream_protocol::endpoint(ResolvedSocket), ec);
	// systemd-resolved does not run everywhere.
	return ec ? AskResolver(name) : AskResolved(io, resolved, address, stop);
#endif
}
