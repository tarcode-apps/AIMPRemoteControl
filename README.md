# AIMP Remote Control

An open-source plugin for remote control of [AIMP](https://www.aimp.ru/) over the local network: from a browser on a
mobile, a tablet or another computer, from the Android app of this repository, or from the old **AIMP Remote Control**
Android app. It runs on both the Windows and the Linux builds of AIMP.

Not affiliated with the AIMP or the old app authors.

![The web client in a browser](docs/catalog/aimp_remote_control_web_en.png)

## Features

- **Playlists:** every playlist of the player with its groups, covers and ratings; search in a playlist or across all of
  them; sorting, moving and removing tracks, and deleting their files where allowed.
- **Player:** playback, seeking, volume, shuffle and repeat, synced lyrics, track information, radio capture.
- **Queue, sleep timer, sound effects** with the equalizer and its presets.
- **Favorites**, kept on your device.
- **Adding music:** files of the player's computer, URLs, and uploads: drop files or whole folders from your device onto
  a playlist.
- **Downloading** tracks to your device.

## Clients

**A browser:** open `http://<address>:3333/`, the address is in the plugin's options (see [Setup](#setup)). It fits a
mobile as well as a wide screen, follows the system's light or dark theme and speaks English and Russian. Everything
above is there; the API behind it is documented in [docs/web-api.md](docs/web-api.md).

**The Android app** in [android/](android/), for Android 8 and later with Android System WebView 111 or later. It shows
the same web client, loaded from the player, and adds what a browser cannot: a list of players, found on the local
network or added by hand; a notification with the playing track and its controls, on the lock screen too; the volume
rocker for the player's volume; lowering the volume or pausing while a call rings; downloads and uploads that go on in
the background; notifications of the devices that ask to be let in. It needs the plugin 3.0 or later. How it works is in
[docs/android-app-plan.md](docs/android-app-plan.md), the bridge between the app and the web client in
[docs/android-bridge.md](docs/android-bridge.md).

**The old AIMP Remote Control app.** The old Android app (2.0.31) works with this plugin unchanged: the plugin speaks
the protocol of the original one, documented in [docs/remote-control-protocol.md](docs/remote-control-protocol.md).
Playlists, queue, playback, the equalizer, covers, lyrics, the file browser, uploads, downloads and the timer all work
as the app expects. A player the plugin is installed on anew answers the app only once it is allowed on the _Old app_
tab of the plugin's options; one that had the plugin before keeps answering it. The app is no longer maintained and has
been removed from Google Play, and its [official site](https://aimpremote.blogspot.com) has no APK; in practice it is
found in the [4PDA thread](https://4pda.to/forum/index.php?showtopic=499539). Its protocol stays frozen, so new features
come to the browser and the new app.

## Security

The player decides which devices control it, in one of two modes:

- **With approval**, the mode of a new installation: a device asks to be let in and controls the player once you allow
  it, at the player's computer or from a device you let manage the connections. Each device has permissions of its own,
  and its access can be revoked.
- **Open:** every device of the network controls the player, with the default permissions.

The permissions are browsing the computer's files, deleting tracks from disk, downloading and uploading tracks, the
timer and managing the connections. An excluded network interface has no open port at all.

The traffic is plain HTTP and is not encrypted: the approval keeps out the devices that merely are in the network, not
one that listens to it.

The old Android app knows no approval. It is let in by a switch of its own, with a password (HTTP Digest) if you set
one, and has the default permissions; it reaches the file browser through its upload menu, so there it needs both
browsing and uploading.

## Requirements

|         | Required                                                                                                   |
| ------- | ---------------------------------------------------------------------------------------------------------- |
| AIMP    | 5.00 or later                                                                                              |
| Windows | 10 or later, 32-bit or 64-bit                                                                              |
| Linux   | 64-bit, glibc 2.38 and the libstdc++ of GCC 13 or later: Ubuntu 24.04, Debian 13, Fedora 39, Linux Mint 22 |

The plugin does not start in an older player or on an older system, although AIMP itself runs on systems older than
these.

Two features need a newer player: shuffling a playlist by groups needs AIMP 5.10, and marking the tracks whose files the
player did not find needs AIMP 6.0.

Tested with AIMP 5.00 to 5.40 on Windows and AIMP 6.0 on Windows and Linux.

## Installation

1. Download `aimp_remote_control.aimppack` from [Releases](../../releases).
2. Open it with AIMP: double-click it or drop it onto the player. If double-clicking does nothing, open _Options →
   Plugins_ and click _install_. The package contains the builds for all platforms; AIMP picks the right one.
3. Enable the plugin in _Options → Plugins_, then open `http://<address>:3333/` in a browser (see [Setup](#setup)).

## Setup

Open _Options → Plugins → Remote Control_:

- **Access**, the first tab:
  - _Connection_ names the player, as a browser and the app show it (the computer's name unless set), and lists the
    addresses the server listens on — open one in a browser as `http://<address>:3333/`, or enter it in the app, which
    can also discover the player on the local network. Untick an interface to stop listening on it. An address whose
    port another program has taken is marked as such.
  - _Access mode_ — with approval or open, see [Security](#security). A player that had the plugin before 3.0 stays open
    unless it had a password.
  - _Default permissions_ — what a device may do beyond playback where it has no permissions of its own: every device in
    the open mode and the old app. They are also what a new device is offered when you allow it. Only downloading tracks
    is on by default.
- **Devices** — those waiting to be allowed and those connected. _Allow…_ opens the window of a device, where you name
  it and choose its permissions; they can be changed later, and the access revoked. What is done on this tab is done at
  once, not when the options are applied. A request for access is told by a notification, which the checkbox under the
  lists turns off.
- **Updates** — once a day the plugin asks GitHub whether a newer release is out, through the player's own HTTP client:
  the request carries nothing but the player's usual User-Agent, which names AIMP's version and the operating system.
  _Check now_ asks at once, the automatic check on or off. A newer version shows on the options page and on the player's
  card in a browser, where it can be skipped.
- **Old app** — whether the old Android app is let in, and the username and password it is asked for. The password is
  the old app's alone: a browser is let in by the access mode.

Ports: TCP `3333` (control, from a browser and from the app), UDP `3332` (discovery for the old app). Make sure the
firewall lets AIMP accept connections on them.

## Building

Clone with `--recurse-submodules`. Windows needs Visual Studio 2022+ with the C++ workload; Linux needs GCC 13+ (or
Clang with C++20 including `std::format`), CMake ≥ 3.28 and Ninja.

```powershell
.\plugin\build-windows.ps1       # Release, x64 + x86
```

```bash
./plugin/build-linux.sh            # Release
```

Artifacts land in `plugin/dist/<platform>/` together with `Langs` and `THIRD-PARTY-NOTICES.txt`. AIMP keeps the DLL
loaded, so close the player before rebuilding.

For the daily round there is one script per platform: it closes AIMP, links the player's `Plugins` folder at
`plugin/dist/<platform>/` (once), builds and starts AIMP again. It finds the installed player itself and builds for its
architecture; set `AIMP_DIR` for another one.

```powershell
.\plugin\deploy-windows.ps1     # -Config Debug, -NoStart, -Force
```

```bash
./plugin/deploy-linux.sh        # --debug, --no-start, --force; /opt/aimp by default
```

The AIMP in WSL is deployed from Windows with `.\plugin\deploy-wsl.ps1` (same options as `deploy-windows.ps1`); it runs
`deploy-linux.sh` there and starts the player through a `wsl.exe` that stays open with it.

After moving the repository, `-Force` / `--force` points the links at the new place; a real folder found where a link
belongs is renamed, not removed.

### Building the web client

The client in [web-client/](web-client/) is a Next.js app (App Router, static export) built separately from the plugin;
the plugin serves its build as `wwwroot/`.

```bash
cd web-client
npm install
npm run build            # web-client/out/
npm run dev              # localhost:3334, with /api rewritten to the player on 3333
npm run render-app-icons # the pictures of the icon, from app/icon.svg; run when it changes
```

The plugin looks for `wwwroot/` next to its binary; the deploy scripts link `plugin/dist/<platform>/wwwroot` at
`web-client/out`, so a client build shows up without copying. The link survives plugin rebuilds: the build scripts clear
`plugin/dist/<platform>/` without touching junctions and symlinks.

### Testing

The unit tests cover the code that needs no player:

```powershell
.\plugin\test-windows.ps1        # -Arch x64|x86, -Config Release|Debug
```

```bash
./plugin/test-linux.sh             # --debug
```

The other tests run against a throwaway copy of the installed AIMP, so close your own first. Those of the plugin's API:

```bash
cd plugin/tests-api
npm ci
npm test
```

[plugin/tests-api/README.md](plugin/tests-api/README.md) tells what they need, and
[plugin/tests-matrix](plugin/tests-matrix/README.md) runs them against every version of AIMP the plugin supports. Those
of the client in a browser are `npm run e2e` in `web-client/`, see [web-client/e2e/README.md](web-client/e2e/README.md).

## Debugging

The binary cannot run on its own: you debug it inside AIMP. Both IDEs carry the same two configurations, _AIMP
(Windows)_ and _AIMP (WSL)_ — VS Code in [.vscode/launch.json](.vscode/launch.json), Visual Studio in
[plugin/launch.vs.json](plugin/launch.vs.json), with the `plugin/` folder opened. The VS Code ones run the deploy script
for Debug first and leave AIMP stopped, for the debugger to start it. Debugging in WSL needs `gdb` in the distro
(`sudo apt-get install -y gdb`).

[AIMPRemoteControl.code-workspace](AIMPRemoteControl.code-workspace) opens the plugin, the web client and the Android
app in one VS Code window, each as a folder with its own configurations: _Next Dev_ runs the client from the dev server,
_Web client in AIMP_ builds it into `web-client/out`, which the deployed plugin serves, and opens it there; _AIMP + Next
Dev_ runs the plugin under the debugger with the client beside it. The task _Deploy Android app_ builds the debug app
with [android/deploy.ps1](android/deploy.ps1), installs it over adb on the device, or on the emulator it starts when
there is none, and starts it.

Breakpoints bind only against the symbols of the binary AIMP actually loaded: on Windows the `.pdb` has to sit next to
the DLL — the build script copies it into `plugin/dist/` whenever it exists — and on Linux `strip` runs for Release
only, so build with `--debug`.

## Project layout

| Path                              | What                                                                                                                                                                              |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `plugin/src/plugin.cpp`           | AIMP plugin entry point, wiring of servers and commands                                                                                                                           |
| `plugin/src/server/`              | HTTP server (one listener per allowed address), the rules of who reaches it, mDNS announcement                                                                                    |
| `plugin/src/access/`              | who may use the `/api`: the sessions of the devices, their requests to be let in, tickets, the access mode                                                                        |
| `plugin/src/ui/`                  | what the plugin shows in the player: options page, its tab of the devices and dialogs, tray icon and notifications                                                                |
| `plugin/src/player/`              | protocol-neutral operations on the player: playlists, playback, queue, effects, search, covers, lyrics, files, uploads, sleep timer, what changes in it; shared by both protocols |
| `plugin/src/oldApp/`              | the old Android app: its frozen protocol (`rpcApi/`, a class per RPC method / HTTP endpoint), Digest login, UDP discovery, options tab                                            |
| `plugin/src/webApi/`              | the `/api/v1` of the web client: one controller per resource                                                                                                                      |
| `plugin/src/helpers/`             | AIMP SDK plumbing, encodings, hashes, system utilities such as the network watcher                                                                                                |
| `plugin/src/updates/`             | the check for a newer release of the plugin on GitHub                                                                                                                             |
| `plugin/Langs/`                   | localization of the options page and of the messages                                                                                                                              |
| `web-client/`                     | the web client (Next.js, static export); builds into `web-client/out/`                                                                                                            |
| `web-client/e2e/`                 | tests of the client in a browser against a throwaway AIMP (Playwright)                                                                                                            |
| `android/`                        | the Android app (Kotlin, Jetpack Compose); `android/deploy.ps1` builds and installs it                                                                                            |
| `plugin/tests/`                   | unit tests of the code that needs no player; `test-windows.ps1` / `test-linux.sh` run them                                                                                        |
| `plugin/tests-api/`               | tests of the web API and of the old app's protocol against a throwaway AIMP (Playwright)                                                                                          |
| `plugin/tests-matrix/`            | runs `plugin/tests-api/` against every supported version of AIMP                                                                                                                  |
| `docs/remote-control-protocol.md` | the app's protocol, frozen                                                                                                                                                        |
| `docs/web-api.md`                 | the web client's `/api/v1`                                                                                                                                                        |
| `docs/android-app-plan.md`        | the Android app: features, architecture, stages                                                                                                                                   |
| `docs/android-bridge.md`          | the contract between the app and the web client in its web view                                                                                                                   |
| `docs/catalog/`                   | files for the entry in the AIMP addons catalog                                                                                                                                    |

## License

[MIT](LICENSE.txt). Bundled third-party libraries keep their own licenses; their texts are collected into
`THIRD-PARTY-NOTICES.txt` (generated at build time, shipped with every release).

[plugin/third_party/aimp-sdk](plugin/third_party/aimp-sdk) is the official AIMP SDK, © Artem Izmaylov
([aimp.ru](https://www.aimp.ru/)), vendored unchanged. It ships without an explicit license text and is not covered by
this project's MIT license.
