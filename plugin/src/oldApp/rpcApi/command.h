#pragma once

#include <functional>
#include <string>

#include <nlohmann/json.hpp>

#include "server/apiController.h"

namespace rpcapi
{
	using RpcMethod = std::function<nlohmann::json(const nlohmann::json &params)>;

	// Where a command puts what it answers: a method of /RPC_JSON, or a path of its own beside it.
	class ICommandRouteBuilder
	{
	public:
		virtual ~ICommandRouteBuilder() = default;
		virtual void MapRpc(const std::string &name, RpcMethod method) = 0;
		virtual void MapGet(const std::string &pathPattern, HttpGetHandler handler) = 0;
		virtual void MapUpload(const std::string &pathPattern, HttpUploadHandler handler) = 0;
	};

	class ICommand
	{
	public:
		virtual ~ICommand() = default;
		virtual void Register(ICommandRouteBuilder &endpoints) = 0;
	};
}
