# API tests

[Playwright](https://playwright.dev) tests of what the plugin answers in the network: the web API, the frozen JSON-RPC
of the old Android app and its search of the network. They run against a real AIMP, without a browser. The unit tests,
which need no player, are in [tests](../tests); the tests of the web client are in
[web-client/e2e](../../web-client/e2e/README.md) and take the player and the fixtures from here.

## Running

From `plugin/tests-api/`:

```
npm ci                                      # once
npm test                                    # everything
npm test -- specs/queue                     # one file
npm test -- specs/legacy -g "uploadTrack"   # the tests of a name
npm run report                              # the HTML report of the last run
npm run check                               # the types, which Playwright does not look at
```

A run needs:

- Windows with AIMP 5.00 or later in `C:\Program Files\AIMP`, or in the folder `AIMP_DIR` names; a portable one will do.
  [tests-matrix](../tests-matrix/README.md) runs the tests against every version.
- The plugin built for the architecture of that player (`plugin/build-windows.ps1 -Arch x64`).
- Node 24 or newer.
- **Your own AIMP closed.** The player runs one instance, and the tests start their own.

## The player of a run

The run copies the installed AIMP into `runtime/aimp/`, with the built plugin and a clean profile, starts the copy and
closes it at the end. Nothing of your own profile is read or written. The profile is seeded with:

- every permission of the plugin on, the open access mode and the old app let in without a password;
- the sound muted;
- English as the player's language: the tests read its names of the macro categories.

The plugin serves the few pages of `wwwroot/` in the place of the web client.

Some describes need other settings: a permission off, a password for the old app, the approval mode with devices let in
beforehand (no test can press Allow in the player's options), a setting of the player itself. They name them with
`withPluginSettings` (`fixtures.ts`), which restarts the player with them; the next test that names none gets the usual
ones back.

Everything a run creates is under `runtime/`, which git ignores:

| Folder                     | What                                                             |
| -------------------------- | ---------------------------------------------------------------- |
| `aimp/`                    | the player and its profile; rebuilt from scratch by the next run |
| `media/`                   | generated tracks; those of a failed test stay until the next run |
| `uploads/`                 | the player's upload folder                                       |
| `test-results/`, `report/` | the traces of the failed tests and the HTML report               |

The one exception: the tests that delete tracks from disk send a few generated WAV files to the Recycle Bin, where the
player deletes to.

With `E2E_PLAYER_URL` (such as `http://127.0.0.1:3333`) the tests use a player that runs already. It must have the
settings above, and the tests change its playback, queue, timer and equalizer. The tests that restart the player, or
need to know what it is built for, are skipped.

## Layout

```
tests-api/
  playwright.config.ts
  global-setup.ts        starts the player; global-teardown.ts closes it
  fixtures.ts            what a test asks for: api, events, media, streams, playlists, presets; withPluginSettings
  lib/
    aimp.ts              the player of a run: copy, seed, start, restart, stop
    abilities.ts         what a player does by its build
    api.ts               the web API and /RPC_JSON over Playwright's request context
    types.ts             what the web API answers with and takes
    events.ts            the stream of events, with `next(name, predicate)`
    legacy.ts            ids and entries as the frozen protocol names them
    digest.ts            the Digest headers of the old app
    http.ts              requests Playwright cannot make: an upload that stops halfway, headers without a body
    media.ts             generated WAV tracks with tags, CUE sheets, covers, .lrc lyrics
    streams.ts           a radio station broadcasting silence
    paths.ts             where things are
  wwwroot/               the pages the plugin serves in the tests
  specs/*.spec.ts        a file for each resource of the web API, and the server, discovery, authentication, permissions
  specs/legacy/          the frozen protocol of the old Android app
```

Nothing here knows of a browser or of the web client.

## Conventions

- **Tests own their data.** A test gets its playlists, tracks and preset names from the fixtures, which remove them
  afterwards; nothing refers to what else the player holds. The tracks are generated WAV files a few seconds long, so
  that the end of a track is quick to reach; a test that plays and looks makes them longer.
- **No order.** A test puts the player into the state it needs and counts on no test before it. After every test the
  `playerReset` fixture stops playback and clears the queue, the timer, repeat and shuffle.
- **Polling, not waiting.** The player applies a change a moment after it answers, so a test polls for what it expects
  (`expect.poll(() => api.effects())`) and does not wait a fixed time. `playlists.create` returns once the playlist has
  settled, so a test need not wait for its revision.
- **By the version, never by the behaviour.** What an older player does otherwise is told by its build, in
  `lib/abilities.ts`, the one place that names builds; a test asks `events.abilities`. It never goes by what the plugin
  says of the player (`features` of the `hello`, the ranges of the sound) or by what comes out: a plugin that takes a
  player for a lesser one must fail the tests, not have them skipped. Where the older player answers otherwise, the test
  expects that answer; it is skipped only where the player itself cannot do the thing, such as read a tag.
- **Errors by code.** `error.code` is stable; `error.message` comes in the language of the player.
- The timer tests never start an action of the computer (shutdown, restart, log off).
