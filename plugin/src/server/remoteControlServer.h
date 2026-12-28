#pragma once

#include <functional>
#include <memory>
#include <string>
#include <vector>

class AccessControl;
class IApiController;
class ListenerStatus;
class NetworkWatcher;
class OwnHostNames;

using MessageLocalizer = std::function<std::string(const std::string &keyPath)>;

class AIMPRemoteControlServer
{
public:
	static constexpr unsigned short DefaultPort = 3333;

	// The server tells `hostNames` the addresses it listens on.
	AIMPRemoteControlServer(std::vector<std::unique_ptr<IApiController>> commands, AccessControl &access, OwnHostNames &hostNames,
							NetworkWatcher &network, ListenerStatus &listenerStatus, MessageLocalizer localize);
	~AIMPRemoteControlServer();

	AIMPRemoteControlServer(const AIMPRemoteControlServer &) = delete;
	AIMPRemoteControlServer &operator=(const AIMPRemoteControlServer &) = delete;

	bool Start(unsigned short port = DefaultPort);
	void OnBindFailure(std::function<void(const std::string &address, unsigned short port)> handler);
	void Stop();

private:
	struct Impl;
	std::unique_ptr<Impl> FImpl;
};
