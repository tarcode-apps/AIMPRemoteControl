# Agent guide

Instructions for AI coding agents (and a fast on-ramp for contributors). Start with [README.md](README.md) for what the
project is and [CONTRIBUTING.md](CONTRIBUTING.md) for building, testing and debugging it; this file adds the constraints
and conventions that are not obvious from the code.

## What matters most

- **The wire protocol is frozen.** The old Android app (v2.0.31) is unmaintained and will never update, so compatibility
  with it is the prime directive. [docs/remote-control-protocol.md](docs/remote-control-protocol.md) is the contract —
  read it before changing anything in `plugin/src/oldApp/` or the server. The `Version` command must keep reporting
  protocol version `1.2.0.5`; deliberate differences from the original plugin are called out in the protocol doc.
- **Never edit `plugin/third_party/`.** Libraries are git submodules; `plugin/third_party/aimp-sdk` is the official AIMP
  SDK vendored unchanged (and has no explicit license — see README). Work around SDK quirks from outside:
  `plugin/third_party/shims/` and the cairo stub in `plugin/CMakeLists.txt` show how.
- **Do not mask errors.** No defensive try/catch with silent fallbacks around data that is simply broken (e.g. a
  malformed localization format string should fail loudly, not degrade quietly). Report problems; don't paper over them.
- **Exactly one export.** The binary must export `AIMPPluginGetHeader` and nothing else (`plugin/src/plugin.def` on
  Windows, `plugin/src/plugin.map` on Linux; hidden visibility elsewhere). The build scripts verify this — keep that
  check green.
- **The server is a plain static server.** Everything under `wwwroot/` is served by request path, falling back to
  `<path>/index.html`, then to `404.html` sent with status 404, then to a bare 404; anything resolving outside
  `wwwroot/` is refused. Endpoints of the frozen protocol are registered explicitly and match before the static
  fallback, which is registered last on purpose. Client-side routes survive a reload because the static export emits
  `<route>/index.html` for every page.
- **The compiler's runtime is linked statically**: `/MT` on Windows (`AIMP_MSVC_STATIC_RUNTIME`), as the plugin ships to
  machines without the VC++ Redistributable, and libstdc++ with libgcc on Linux, where the system's may be older than
  the compiler. Don't add dependencies that break this.
- **The systems are newer than the player's own.** Windows 10 and later: `IsSupportedSystem` in `plugin.cpp` keeps the
  plugin from starting on Windows 8, and Windows 7 cannot load it, as the compiler's library imports what it lacks.
  Linux with glibc 2.38: glibc is the system's, and a plugin built on a newer one may ask for more, so CI builds on
  Ubuntu 24.04 and not on the latest. The README and `docs/catalog/` say so; keep them in step when the toolchain or the
  CI image changes.

## Building

The repository holds the plugin in `plugin/` (C++ sources, its tests, build scripts), the web client in `web-client/`,
the Android app in `android/` and the docs they share in `docs/`, with the AIMP addons catalog files in `docs/catalog/`.

Clone with `--recurse-submodules`; without the submodules the build fails on a missing header. Then, from the repo root:

- Windows (needs Visual Studio 2022+ with the C++ workload; the script finds the toolchain itself via vswhere):
  `.\plugin\build-windows.ps1` — Release for x64 + x86; options `-Arch x64|x86`, `-Config Release|Debug`, `-Clean`.
- Linux (GCC 13+, CMake ≥ 3.28, Ninja): `./plugin/build-linux.sh` — options `--debug`, `--clean`. Works in WSL too.

Artifacts land in `plugin/dist/<platform>/`: the binary plus `plugin/Langs/` and `THIRD-PARTY-NOTICES.txt` (generated at
configure time from the submodules' license files). CI (`.github/workflows/plugin.yml`, on `plugin-v*` tags and manual
dispatch) runs the same scripts and packages everything into an `.aimppack`. The plugin and the app are released apart,
by the tags `plugin-v<version>` and `android-v<version>`, as [RELEASING.md](RELEASING.md) tells. A release of the app
must never be GitHub's latest one: the links to the plugin on the forum and in the catalog are those of
`releases/latest`.

Notes:

- Source files under `plugin/src/` are globbed (`CONFIGURE_DEPENDS`) — adding or removing a file needs no CMake edits.
  They compile once into an object library (`AIMPRemoteControlCode`) that the plugin and the unit tests link.
- AIMP keeps the plugin binary loaded: **close the player before building** or the copy to `plugin/dist/` fails.
  `.\plugin\deploy-windows.ps1` / `./plugin/deploy-linux.sh` (`-Config Debug` / `--debug`, `-NoStart` / `--no-start`) do
  the whole round: close AIMP, link its `Plugins` folder at `plugin/dist/<platform>/` and `wwwroot` at `web-client/out`
  (once; anything else in their place stops them unless `-Force` / `--force`, which replaces links and renames anything
  else), build for the player's own architecture and start it again. The player is `AIMP_DIR`, else the running or
  installed one on Windows and `/opt/aimp` on Linux; enable the plugin in AIMP options once. `.\plugin\deploy-wsl.ps1`
  does the Linux round for the AIMP in WSL from Windows, in a copy of the sources on the disk of WSL that it brings in
  step on every run: building on `/mnt/<drive>` takes several times longer. The VS Code debug configs (`.vscode/`, on
  the repository) run them first; Visual Studio's (`plugin/launch.vs.json`, with `plugin/` opened, where its
  `CMakeLists.txt` is) exist for both Windows and WSL.
- The build scripts clear `plugin/dist/<platform>/` by deleting its entries **except reparse points**, so a developer's
  `wwwroot` link into `web-client/out` survives a rebuild. Do not simplify that back to `rm -rf` /
  `Remove-Item -Recurse` on the directory itself.
- `docs/catalog/` holds the files the AIMP addons catalog wants; the `package` job builds them into the
  `aimp_remote_control-catalog` artifact and fills in `{VERSION}` from `plugin/src/pluginInfo.h`. They are CRLF on
  purpose (`.gitattributes`) and `readme.txt` carries a UTF-8 BOM — it is read in Windows text editors. See
  `docs/catalog/README.md`.

## Verifying changes

Code that needs no player has unit tests in `plugin/tests/`: `.\plugin\test-windows.ps1` (same `-Arch`, `-Config`,
`-Clean` as the build) or `./plugin/test-linux.sh`. They build the `unit_tests` target in the plugin's own build folder,
so the plugin's objects compile once for both, and run the programs with CTest; CI runs them after the build. The build
scripts build the plugin target alone, so a plugin build never compiles the tests. Every `plugin/tests/*Tests.cpp` is a
program of its own (globbed, no CMake edit) that prints its checks through `plugin/tests/check.h` and exits non-zero on
a failure; it links the plugin's code, of which the linker takes only what the test calls. Keep to code with no AIMP SDK
calls; what talks to the player is tested against a running one, as below. The toolchain discovery both script pairs
share lives in `plugin/scripts/`.

The test bench is a running AIMP: by hand, or through the Playwright tests, each project's its own:

- `plugin/tests-api/` tests the web API and the frozen protocol (`npm test` there). It knows nothing of the web client
  and must not: its types of the API are its own (`lib/types.ts`), and the plugin serves a few pages of `wwwroot/`
  there.
- `plugin/tests-matrix/` runs `tests-api`, and nothing else, against every AIMP since 5.00, each a portable player made
  of its installer. What an older player does otherwise the tests tell by its build (`tests-api/lib/abilities.ts`, the
  one place of the tests that names builds), never by what the plugin says of the player: a plugin that takes a player
  for a lesser one must fail them, not have them skipped.
- `web-client/e2e/` tests the client in a browser (`npm run e2e` in `web-client/`), with the player and the fixtures of
  `plugin/tests-api/` (`@plugin-tests/…`).

Both start a throwaway copy of the installed AIMP with a clean profile and the built plugin, so your own AIMP must be
closed first and nothing of your profile is touched; the copy and all it needs land in `plugin/tests-api/runtime/`
(ignored). The README of each tells what a run needs and how the tests are laid out. Quick smoke test by hand (port
3333, method names are in the protocol doc):

```bash
curl -s -X POST http://localhost:3333/RPC_JSON \
  -d '{"jsonrpc":"2.0","id":1,"method":"GetPlayerControlPanelState"}'
```

The web client at `http://localhost:3333/` is the other bench; `npm run dev` in `web-client/` proxies to the same
player. UDP discovery answers on port 3332. When touching auth, payload limits, or upload paths, test the unhappy paths
too (wrong digest, oversized and chunked bodies, disabled permissions).

## Architecture in one minute

The player side and the client side are separate builds that meet in `wwwroot/`.

`plugin/src/plugin.cpp` is the entry point: it wires settings, the HTTP server (`server/remoteControlServer.*`, one
listener per allowed interface), the options page (`ui/optionsFrame.*`), one controller class per `/api/v1` resource
under `plugin/src/webApi/` (namespace `webapi`), which implement `IApiController` and map their routes through
`IEndpointRouteBuilder`, and the old app (`plugin/src/oldApp/`, below). `plugin/src/helpers/` holds building blocks that
mean nothing of the plugin: AIMP SDK plumbing (services, strings, properties, threads), encodings, hashes and system
utilities such as the network-interface watcher. What the plugin does with the player belongs in `plugin/src/player/`.

Two protocols share one player: `plugin/src/player/` holds protocol-neutral operations on AIMP (C++ types, AIMP
identifiers; the main thread unless a function says otherwise), and the adapter folders are thin layers over it —
`plugin/src/oldApp/rpcApi/` for the frozen `/RPC_JSON` (CRC ids, percentages, numeric error codes) and
`plugin/src/webApi/` for `/api/v1` ([docs/web-api.md](docs/web-api.md)). Legacy representation belongs in the legacy
adapter, never in `plugin/src/player/`.

Things that bite:

- **The old app is one folder.** Everything only the old Android app needs is in `plugin/src/oldApp/`: one command class
  per RPC method / HTTP endpoint in `rpcApi/` (namespace `rpcapi`; they implement `rpcapi::ICommand`), the JSON-RPC
  dispatch, the Digest login, the UDP discovery responder and the tab of the options page. The rest of the plugin comes
  there in two places: `plugin.cpp` for the class `OldApp` and `ui/optionsFrame.cpp` for the tab; removing the old app
  is removing the folder, those two places, `Settings::OldApp` and the tests of the folder's code. The server knows
  nothing of it: `OldApp` maps its routes, all outside `/api`, and gives the server the `IRequestGuard` that lets their
  requests in. A password opens nothing of `/api`. Whether the old app is on (`OldApp\Enabled`) and the access mode
  (`Access\Mode`) are decided once, at the first start with a profile: the old app is on for a profile an earlier plugin
  ran with and off for a new one; the mode is approval for a new profile and for one that had a password, open
  otherwise.

- **Thread affinity.** HTTP requests run on httplib worker threads, but AIMP SDK objects must be used on the player's
  main thread. Marshal with the helpers in `plugin/src/helpers/mainThreadRunner.h`: blocking `RunOnMainThread` for
  request handling, fire-and-forget `PostToMainThread` for notifications from background threads (blocking there can
  deadlock against `Finalize`).
- **AIMP SDK style.** COM-like: `QueryInterface`/`AddRef`/`Release`, `HRESULT` returns, `IAIMPString` for strings. Use
  the RAII/helper wrappers in `plugin/src/helpers/aimpHelper.h` rather than manual reference counting.
- **A playlist's settings are written by the group.** Its view, grouping and formatting are each the playlist's own or
  the player's general ones (`*_OVERRIDEN`). The player keeps what a playlist was given while a group is not its own,
  and brings it back with the group, so `player::SetPlaylistSettings` writes a group whole, never one value of it. The
  words of the menu of macros (`player/templateMacros.*`) are the player's, in its language, never the client's
  translations.
- **The ranges of the sound are told in one place**, `PlayerFeatures::Sound`, filled in `player/playerFeatures.cpp` by
  the player's build until the player tells them itself. The web API checks by it and hands it out
  (`GET /api/v1/effects/ranges`), the old app's percents are scaled by it, and the web client keeps no range of its own.
- **Long polling.** The old app keeps up to four `SubscribeOnAIMPStateUpdateEvent` requests pending (~10 min each) and
  opens a new TCP connection per request. Related: the digest-auth nonce lifetime (15 min) is deliberately longer than
  the long-poll timeout. Long polls and SSE streams each hold a worker, so they take a `requestScope::LongRequestSlot`
  (capped per client and per listener) and wait with `requestScope::Cancelled`, which ends them when their listener
  closes; `plugin/src/server/requestScope.h` explains the thread-local request context.
- **Limits are asymmetric.** JSON-RPC bodies are capped at 16 MB, only registered upload endpoints may receive up to 16
  GB (4 GB on x86, where httplib keeps body lengths in a 32-bit `size_t`), in at most `MaxUploadParts` parts. The cap is
  checked after authentication so an unauthorized client learns nothing about the limits; both checks still run in the
  pre-routing handler, which httplib calls before it buffers any body.
- **Other sites are refused first.** The pre-routing handler answers `403` to a request whose `Origin` is not its own
  `Host`, or the `X-Forwarded-Host` the Next dev proxy sets, and, where it answers without credentials, to a `Host` that
  is no address, `localhost` or a name of the computer (DNS rebinding): the frozen protocol without a password, and
  everything else in the open access mode. It does so before authentication, so that no challenge makes a browser ask
  for the password. In the approval mode no name is refused, so that a proxy with a domain of its own works; a request
  for access, the one thing done there without a token, carries the foreign name it came through
  (`requestScope::ForeignHost`), and whoever allows it is shown the name and asked again. The names of the computer are
  its own and the PTR names of its addresses (`plugin/src/server/ownHostNames.*`, `helpers/reverseDns.*`), asked on a
  thread of their own and for three seconds at most. The rules are in `plugin/src/server/requestOrigin.*`; both have
  unit tests.
- **The API answers by the access mode.** `plugin/src/access/` holds who may use `/api`: the sessions of the devices
  (bearer tokens, of which the profile keeps hashes), the requests of devices to be let in and the tickets that stand in
  for a token on a request without headers. `AccessControl` is the one door to them, for the server, the controllers and
  the options page, and has unit tests. In the open mode a request needs no session and has the default permissions,
  which are those of the options page; in the approval mode it is answered `401` with `WWW-Authenticate: Bearer`, on
  which no browser asks for a password. A handler asks `requestScope::Permissions()` what its request may do, never the
  settings: the answer is the session's. A revoked session ends its streams and uploads through
  `requestScope::Cancelled`. The routes a device uses before it has a session are mapped with `MapPublicApi` and take 4
  KB. Over plain HTTP another player may have the address, as in another network, so a device that sends its token by
  itself asks first for a proof that the player has its session (`POST /api/v1/access/proof`). The Android app does so
  (`SessionProof`, `PlayerHttp`); a browser cannot, its page being the address's own.
- **The devices are let in at the player.** The tab of the devices on the options page
  (`plugin/src/ui/optionsConnectionsTab.*`, with `optionsDeviceDialog.*` and `optionsDialog.*`) does what it is told at
  once, not when the options are applied. A form of the player's lays out its labels on Linux only once it is shown, so
  the window of a device has its heights in numbers and no text that wraps. `plugin/src/ui/accessNotifier.*` shows an
  icon in the system tray while a request waits and a notification for each new one; the player shows a notification
  only by a visible icon, and says it did even where the desktop has nothing to show one with. The icon is
  `plugin/resources/trayIcon.png`, which CMake writes into a header; it is drawn from the client's icon by
  `web-client/render-app-icons.mjs`, with the browsers' pictures of it.
- **Static is public, the API is not.** Any `GET`/`HEAD` that no explicit route claims skips authentication and falls
  through to the static handler, so a miss answers 404 instead of a challenge. Existence is deliberately not part of
  that test: gating it on the file would turn every unknown path into a login prompt, which is what browsers hit on
  `/.well-known/…` and `/apple-touch-icon.png`. `/RPC_JSON`, the uploads and the registered `MapGet` endpoints stay
  authenticated: those of `/api` by the access mode, those of the old app by its Digest login. Failed Digest credentials
  are limited to one verification per second per client address (`FailedAttemptInterval`); the limiter deliberately
  re-challenges instead of sleeping, because a sleep would tie up a worker thread from the same httplib pool the long
  polls already draw on. Digest takes `qop=auth` only, and an `nc` used twice is answered with `stale=true`, never a
  plain `401`: the old app sends repeats of its own, resends silently on `stale` and fails with "Unauthorized" on a
  plain challenge (verified against captures of the app). A download Android's DownloadManager resumes with the app's
  one header fails; that was accepted. The signed `uri` is compared to the request as a resource, not as text (the Next
  dev proxy drops an empty `?`), and a mismatch is a `400`, never a challenge: a challenge makes a browser ask for the
  password again. It is told only under a right signature: before that it would confirm the user name to anyone.
- **The web client.** `web-client/` is a Next.js app (App Router, `output: 'export'`), built separately from the plugin:
  `npm run build` writes `web-client/out/`, and the `web-client` job in CI packages that as the plugin's `wwwroot/`. The
  plugin build scripts never touch it. `trailingSlash: true` is load-bearing — it makes the export emit
  `<route>/index.html`, which is what the static lookup in `server/remoteControlServer.cpp` resolves. Its API lives
  under `/api` and is new — `/RPC_JSON` stays frozen for the old Android app. Licenses of the npm packages it bundles
  land in `out/_next/static/third-party-licenses.txt`; CI appends them to the `.aimppack`'s `THIRD-PARTY-NOTICES.txt`
  (the one in `plugin/dist/` covers `plugin/third_party/` only); the build fails on a package that ships no text of its
  licence. Its rules:
  - **Icons** are Material Symbols, one module of SVG data each,
    `import PlayArrowIcon from '@iconify-icons/material-symbols/play-arrow'` (the name of fonts.google.com with hyphens,
    `-outline` for the unfilled one), passed to `<Icon icon={…} />` and to menus and tables as that data, never as
    strings: only the imported ones reach the bundle.
  - **Every mutation call handles its failure where it is made**: a form or dialog shows `mutation.error`; an action
    without one passes `{ onError: showError }` from `useErrorToast()` (`.catch(showError)` for an async helper), which
    shows it in the one toast; a call that may fail unnoticed says why in a comment. There is no global error handler on
    purpose. A failure for want of the player is the one exception: queries wait for the player instead of failing, and
    `useErrorToast` leaves such a failure to the connection banner at the top (`app/_api/helpers/connection.ts`).
  - **Whatever reaches the API goes through `app/_api/helpers/transport.ts`**, never a `fetch`, an `EventSource` or an
    `<img src>` of its own: in the Android app the page has no login, and the API is reached through the app
    ([docs/android-bridge.md](docs/android-bridge.md)). The screens ask the transport what it can do — its optional
    members (`save`, `sendFiles`, `picker`, `access`, `leave`, `requestAccess`) and `direct` — and never whether they
    run in the app.
  - **A browser's session is the transport's as well** (`app/_api/helpers/browserSession.ts`): the token the player gave
    the device goes as a header on what the page asks, and what the browser asks by itself, the stream of events and a
    link to a file, takes a ticket first. The player answers a token it does not know as it answers none, and another
    player may have the address for a while, as the one of the end-to-end tests does, so the page never forgets its
    token by itself: the token goes with every request until another takes its place or the user leaves. The stream is
    opened after a request the page can read, since an `EventSource` does not tell a refusal from a loss, and the
    queries wait for its first opening, so that what changes while they are answered is told by it.
  - **What the client keeps of its own goes through `app/_storage/storage.ts`** (`usePersistedState` for a setting),
    never `localStorage`: in the app the app keeps it with the player. The one exception is the browser's side of the
    transport (`browserSession.ts`, `accessRequest.ts`): the token and the request under way are the browser's, and in
    the app the app holds the access.
  - **A key is told once**, in `app/_components/keys/shortcuts.ts`: whatever acts on it matches its event against that,
    and the menu item or the button that does the same takes it as `shortcut`, which is shown only where there is a
    keyboard. The keys are the player's own where a browser leaves them alone; one a browser acts on by itself, such as
    `Ctrl` with a digit, `Ctrl+Q`, `Ctrl+U` or `F4`, is not taken from it. `Ctrl+A` and `Ctrl+F` are taken because the
    browser's own do no good here: the page is an interface, and a list holds only the rows in view. `Ctrl+F` in a
    dialog, and on a screen without a list, stays the browser's. A key of a screen is taken with `useScreenKey`, which
    does not hear it under the player's sheet. `Space` pauses only where nothing nearer has a use for it (`unclaimed` of
    `useGlobalKey`): whatever takes it prevents its default, and a button is pressed by it only when the keyboard
    brought the focus there, not when a click left it (`keys/keyboardFocus.ts`).
  - **A class passed to a shared component never sets a property the component's own root class sets**: which of two
    rules of equal specificity wins depends on the order the bundler gives the stylesheets, which differs between dev
    and build. The components take custom properties instead (`--icon-size`, `--icon-fill`, `--icon-button-size`,
    `--icon-button-color`, …; each module names its own at the top).
- **Localization.** `plugin/Langs/*.lng` are UTF-16LE with BOM and CRLF line endings — preserve both, git treats them as
  binary. Keys used in code must exist in every language file; format placeholders (`{0}`) must survive translation.
  Error messages of both protocols share `[AIMPRemoteControlErrors]`, keyed by the `LocalizedRpcError` key or the
  `ApiError` code (camelCase, as on the wire); the English text lives only in `english.lng`. The options page takes its
  captions from `[AIMPRemoteControlOptionsForm]` by control name when it is built; the columns of its lists and the
  captions of the window of a device, which is a form of its own, it sets itself from the same section.

## Code conventions

- Match the surrounding code: naming, indentation (tabs in `plugin/src/` and `web-client/`), and its low comment density
  — comment only constraints the code cannot express.
- Some files historically have mixed line endings; don't reformat wholesale or touch lines unrelated to your change.
- Markdown is wrapped at 120 columns by Prettier (`.prettierrc.json` at the root and in `web-client/`; code blocks are
  left alone). Prettier is installed in `web-client/`: run `npx prettier --write ../README.md` and the like from there.
- C++20, no exceptions policy surprises: exceptions are used (`RpcError` maps to protocol error codes from the doc's
  Errors table); pick existing error codes, never invent new ones the old app doesn't know.
