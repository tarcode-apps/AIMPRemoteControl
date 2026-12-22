# Agent guide

Instructions for AI coding agents (and a fast on-ramp for contributors). Start with [README.md](README.md) for what the
project is; this file adds the constraints and conventions that are not obvious from the code.

## What matters most

- **The wire protocol is frozen.** The Android app (v2.0.31) is unmaintained and will never update, so compatibility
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
- **Windows Release links the CRT statically** (`AIMP_MSVC_STATIC_RUNTIME`, `/MT`): the plugin ships to machines without
  the VC++ Redistributable. Don't add dependencies that break this.
- **The systems are newer than the player's own.** Windows 10 and later: `IsSupportedSystem` in `plugin.cpp` keeps the
  plugin from starting on Windows 8, and Windows 7 cannot load it, as the compiler's library imports what it lacks.
  Linux with glibc 2.38 and the libstdc++ of GCC 13, which is what CI builds on. The README and `docs/catalog/` say so;
  keep them in step when the toolchain or the CI image changes.

## Building

The repository holds the plugin in `plugin/` (C++ sources, unit tests, build scripts), the web client in `web-client/`
and the docs both share in `docs/`, with the AIMP addons catalog files in `docs/catalog/`.

Clone with `--recurse-submodules`; without the submodules the build fails on a missing header. Then, from the repo root:

- Windows (needs Visual Studio 2022+ with the C++ workload; the script finds the toolchain itself via vswhere):
  `.\plugin\build-windows.ps1` — Release for x64 + x86; options `-Arch x64|x86`, `-Config Release|Debug`, `-Clean`.
- Linux (GCC 13+, CMake ≥ 3.28, Ninja): `./plugin/build-linux.sh` — options `--debug`, `--clean`. Works in WSL too.

Artifacts land in `plugin/dist/<platform>/`: the binary plus `plugin/Langs/` and `THIRD-PARTY-NOTICES.txt` (generated at
configure time from the submodules' license files). CI (`.github/workflows/plugin.yml`, on `plugin-v*` tags and manual
dispatch) runs the same scripts and packages everything into an `.aimppack`. A release is the tag `plugin-v<version>`
with the version of `plugin/src/pluginInfo.h`; the workflow refuses a tag that differs and takes the release notes from
the version's section of [CHANGELOG.md](CHANGELOG.md), which must be there.

Notes:

- Source files under `plugin/src/` are globbed (`CONFIGURE_DEPENDS`) — adding or removing a file needs no CMake edits.
  They compile once into an object library (`AIMPRemoteControlCode`) that the plugin and the unit tests link.
- AIMP keeps the plugin binary loaded: **close the player before building** or the copy to `plugin/dist/` fails.
  `.\plugin\deploy-windows.ps1` / `./plugin/deploy-linux.sh` (`-Config Debug` / `--debug`, `-NoStart` / `--no-start`) do
  the whole round: close AIMP, link its `Plugins` folder at `plugin/dist/<platform>/` and `wwwroot` at `web-client/out`
  (once; anything else in their place stops them unless `-Force` / `--force`, which replaces links and renames anything
  else), build for the player's own architecture and start it again. The player is `AIMP_DIR`, else the running or
  installed one on Windows and `/opt/aimp` on Linux; enable the plugin in AIMP options once. `.\plugin\deploy-wsl.ps1`
  does the Linux round for the AIMP in WSL from Windows. The VS Code debug configs (`.vscode/`, on the repository) run
  them first; Visual Studio's (`plugin/launch.vs.json`, with `plugin/` opened, where its `CMakeLists.txt` is) exist for
  both Windows and WSL.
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

The test bench is a running AIMP: by hand, or through the end-to-end tests in `web-client/e2e/` (Playwright;
`npm run e2e` in `web-client/`, `e2e:api` for the API alone). They start a throwaway copy of the installed AIMP with a
clean profile and the built plugin, so your own AIMP must be closed first and nothing of your profile is touched;
everything a run creates lands in `web-client/e2e/runtime/` (ignored). See `web-client/e2e/README.md` for what a run
needs and how the tests are laid out. Quick smoke test by hand (port 3333, method names are in the protocol doc):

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
  dispatch, the Digest login (`digestAuthenticator.*`), the UDP discovery responder (`serviceDiscoveryServer.*`) and the
  tab of the options page (`oldAppTab.*`). The rest of the plugin comes there in two places: `plugin.cpp` for the class
  `OldApp` and `ui/optionsFrame.cpp` for the tab; removing the old app is removing the folder, those two places,
  `Settings::OldApp` and the tests of the folder's code. The server knows nothing of it: `OldApp` maps its routes, all
  outside `/api`, and gives the server an `IRequestGuard` that lets their requests in — `404` while the app is turned
  off, Digest while it has a password, anyone otherwise — and whose revision changes with the switch and the login,
  which ends the long polls let in before. The switch (`OldApp\Enabled` of the profile) is decided at the first start
  with it: on for a profile the plugin has run with, which 2.0 left its nonce key in and 1.3 the switch of the password
  once its options were applied, off for a new one. So is the access mode (`Access\Mode`): approval for a new profile,
  and for one that had a password, open otherwise. A password opens nothing of `/api`.

- **Thread affinity.** HTTP requests run on httplib worker threads, but AIMP SDK objects must be used on the player's
  main thread. Marshal with the helpers in `plugin/src/helpers/mainThreadRunner.h`: blocking `RunOnMainThread` for
  request handling, fire-and-forget `PostToMainThread` for notifications from background threads (blocking there can
  deadlock against `Finalize`).
- **AIMP SDK style.** COM-like: `QueryInterface`/`AddRef`/`Release`, `HRESULT` returns, `IAIMPString` for strings. Use
  the RAII/helper wrappers in `plugin/src/helpers/aimpHelper.h` rather than manual reference counting.
- **Long polling.** The app keeps up to four `SubscribeOnAIMPStateUpdateEvent` requests pending (~10 min each) and opens
  a new TCP connection per request. Related: the digest-auth nonce lifetime (15 min) is deliberately longer than the
  long-poll timeout. Long polls and SSE streams each hold a worker, so they take a `requestScope::LongRequestSlot`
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
  (`requestScope::ForeignHost`), and whoever allows it is shown the name and asked again. The names are the computer's
  own and the PTR names the name servers give its addresses (`plugin/src/server/ownHostNames.*`), asked through the
  system (`helpers/reverseDns.*`) so that it leaves out the computer's own name, which it answers with for the
  computer's addresses: `DnsQueryEx` with `DNS_QUERY_WIRE_ONLY` on Windows, and on Linux systemd-resolved over its own
  socket with `NO_SYNTHESIZE`, or `res_nquery` where it does not run. They are asked on a thread of their own and for
  three seconds at most, the query cancelled after that and when the plugin stops: Windows itself waits twelve for a
  name server that is not there. Each address is asked about on its own; no answer, which is not the name servers'
  answer that there is no such name, leaves it the names it had. A request by an unknown name waits two. The rules are
  in `plugin/src/server/requestOrigin.*`, which reads the headers with httplib's own URL parser; both have unit tests.
- **The API answers by the access mode.** `plugin/src/access/` holds who may use `/api`: the sessions of the devices
  (bearer tokens, of which the profile keeps hashes, once the device has used its token: an unused one is closed in ten
  minutes), the requests of devices to be let in (in memory, eight rows, ten minutes) and the tickets that stand in for
  a token on a request without headers; `AccessControl` is the one door to them, for the server, the controllers and the
  options page, and has unit tests. Over plain HTTP another player may have the address, as in another network: a device
  that sends its token by itself asks first for a proof that the player has its session (`POST /api/v1/access/proof`, an
  HMAC by the hash the player keeps of the token; `HmacSha256Hex` is the system's on Windows and made of the library's
  hash on Linux, which has none without one more library). The Android app does so (`SessionProof`, `PlayerHttp`); a
  browser cannot, its page being the address's own. In the open mode a request needs no session and has the default
  permissions, which are the permissions of the options page; in the approval mode it is answered `401` with
  `WWW-Authenticate: Bearer`, on which no browser asks for a password. A handler asks `requestScope::Permissions()` what
  its request may do, never the settings: the answer is the session's. A revoked session ends its streams and uploads
  through `requestScope::Cancelled`. The routes a device uses before it has a session are mapped with `MapPublicApi` and
  take 4 KB. The first device is let in at the player: the options page has a tab of the devices
  (`plugin/src/ui/optionsConnectionsTab.*`), two plain lists whose rows open a window of one device
  (`plugin/src/ui/optionsDeviceDialog.*`, a form of the player's own over the options) where it is allowed or given its
  permissions and renamed, and whose questions are the player's own message dialog (`plugin/src/ui/optionsDialog.*`):
  Yes and No, with No for Enter; the one about a request that came through another site is asked after the window of the
  device. A form of the player's lays out its labels on Linux only once it is shown, so the window of a device has its
  heights in numbers and no text that wraps. What is done there is done at once, not when the options are applied, and
  `plugin/src/ui/accessNotifier.*` shows an icon in the system tray while a request waits and a notification for each
  new one; the player shows a notification only by a visible icon, and says it did even where the desktop has nothing to
  show one with. A request that grew too old leaves the list only when the list is looked at, so the plugin looks every
  half a minute; the buttons of the tab act on the row in focus, which a refresh never moves to another device. The icon
  is `plugin/resources/trayIcon.png`, which CMake writes into a header; it is drawn from the client's icon by
  `web-client/render-app-icons.mjs`, with the browsers' pictures of it.
- **Static is public, the API is not.** Any `GET`/`HEAD` that no explicit route claims skips authentication and falls
  through to the static handler, so a miss answers 404 instead of a challenge. Existence is deliberately not part of
  that test: gating it on the file would turn every unknown path into a login prompt, which is what browsers hit on
  `/.well-known/…` and `/apple-touch-icon.png`. `/RPC_JSON`, the uploads and the registered `MapGet` endpoints stay
  authenticated: those of `/api` by the access mode, those of the old app by its Digest login. Failed Digest credentials
  are limited to one verification per second per client address (`FailedAttemptInterval`); the limiter deliberately
  re-challenges instead of sleeping, because a sleep would tie up a worker thread from the same httplib pool the long
  polls already draw on. Digest takes `qop=auth` only, and an `nc` used twice is answered with `stale=true`, never a
  plain `401`: the app sends repeats of its own, resends silently on `stale` and fails with "Unauthorized" on a plain
  challenge (verified against captures of the app). A download Android's DownloadManager resumes with the app's one
  header fails; that was accepted. The signed `uri` is compared to the request as a resource, not as text (the Next dev
  proxy drops an empty `?`), and a mismatch is a `400`, never a challenge: a challenge makes a browser ask for the
  password again. It is told only under a right signature: before that it would confirm the user name to anyone.
- **The web client.** `web-client/` is a Next.js app (App Router, `output: 'export'`), built separately from the plugin:
  `npm run build` writes `web-client/out/`, and the `web-client` job in CI packages that as the plugin's `wwwroot/`. The
  plugin build scripts never touch it. `trailingSlash: true` is load-bearing — it makes the export emit
  `<route>/index.html`, which is what the static lookup in `server/remoteControlServer.cpp` resolves. Its API lives
  under `/api` and is new — `/RPC_JSON` stays frozen for the old Android app. Licenses of the npm packages it bundles
  land in `out/_next/static/third-party-licenses.txt`; CI appends them to the `.aimppack`'s `THIRD-PARTY-NOTICES.txt`
  (the one in `plugin/dist/` covers `plugin/third_party/` only); a package that ships no text of its licence gets
  `web-client/licenses/<SPDX id>.txt`, and the build fails where there is none. Icons are Material Symbols as SVG
  components, `import PlayArrowIcon from '~icons/material-symbols/play-arrow'` (`unplugin-icons`; the name of
  fonts.google.com with hyphens, `-outline` for the unfilled one), passed to `<Icon icon={…} />` and to menus and tables
  as components, never as strings: only the imported ones reach the bundle. `web-client/icon-types.mjs`, run by
  `postinstall`, declares each icon of the outlined style as a module of its own (`icon-types.d.ts`, not kept in git):
  the editor completes the path and `PlayArrowIcon` with its import, and a wrong name is a type error. Every mutation
  call handles its failure where it is made: a form or dialog shows `mutation.error`; an action without one passes
  `{ onError: showError }` from `useErrorToast()` (`.catch(showError)` for an async helper), which shows it in the one
  toast; a call that may fail unnoticed says why in a comment. There is no global error handler on purpose. A failure
  for want of the player is the one exception: queries wait for the player instead of failing, and `useErrorToast`
  leaves such a failure to the connection banner at the top (`app/_api/helpers/connection.ts`). Whatever reaches the API
  goes through `app/_api/helpers/transport.ts`, never a `fetch`, an `EventSource` or an `<img src>` of its own: in the
  Android app the page has no login, and the API is reached through the app
  ([docs/android-bridge.md](docs/android-bridge.md)). The screens ask the transport what it can do — its optional
  members (`save`, `sendFiles`, `picker`, `access`, `leave`, `requestAccess`) and `direct` — and never whether they run
  in the app; what the app cannot do yet is missing there. A browser's session is the transport's as well
  (`app/_api/helpers/browserSession.ts`): the token the player gave the device goes as a header on what the page asks,
  and what the browser asks by itself, the stream of events and a link to a file, takes a ticket first; the stream is
  opened after a request the page can read, since an `EventSource` does not tell a refusal from a loss. The player
  answers a token it does not know as it answers none, so the page never forgets its token by itself: the token goes
  with every request until another takes its place or the user leaves, and the answer of `GET /api/v1/access`, asked
  before the stream is opened, tells whether the page is a session; another player may have the address for a while, as
  the one of the end-to-end tests does. A refusal puts `AccessGate` in place of the client, the screen that asks to be
  let in and makes no request for access until the user says so; it asks the player again when the user comes back to
  the page. The request of the device (`app/_api/accessRequest.ts`) is one for the page, whichever of the screen and the
  dialog shows it. The token and the request under way are kept in `localStorage` by the browser's side of the transport
  (`browserSession.ts`, `accessRequest.ts`), the one exception to the rule below: they are the browser's, and in the app
  the app holds the access. The screens ask `useAccessState()`, which is undefined there. What a session that manages
  connections does is in `app/_components/access/ConnectionsDialog.tsx`, one dialog for the page
  (`ConnectionsDialogHost`), opened from what the card of the player shows and by the Android app from the notification
  of a device that waits (`showConnections`); like the options page of the plugin, it asks again before it allows a
  request that came through another name (`host`). What the client keeps of its own, the settings of its screens and the
  favorites, goes the same way through `app/_storage/storage.ts` (`usePersistedState` for a setting), never
  `localStorage`: in the app the app keeps them with the player, and a change of the favorites it refuses comes back to
  the page. A class passed to a shared component never sets a property the component's own root class sets: which of two
  rules of equal specificity wins depends on the order the bundler gives the stylesheets, which differs between dev and
  build. The components take custom properties instead (`--icon-size`, `--icon-fill`, `--icon-button-size`,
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
  Errors table); pick existing error codes, never invent new ones the app doesn't know.
