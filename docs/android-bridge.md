# Android bridge

The contract between the Android app and the web client it shows in its web view. The two are released apart: the client
comes with the plugin, from the player itself, and the app from a store. Either may be older than the other, so each
says what it can do and neither assumes more. [android-app-plan.md](android-app-plan.md) says what the app is and which
stage adds what to this contract.

## How the two meet

- The app gives the page an object, `window.aimpRemoteControlApp`, before any script of the page runs
  (`WebViewCompat.addWebMessageListener`). Only pages of the connected player's own origin get it, and the app hears
  only the page itself, not a frame within it.
- The object has `postMessage(text)`, which sends to the app, and `onmessage`, which the client sets to hear the app;
  the text of a message from the app is in `event.data`.
- In a browser there is no such object, and the client runs as it does there, with nothing of the app's. The app opens
  no player in a system web view older than 111, or one without the listener: it asks for the web view to be updated.
- The app opens the client of the plugin 3.0 and later only. The client of the plugins 2.0 knows nothing of the app and
  asks the player by itself, which in the web view has no login; the app tells such a player by the plugin's version
  before it opens the page, and says to update the plugin.
- A message is a JSON object as text, with a `type`. A side that gets a `type` it does not know leaves the message
  alone.

## The greeting

The client begins. Once for each page, as the page loads and whatever is on the screen, it sends:

```json
{ "type": "hello" }
```

The app answers with what it can be asked for, and with what the user's list of players in the app shows this player by:

```json
{
  "type": "hello",
  "features": ["disconnect", "api", "download", "upload", "uploadFolder", "share"],
  "player": { "icon": "livingRoom", "ip": "192.168.88.10", "dns": "pc.admin.lan" }
}
```

- The client asks the app only for what `features` names, and shows nothing that needs a feature the app did not name. A
  feature is added to the app and to this document together; a name is never given another meaning.
- `player.icon` names the icon the user gave the player: `desktop`, `laptop`, `livingRoom`, `study`, `bedroom`,
  `kitchen`, `garage`, `home`, `speaker`, `tv`, `headphones` or `music`. The client shows the player by it where it
  would show its own logo. An icon is added to the app and to this document together, and a name is never given another
  icon; a client that does not know a name, or is told none by an app older than this, shows its logo. The icon is the
  one the player has as the page greets.
- `player.ip` and `player.dns` are the player's address in its two forms, where the app knows them: its IP address and
  its name in the local network's DNS (the PTR record of the address, which stands for the address again). One of them
  is the host the page is loaded from; the client shows the other one beside the address. They are those the app knows
  as the page greets.
- Until the answer comes the client has no features, and asks the player for nothing: the answer tells it how the player
  is reached.
- The app takes a page that has greeted it for the client. On the first screen of such a page Back leaves the app with
  the player connected, since the page has the button that disconnects; on any other page Back disconnects.
- A greeting is a new page: the app answers nothing the page before it asked.
- After its answer the app tells the page of its uploads (`uploads`) and of the files another app shared (`shared`),
  whatever the page can ask for: a client that does not know a message leaves it alone.

## Messages

| From   | `type`         | Feature      | Fields                                                   | What it does                                              |
| ------ | -------------- | ------------ | -------------------------------------------------------- | --------------------------------------------------------- |
| client | `hello`        |              |                                                          | Asks who is there; sent once for each page                |
| app    | `hello`        |              | `features`: `string[]`, `player`?: `{ icon, ip?, dns? }` | What the app can be asked for, and the player's icon      |
| client | `disconnect`   | `disconnect` |                                                          | The app leaves the player for its list of players         |
| client | `request`      | `api`        | `id`, `method`, `path`, `body`?, `file`?                 | Asks the player's API through the app                     |
| app    | `response`     | `api`        | `id`, and the answer or `error`                          | Answers a `request`                                       |
| client | `abort`        | `api`        | `id`                                                     | The answer to that `request` is wanted no more            |
| client | `events`       | `api`        | `listen`: `boolean`                                      | Begins, or ends, the telling of events and the connection |
| app    | `open`         | `api`        |                                                          | The player's stream of events is open                     |
| app    | `event`        | `api`        | `name`, `data`                                           | An event of the stream                                    |
| app    | `connection`   | `api`        | `online`, `checking`, `closed`, `retryAt`                | Whether the player is there                               |
| client | `retry`        | `api`        |                                                          | The user asks for the player now                          |
| client | `download`     | `download`   | `id`, `path`                                             | The app saves a file of the player to the device          |
| app    | `download`     | `download`   | `id`, and the player's refusal or `error`                | Tells whether the app began to save it                    |
| client | `upload`       | `upload`     | `id`, `path`, `playlistId`, `formats`?, `source`?        | The user picks files, which the app sends to the player   |
| app    | `upload`       | `upload`     | `id`, and `files`, or `error`                            | Tells how many files the app sends                        |
| app    | `uploads`      |              | `uploads`                                                | The app's uploads to the player, whenever they change     |
| client | `cancel`       | `upload`     | `id`                                                     | Cancels one of the app's uploads, or puts it away         |
| app    | `shared`       |              | `files`, `name`?                                         | The files another app shared, whenever they change        |
| client | `dropShared`   | `share`      |                                                          | The user sends none of the files shared                   |
| app    | `showPlaylist` |              | `playlistId`                                             | The user asks to see a playlist, from outside the page    |

### `disconnect`

The app keeps several players and is connected to one of them at a time; while it is, the client of that player is all
it shows. The client's card of the player, at the top of the drawer, has a button that disconnects, shown only where the
app named `disconnect`. On the message the app drops the page and shows its list of players, where the user connects to
this player again or to another.

### `api`

Where the app names `api`, the page reaches the player's API ([web-api.md](web-api.md)) through the app and never by
itself. The app holds the player's login and makes the requests under it; the web view has no login, and answers no
request for one. The pages themselves the web view loads from the player as before: they are public.

In the client the choice is made in one place, `app/_api/helpers/transport.ts`: `fetch`, `EventSource` and the browser's
own downloads in a browser, the bridge in the app. Whatever reaches the API goes through it, saving and sending files
too, and the screens offer what the transport says it can do: the app's features become its members.

**A request.** `id` is a whole number the client chooses, new for each request. `method` is `GET`, `POST`, `PUT`,
`PATCH` or `DELETE`. `path` begins at the root and has its query with it: `/api/v1/player`. `body`, where there is one,
is JSON as text. `file: true` asks for the bytes of the answer and not its text: an image.

```json
{ "type": "request", "id": 7, "method": "PATCH", "path": "/api/v1/player", "body": "{\"volume\":0.5}" }
```

**Its answer** is the player's, whatever its status:

```json
{ "type": "response", "id": 7, "status": 200, "contentType": "application/json", "url": "/api/v1/player", "body": "{}" }
```

- `url` is the path the request ended at, after the player's redirects: an item's cover ends at the image by its bytes.
- The body is in `body` as text, or for a `file` in `base64`.
- Where there is no answer to pass on, the message has `error` and nothing of the answer: `network` (the player did not
  answer), `refused` (the app would not ask: not a path of the API, not a request), `busy` (the page waits for too many
  answers), `too long` (the answer is longer than the app passes on).
- After `abort` no answer comes.

**Events.** After `{"type":"events","listen":true}` the app tells the page of the one stream of events it keeps open to
the player: `open` whenever the stream opens, and each event with its `name` and its `data` as the player sent it, but
the pings. A page that begins to listen while the stream is open is told `open` at once, and the player's `hello` event
again. The app tells nothing else of what came before, so the client reads the state it shows as it begins to listen,
and again on every later `open`.

**The connection.** With the events comes `connection`, at once and whenever it changes: the fields of the client's
`connection.ts`, which the client takes as they are. `retryAt` is when the next attempt to open the stream starts, in
milliseconds of the device's clock, or `null`. The silence watchdog, the retries and the wait before a loss is told are
the app's (`PlayerConnection.kt`), by the rules the client's own stream follows in a browser (`browserTransport.ts`): a
change to either is a change to both. In one thing the app is stricter: it takes the player for found once the stream is
open and the player has told its state, which the app asks for as the stream opens; `open` is told as before. A request
that found no player, the app has seen itself; `retry` is the button of the client's banner.

**Files.** The page sends no file: that needs the login. The client hides the upload of files where the app names `api`
and not `upload`, and where it names `upload` the app sends the files ([`upload`](#upload)); files dropped on the page
it refuses in the app. A folder the client offers where the app names `uploadFolder` as well, and it asks where the
files another app shared go where the app names `share` ([`shared`](#shared)).

### `download`

The page has no login to save a file with, so the app saves it, under the player's login, among the device's downloads,
and shows its progress in a notification of its own; the client offers the download of a track only where the app names
`download`. `id` is a whole number the client chooses, as for a request, and `path` is the file's address in the API:

```json
{ "type": "download", "id": 9, "path": "/api/v1/playlists/%7B...%7D/items/file?uri=C%3A%5CMusic%5COne.flac" }
```

The app asks the player for it, as the browser would, and answers once it has seen the player's answer begin:

- `{"type":"download","id":9,"status":200}`: the app saves the file; the page tells of nothing more.
- The player's refusal, as the answer to a `request` gives it (`status`, `contentType`, `body`, `url`), for the client
  to show as it shows one in a browser.
- `error`: `network` and `refused` as for a request, `refused` also for an answer that is no file to save (no
  `Content-Disposition: attachment`) and for a `path` longer than 8192 characters; `denied` where the user did not let
  the app write to the device's storage (Android 8 and 9); `failed` where the app could not begin to save it, among them
  too many downloads at once.

The name of the file is the player's, from its `Content-Disposition`, kept to a name a file of the device may have. The
file is the player's answer to `path`, which the app asks for again from where it stopped when the connection breaks or
the system stops it, under the `ETag` of the file it has a part of (`If-Range`): a file the player has changed meanwhile
is saved anew from its start. With all of it the app asks once more, so that a file changed while it was sent is saved
anew too; one that keeps changing is given up. The page cannot follow it, cancel it or learn how it went: that is the
notification's.

### `upload`

The page has no login to send files with, and files of gigabytes do not go through the bridge, so the app has the user
pick them and sends them itself, in the background, with a notification of its own; the page's queue of uploads shows
them as well. The client offers the upload only where the app names `upload`. `path` is where the files go, a path of
the API that takes an upload; `playlistId` is the playlist they go to, `null` for a new one, which the app keeps only to
tell the page; `formats` are the extensions of the files the player takes, for the picker; `source` is what goes:
`files` the user picks (where it is left out too), a `folder` with all that is in it, or the files another app `shared`:

```json
{
  "type": "upload",
  "id": 4,
  "path": "/api/v1/playlists/%7B1%7D/upload?placement=end",
  "playlistId": "{1}",
  "formats": ["mp3", "flac"]
}
```

The app opens the system's picker, of files or of a folder, and answers once the user has picked; the files shared it
sends at once:

- `{"type":"upload","id":4,"files":3}`: the app sends the 3 files; `0` where the user picked none.
- `error`: `refused` for a `path` that is no path of the API or is longer than 8192 characters, and for fields that are
  not as above; `busy` where the user is picking the files of another upload; `too many`, with `files` and `limit`,
  where the user picked more files than the app sends at once; `empty` where the folder has no file to send; `failed`
  where the app could not begin to send them, among them too many uploads at once, and the files shared where none are
  left.

A folder goes as a dropped one goes from a browser: whole, with the paths of its files from its own name on
(`Album/CD1/01.flac`), but what the systems leave in folders for themselves (names that begin with a dot, `Thumbs.db`,
`desktop.ini` and the like). The player adds what it plays and keeps the rest beside it.

The app sends the files in one request, as a browser does: the player takes them whole or not at all. Its uploads to the
player it tells the page of, at once to a page that greets it and again whenever they change, in the order they came:

```json
{
  "type": "uploads",
  "uploads": [
    {
      "id": 1000001,
      "playlistId": "{1}",
      "name": "One.flac",
      "total": 3,
      "state": "sending",
      "current": 2,
      "fileName": "Two.flac",
      "fraction": 0.5
    }
  ]
}
```

- `id` is the app's, `name` the first file's, and `total` how many there are; the fields are those of the client's queue
  (`app/_state/Uploads.tsx`), which shows them as they are. A folder has `"folder": true`, and `name` is its own.
- `state` is `waiting` (for the uploads before it into the same playlist, or for the player), `sending` (the `current`
  file of them, 1-based, is `fileName`, and `fraction` of all their bytes is sent) or `failed`.
- A failed upload has `error`: the player's refusal, `status`, `contentType` and `body`, for the client to tell in its
  own words; or the app's `reason`, in the words of the device's language. It stays until the page puts it away.
- `{"type":"cancel","id":1000001}` cancels the upload, or puts a failed one away; the next `uploads` leaves it out.

### `shared`

Another app shares sounds or playlists with the app ("Share" of a file manager). The app keeps them and tells the page,
at once to a page that greets it and again whenever they change; with no player connected it shows the list of players
first:

```json
{ "type": "shared", "files": 2, "name": "One.flac" }
```

`name` is the first file's; `{"type":"shared","files":0}` says there are none, or none any more. The client asks the
user which playlist they go to, one of the player's or a new one, and sends them with an `upload` whose `source` is
`shared`; or the user sends none of them, `{"type":"dropShared"}`. Either way the app tells the page that there are
none. Files shared anew take the place of those that wait.

### `showPlaylist`

The user asks to see a playlist from outside the page: the notification of a finished upload opens the playlist the
files went to. The app connects the upload's player first, leaving another one, and tells its page once, as it greets
the app or at once where it has:

```json
{ "type": "showPlaylist", "playlistId": "{1}" }
```

The client selects the playlist and shows its screen; one that is gone meanwhile leaves the first one shown, as a
playlist that is gone does. A client that knows no such message leaves it unread.

## What the app takes from the page

The page comes from the player over plain HTTP, so anybody who can answer for the player's address in the network can
write it. The app takes it for that:

- A message is text of at most 1 048 576 characters. The app drops anything else unread: a longer text, bytes (an
  `ArrayBuffer`), text that is no JSON object with a `type`. The client sends no longer request, and answers it itself
  with the status `413`.
- A message asks the app to do something, and never carries what the app would trust: a feature is safe to give to any
  page of the player's address, or it is not added.
- A `request` reaches the player's API and nothing else: its `path` is taken for where it leads, and refused unless that
  is under `/api/` of the player's own address. Any version of the API passes, so that a client of a newer player needs
  no newer app. The stream of events, `/api/v1/events`, is the app's to open.
- The page costs the app a bounded amount: at most 64 requests wait for their answers, 16 of them with the player at a
  time, and an answer longer than 16 MB is not passed on. At most 16 downloads wait for the app's answer, and at most 16
  wait or run after it. The app saves only what the player sends as a file to save (`Content-Disposition: attachment`),
  and only among the device's downloads: under the player's name for it made a plain name of a file, no longer than a
  file system takes, and never in place of a file that is there. Of the player's answer it keeps that name, the type,
  the length and the `ETag` (a strong one of plain characters, or none), and of the page the `path`, each of a bounded
  length.
- The app sends only the files the user picked in the system's picker and those another app shared, documents of other
  apps only, to a path under `/api/` of the player's address, and only one pick is open at a time. It keeps of the page
  the `path` and the `playlistId`, each of a bounded length, and gives the picker at most 256 `formats` of up to 16
  characters, with no slash and no control character. At most 16 uploads wait or run, each of at most 100 files.
- Nothing the app keeps goes to the page: not the login, not the other players. A page that asks the API through the app
  can do with the player what the user can, and no more.
- The web view shows the player's pages only. A link to another address opens in the browser, and only when the user
  followed it; whatever else the page asks another address for is not loaded.
- The web view answers no request for a login. It is told who asks and no more, not how and not at which port, so an
  answer would give the password in clear to whoever asks in the player's name; and the app keeps no password, only its
  digest.
- The app's own requests are signed for the player's address alone, wherever a redirect leads.

## Where it is

- The app: `android/app/src/main/kotlin/com/tarasovlabs/aimpremotecontrol/bridge/`. `BridgeSession.kt` is the bridge,
  and `WebBridge.kt` joins it to the web view.
- The client: `web-client/app/_utils/androidApp.ts` (the greeting, the messages) and
  `web-client/app/_api/helpers/appTransport.ts` (the API).
- The client's side is tested without the app, by a stand-in for `window.aimpRemoteControlApp`:
  `web-client/e2e/ui/android-app.spec.ts`. The app's side is tested without a web view: `BridgeSessionTest.kt`.
