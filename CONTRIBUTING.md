# Contributing

**A bug:** fill in the [bug report](../../issues/new?template=bug_report.yml), in English or Russian. A vulnerability is
reported [privately](SECURITY.md).

**A change:** open an issue before a large one, to agree on it first. Send the pull request to `main`, one change in
each, with the tests of what it touches. [AGENTS.md](AGENTS.md) holds the constraints and conventions of the code, for
people as well; these matter most:

- The protocol of the old Android app is [frozen](docs/remote-control-protocol.md).
- `plugin/third_party/` is never edited.
- What the user reads is translated into every language there is.

## Building

### The plugin

Clone with `--recurse-submodules`. Windows needs Visual Studio 2022+ with the C++ workload; Linux needs GCC 13+ (or
Clang with C++20 including `std::format`), CMake ≥ 3.28 and Ninja.

```powershell
.\plugin\build-windows.ps1       # Release, x64 + x86; -Arch x64|x86, -Config Release|Debug, -Clean
```

```bash
./plugin/build-linux.sh            # Release; --debug, --clean
```

Artifacts land in `plugin/dist/<platform>/` together with `Langs` and `THIRD-PARTY-NOTICES.txt`. AIMP keeps the DLL
loaded, so close the player before rebuilding.

For the daily round there is one script per platform: it closes AIMP, links `aimp_remote_control` in the player's
`Plugins` folder to `plugin/dist/<platform>/` (once), builds and starts AIMP again. It finds the installed player itself
and builds for its architecture; set `AIMP_DIR` for another one.

```powershell
.\plugin\deploy-windows.ps1     # -Config Debug, -NoStart, -Force
```

```bash
./plugin/deploy-linux.sh        # --debug, --no-start, --force; /opt/aimp by default
```

The AIMP in WSL is deployed from Windows with `.\plugin\deploy-wsl.ps1` (same options as `deploy-windows.ps1`, and
`-Clean` for a full rebuild). It copies the sources to `~/.cache/aimp-remote-control` on the disk of WSL, where a build
is several times faster than on `/mnt/c`, runs `deploy-linux.sh` there and starts the player through a `wsl.exe` that
stays open with it. Edit the sources in the repository only: every run brings the copy in step.

After moving the repository, `-Force` / `--force` points the links at the new place; a real folder found where a link
belongs is renamed, not removed.

### The web client

The client in [web-client/](web-client/) is a Next.js app (App Router, static export) built separately from the plugin;
the plugin serves its build as `wwwroot/`. It needs Node 24 or later.

```bash
cd web-client
npm install
npm run build            # web-client/out/
npm run lint             # CI runs it before the build
npm run dev              # localhost:3334, with /api rewritten to the player on 3333
npm run render-app-icons # the pictures of the icon, from app/icon.svg; run when it changes
```

The plugin looks for `wwwroot/` next to its binary; the deploy scripts link `plugin/dist/<platform>/wwwroot` at
`web-client/out`, so a client build shows up without copying. The link survives plugin rebuilds: the build scripts clear
`plugin/dist/<platform>/` without touching junctions and symlinks.

### The Android app

Android Studio opens [android/](android/) as a project. From a shell, in that folder, with a JDK 17 or later in
`JAVA_HOME` (the build itself runs on the JDK 25 that Gradle finds or downloads):

```bash
./gradlew assembleDebug        # app/build/outputs/apk/debug/
./gradlew testDebugUnitTest    # the unit tests
./gradlew lintRelease
```

## Testing

The unit tests cover the code that needs no player:

```powershell
.\plugin\test-windows.ps1        # -Arch x64|x86, -Config Release|Debug, -Clean
```

```bash
./plugin/test-linux.sh             # --debug, --clean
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
for Debug first and leave AIMP stopped, for the debugger to start it; Visual Studio's run no deploy, so run the script
first. Both start `C:\Program Files\AIMP\AIMP.exe`: with a player elsewhere, change the path in the configuration.
Debugging in WSL needs `gdb` in the distro (`sudo apt-get install -y gdb`).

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
| `docs/remote-control-protocol.md` | the old app's protocol, frozen                                                                                                                                                    |
| `docs/web-api.md`                 | the web client's `/api/v1`                                                                                                                                                        |
| `docs/android-bridge.md`          | the contract between the app and the web client in its web view                                                                                                                   |
| `RELEASING.md`                    | how the plugin and the app are released, the key of the app                                                                                                                       |
| `docs/catalog/`                   | files for the entry in the AIMP addons catalog                                                                                                                                    |
