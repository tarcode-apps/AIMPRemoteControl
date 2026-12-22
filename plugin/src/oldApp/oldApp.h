#pragma once

#include <memory>

class IAIMPCore;
class IApiController;
class NetworkWatcher;
class SharedSettings;
class SleepTimer;
class StateUpdateEvents;
struct Settings;

namespace player
{
	struct PlayerFeatures;
}

// The old Android app, which is updated no more: its frozen protocol (docs/remote-control-protocol.md) with the
// commands of rpcApi/, the Digest login it is asked for and its search of the network by UDP. Everything of it is in
// this folder. The rest of the plugin comes here in two places: plugin.cpp for this class and the options page
// for the tab (oldAppTab.h). With the two and the settings of the app gone, the folder can go.
class OldApp
{
public:
	OldApp();
	~OldApp();

	OldApp(const OldApp &) = delete;
	OldApp &operator=(const OldApp &) = delete;

	// Before the server is made. The search of the network answers where the watcher says, once that is started.
	void Start(IAIMPCore *core, const player::PlayerFeatures &features, const SharedSettings &settings, StateUpdateEvents &events,
			   SleepTimer &timer, NetworkWatcher &network);
	// What the server answers of the protocol, while the settings have the app turned on: 404 otherwise.
	std::unique_ptr<IApiController> Routes();
	// To call when the settings change, before the watcher is told of them.
	void ApplySettings(const Settings &settings);
	// After the server has stopped: its requests come here.
	void Stop();

private:
	struct Impl;
	std::unique_ptr<Impl> FImpl;
};
