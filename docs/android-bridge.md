# Android bridge

The contract between the Android app and the web client it shows in its web view. The two are released apart: the client
comes with the plugin, from the player itself, and the app is installed on the device. Either may be older than the
other, so each says what it can do and neither assumes more.

## How the two meet

- The app gives the page an object, `window.aimpRemoteControlApp`, before any script of the page runs
  (`WebViewCompat.addWebMessageListener`). Only pages of the connected player's own origin get it, and the app hears
  only the page itself, not a frame within it.
- The object has `postMessage(text)`, which sends to the app, and `onmessage`, which the client sets to hear the app;
  the text of a message from the app is in `event.data`.
- In a browser there is no such object, and the client runs as it does there, with nothing of the app's. The app opens
  no player in a system web view older than 111, or one without the listener: it asks for the web view to be updated.
- The app opens the client of the plugin 3.0 and later only. The client of the plugins 2.0 knows nothing of the app and
  asks the player by itself, which in the web view has nothing to be let in with; the app tells such a player by the
  plugin's version before it opens the page, and says to update the plugin.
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
  "features": ["disconnect", "api", "download", "upload", "uploadFolder", "share", "settings", "favorites", "leave", "requestAccess"],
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
  the player connected, since the page has the button that disconnects. On a page that has not greeted it Back goes back
  in the page's history, and disconnects where there is none.
- A greeting is a new page: the app answers nothing the page before it asked.
- After its answer the app tells the page the settings (`settings`) and the favorites (`favorites`) it keeps of the
  player, and of its uploads (`uploads`) and of the files another app shared (`shared`), whatever the page can ask for.

## Messages

| From   | `type`            | Feature         | Fields                                                   | What it does                                                |
| ------ | ----------------- | --------------- | -------------------------------------------------------- | ----------------------------------------------------------- |
| client | `hello`           |                 |                                                          | Asks who is there; sent once for each page                  |
| app    | `hello`           |                 | `features`: `string[]`, `player`?: `{ icon, ip?, dns? }` | What the app can be asked for, and the player's icon        |
| client | `disconnect`      | `disconnect`    |                                                          | The app leaves the player for its list of players           |
| client | `leave`           | `leave`         | `id`                                                     | The app ends the device's session and leaves the player     |
| app    | `leave`           | `leave`         | `id`, and the player's `status` or `error`               | Tells why the session was not ended                         |
| client | `requestAccess`   | `requestAccess` |                                                          | The app asks the player to let the device in                |
| client | `request`         | `api`           | `id`, `method`, `path`, `body`?, `file`?                 | Asks the player's API through the app                       |
| app    | `response`        | `api`           | `id`, and the answer or `error`                          | Answers a `request`                                         |
| client | `abort`           | `api`           | `id`                                                     | The answer to that `request` is wanted no more              |
| client | `events`          | `api`           | `listen`: `boolean`                                      | Begins, or ends, the telling of events and the connection   |
| app    | `open`            | `api`           |                                                          | The player's stream of events is open                       |
| app    | `event`           | `api`           | `name`, `data`                                           | An event of the stream                                      |
| app    | `connection`      | `api`           | `online`, `checking`, `closed`, `retryAt`                | Whether the player is there                                 |
| client | `retry`           | `api`           |                                                          | The user asks for the player now                            |
| client | `download`        | `download`      | `id`, `path`                                             | The app saves a file of the player to the device            |
| app    | `download`        | `download`      | `id`, and the player's refusal or `error`                | Tells whether the app began to save it                      |
| client | `upload`          | `upload`        | `id`, `path`, `playlistId`, `formats`?, `source`?        | The user picks files, which the app sends to the player     |
| app    | `upload`          | `upload`        | `id`, and `files`, or `error`                            | Tells how many files the app sends                          |
| app    | `uploads`         |                 | `uploads`                                                | The app's uploads to the player, whenever they change       |
| client | `cancel`          | `upload`        | `id`                                                     | Cancels one of the app's uploads, or puts it away           |
| app    | `shared`          |                 | `files`, `name`?                                         | The files another app shared, whenever they change          |
| client | `dropShared`      | `share`         |                                                          | The user sends none of the files shared                     |
| app    | `showPlaylist`    |                 | `playlistId`                                             | The user asks to see a playlist, from outside the page      |
| app    | `showConnections` |                 | `requestId`?                                             | The user asks to see the connections, from outside the page |
| app    | `settings`        | `settings`      | `values`                                                 | The client's settings, which the app keeps                  |
| client | `setting`         | `settings`      | `key`, `value`                                           | The client changes a setting                                |
| app    | `favorites`       | `favorites`     | `revision`, `records`, `error`?                          | The player's favorites, which the app keeps                 |
| client | `favorites`       | `favorites`     | `revision`, `change`, and what it changes                | The client changes the favorites                            |

### `disconnect`

The app keeps several players and is connected to one of them at a time; while it is, the client of that player is all
it shows. The client's card of the player, at the top of the drawer, has a button that disconnects, shown only where the
app named `disconnect`. On the message the app drops the page and shows its list of players, where the user connects to
this player again or to another.

### `leave`

The device leaves the player for good. The client offers it only where the app named `leave` and the player knows the
session of the app's token (`GET /api/v1/access` through the app names one), and asks first. Then it sends
`{"type":"leave","id":1}`, and the app does the rest itself: it has the player end the session with
`DELETE /api/v1/access/session` under its token, forgets the token and does as on `disconnect`. The player stays in the
app's list, and the next connection to a player that lets in only the devices it allowed asks to be let in again. A
session the player has no more is ended already.

The app answers with the same `id`: `{"type":"leave","id":1}` once the session is ended, which the page may not see as
the app leaves it; `status` where the player refused, and `"error":"network"` where it did not answer. Then the token is
kept, the player stays connected, and the client says why. While the player is asked, another `leave` is answered
`"error":"busy"`.

### `requestAccess`

The device asks the player for a session of its own, where the player answers it as anyone: in the open mode, a session
gets more than the default permissions. The client offers it only where the app named `requestAccess` and the player
knows no session of the app's token (`GET /api/v1/access` through the app names none), and sends
`{"type":"requestAccess"}`. The app does the rest as it does for a player that lets in only the devices it allowed: it
shows its own dialog of the request over the page, and once the request is allowed it keeps the token and connects to
the player anew, with the page as it was. Nothing is answered: the page learns of the session as the stream of events
opens again.

### `api`

Where the app names `api`, the page reaches the player's API ([web-api.md](web-api.md)) through the app and never by
itself. The app holds the token the player gave the device and makes the requests with it; the web view has no login,
and answers no request for one. The pages themselves the web view loads from the player as before: they are public.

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
the pings. A page that begins to listen while the stream is open is told `open` at once, and again the player's `hello`
event and its last `accessRequests` one, which the player tells as the stream opens. The app tells nothing else of what
came before, so the client reads the state it shows once it is told the first `open`, and again on every later one: what
changes while it reads is told by the stream.

**The connection.** With the events comes `connection`, at once and whenever it changes: the fields of the client's
`connection.ts`, which the client takes as they are. `retryAt` is when the next attempt to open the stream starts, in
milliseconds of the device's clock, or `null`. The silence watchdog, the retries and the wait before a loss is told are
the app's (`PlayerConnection.kt`), by the rules the client's own stream follows in a browser (`browserTransport.ts`): a
change to either is a change to both. In one thing the app is stricter: it takes the player for found once the stream is
open and the player has told its state, which the app asks for as the stream opens; `open` is told as before. A request
that found no player, the app has seen itself; `retry` is the button of the client's banner.

**Files.** The page sends no file: that needs the token. The client hides the upload of files where the app names `api`
and not `upload`, and where it names `upload` the app sends the files ([`upload`](#upload)); files dropped on the page
it refuses in the app. A folder the client offers where the app names `uploadFolder` as well, and it asks where the
files another app shared go where the app names `share` ([`shared`](#shared)).

### `download`

The page has no token to save a file with, so the app saves it, as the device the player let in, among the device's
downloads, and shows its progress in a notification of its own; the client offers the download of a track only where the
app names `download`. `id` is a whole number the client chooses, as for a request, and `path` is the file's address in
the API:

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

The page has no token to send files with, and files of gigabytes do not go through the bridge, so the app has the user
pick them and sends them itself, in the background, with a notification of its own; the page's queue of uploads shows
them as well. The client offers the upload only where the app names `upload`. `path` is where the files go, a path of
the API that takes an upload; `playlistId` is the playlist they go to, `null` for a new one: the app tells the page of
it, and sends the uploads into one playlist one after another; `formats` are the extensions of the files the player
takes, for the picker; `source` is what goes: `files` the user picks (where it is left out too), a `folder` with all
that is in it, or the files another app `shared`:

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
  where the user picked more files than the app sends at once (a folder has no such limit of the app's); `empty` where
  the folder has no file to send; `failed` where the app could not begin to send them, among them too many uploads at
  once, and the files shared where none are left.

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
playlist that is gone does.

### `showConnections`

The user asks to see the connections of the player from outside the page: the notification of a device that waits to be
let in, which the app shows to a device that may manage the connections. The app connects that player first, leaving
another one, and tells its page once, as it greets the app or at once where it has:

```json
{ "type": "showConnections", "requestId": "5f0c3a9e2b7d4c18" }
```

- `requestId`: the request of that device, its `id` in [`GET /api/v1/connections`](web-api.md#get-apiv1connections). An
  older app leaves it out, and an older client leaves it unread.

The client opens its dialog of the connections and the request over it, in place of whatever was open there, such as
another device. Without `requestId`, or with the request answered or gone, it shows the list alone. It opens nothing
where the session of the page may not manage the connections, as the player tells it in the settings.

### `settings`

The client keeps settings of its own: what the user last chose on a screen, such as the folder of the files screen or
the form of the timer, each under a key, as text only the client reads. In a browser they are the address's, in the
browser's storage. Where the app names `settings` the app keeps them with its record of the player, and the client keeps
none of its own: they stay when the user gives the player another address, go when the user deletes the player, and are
in the app's backup. In the client the choice is made in one place, `app/_storage/storage.ts`, as for the API.

After its answer to the greeting the app tells the page the settings, once for each page:

```json
{ "type": "settings", "values": { "files.sort": "{\"by\":\"name\",\"descending\":false}", "language": "ru" } }
```

A setting the client changes it sends at once, with `value` `null` where the setting is to be none; the app answers
nothing:

```json
{ "type": "setting", "key": "files.sort", "value": "{\"by\":\"date\",\"descending\":true}" }
```

- The app keeps at most 256 settings of the player, each under a key of 1 to 128 characters, with a value of at most 65
  536, and of at most 1 048 576 in all, keys and values. A setting beyond that it leaves unkept, as a browser leaves one
  when its storage is full, and the page keeps it for as long as it is loaded. So it does a setting sent while 64
  changes of the settings and the favorites wait to be made.
- Until the settings come the client takes every setting for none, and what it changes meanwhile it sends as they come.

### `favorites`

The favorites are the tracks the user marked, each with the playlist it was taken from. In a browser the client keeps
them in the browser's storage, for the address it is loaded from. Where the app names `favorites` the app keeps them as
it keeps the settings, and the client keeps none of its own. The app changes them too: its notification has a button
that adds the track the player is on, or takes it out. How the client groups them is a setting.

**The list.** The app tells it whole: after its answer to the greeting, whenever the app itself changes it, and when it
refuses a change of the page:

```json
{
  "type": "favorites",
  "revision": 12,
  "records": [
    {
      "fileUri": "C:\\Music\\Artist A\\Track One.mp3",
      "playlistId": "{A1B2C3D4-...}",
      "playlistName": "Artist A",
      "displayText": "Artist A - Track One",
      "secondLine": "MP3 :: 44 kHz :: 320 kbps :: Stereo :: 10,16 MB",
      "duration": 266.4,
      "size": 10655744,
      "isUrl": false,
      "artist": "Artist A",
      "album": "Album",
      "genre": "Rock",
      "year": "2008",
      "folder": "Artist A"
    }
  ]
}
```

- A record is an item as [`POST /api/v1/items/details`](web-api.md#post-apiv1itemsdetails) gives it, these fields of it,
  and `playlistName`, the name its playlist had then. `fileUri` names the record: no two records have the same one,
  compared byte for byte.
- The app keeps a record as it was given, whatever fields it has, and reads its `fileUri` alone: the fields of a newer
  client come back to it. A record the app adds itself has the fields above; the client takes a field that is missing
  for an empty one.
- A record nests no deeper than 8 levels and has at most 32 values in all, itself counted in both. A value that is no
  text is a number of JSON, `true`, `false` or `null`: the app would not give back another as it was.
- `revision` is a whole number, which every change made moves on by one.
- Until the list comes the client shows no favorites and changes none.

**A change.** The client makes a change in its own copy at once, and sends it with the `revision` of the copy it was
made on:

```json
{ "type": "favorites", "revision": 12, "change": "remove", "fileUris": ["C:\\Music\\Artist A\\Track One.mp3"] }
```

- `add`, with `records`: they go to the end, in their order; one whose file is there already is left out.
- `remove`, with `fileUris`: those records go; a file that is not there is passed over.
- `replace`, with `fileUri` and `record`: the record takes the place of the one named. Where its own file is another one
  that is there already, the one named just goes; where the one named is not there, nothing changes.
- `order`, with `from`: `from[i]` is the place, in the list before, of the record that comes to place `i`; every place
  is there once.
- `clear`: no record is left.

Where `revision` is that of its own list and the change is one the app makes, both lists are a revision on, whether or
not a record changed; the app answers nothing. Otherwise the app leaves the records as they are, moves its revision on
by two, and tells the list, as it is by then, with an `error`; a change that is one too many it does not look at, and
moves no revision for it. The page counts one for each change it makes, so none of those it has made on top of the
refused one meets the app's revision: each is refused in its turn, until the page makes one on the list it was told.

- `changed`: the change was made on a list that is the app's no more: the app changed it meanwhile, or refused a change
  before this one.
- `refused`: the change is not as above: a `change` the app does not know, a record that is not as a record is to be, an
  `order` that does not name every place once. Or it is one too many: at most 64 changes of the settings and the
  favorites wait to be made, and of a page that sent one more the app takes no change of the favorites any more.
- `too many`: the list would be more than the app keeps: 10 000 records, or 4 194 304 characters as text. A change that
  adds nothing is made on a list of any length.

The client takes the list it is told for its copy, and tells the user where a change was not made. A change is a message
like any other, of at most 1 048 576 characters: the client adds or removes many records in several changes, of which
the app may make some and refuse the rest.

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
  characters, with no slash and no control character. At most 16 uploads wait or run; one of picked or shared files has
  at most 100 of them.
- Nothing the app keeps goes to the page: not the token, not the other players. A page that asks the API through the app
  can do with the player what the user can, and no more. What a device does about its own access, the paths under
  `/api/v1/access/`, the app does not pass on: a ticket stands in for the token, and a request for access is answered
  with one. `GET /api/v1/access` itself is passed on.
- The settings and the favorites of a player go to the pages of that player and to no others, and those pages change
  them: whoever can write the page can read and spoil them, as with what a browser keeps for an address. The app reads
  nothing of them but the `fileUri` of the records, to tell whether the track the player is on is among them, and asks
  the player for nothing they name. They cost the app a bounded amount: the settings of a player at most 1 048 576
  characters, its favorites at most 10 000 records and 4 194 304 characters, and the changes that wait to be made at
  most 64 messages.
- The web view shows the player's pages only. A link to another address opens in the browser, and only when the user
  followed it; whatever else the page asks another address for is not loaded.
- The web view answers no request for a login. It is told who asks and no more, not how and not at which port, so an
  answer would give a password in clear to whoever asks in the player's name; and the app keeps no password.
- The app's own requests carry the token to the player's address alone, wherever a redirect leads.

## Where it is

- The app: `android/app/src/main/kotlin/com/tarasovlabs/aimpremotecontrol/bridge/`. `BridgeSession.kt` is the bridge,
  and `WebBridge.kt` joins it to the web view. The settings and the favorites it keeps are in `playerdata/` beside
  `bridge/`, and the button of the notification in `playback/FavoriteButton.kt`.
- The client: `web-client/app/_utils/androidApp.ts` (the greeting, the messages),
  `web-client/app/_api/helpers/appTransport.ts` (the API) and `web-client/app/_storage/appStorage.ts` (the settings and
  the favorites).
- The client's side is tested without the app, by a stand-in for `window.aimpRemoteControlApp`:
  `web-client/e2e/ui/android-app.spec.ts`. The app's side is tested without a web view: `BridgeSessionTest.kt`.
