# Android app plan

A new Android app for AIMP Remote Control: a native shell around the web client, with what only a native app can do. It
talks to the player over `/api/v1` ([web-api.md](web-api.md)), never over the frozen `/RPC_JSON`, which stays for the
old Android app (v2.0.31). This is the agreed plan, decided 2026-11; [Stages](#stages) says what is built and what comes
next.

## Features

- A list of players, added by hand or found on the local network.
- Scanning the local network for players.
- Access per player: a player that lets in only the devices it has allowed is asked to let this one in, and the token it
  gives is kept with the player and moves to a new device with the rest.
- A notification with the playing track and controls, also on the lock screen and watches. Not in the car: Android Auto
  shows only apps with a service open to it and a tree to browse, reviewed by Google, for a player rarely within the
  car's reach.
- Lowering the volume of the players or pausing them while a call rings or goes on, set per player.
- The phone's volume rocker sets the player's volume.
- The web client, shown full screen.
- English and Russian, the language of the device or the one chosen for the app in the system's settings (Android 13+);
  the page in the web view follows it, for the web view tells the page the language of the app.

## Architecture

Three layers in one app:

- **Native shell** — Kotlin and Jetpack Compose: players, scanning, access, settings.
- **Media session service** — a Media3 `MediaSessionService` over the app's one connection to the chosen player. Its
  player is a `SimpleBasePlayer` facade over HTTP calls with a remote `DeviceInfo` (`PLAYBACK_TYPE_REMOTE`, 0..100): it
  plays no audio and takes no audio focus. The system builds the notification, lock screen and headset controls from it
  and routes the volume rocker to it.
- **Web client** — a `WebView` that loads the client from the player itself (`http://<ip>:3333/`), so the client always
  matches the plugin. A bridge over `WebViewCompat.addWebMessageListener` connects it to the shell, and the client
  reaches the player's API through it: the app is the only part that talks to the player as the device it let in.

App-wide wiring is a plain container object created in `Application` (players store, the connected player with its
connection); no DI framework. The HTTP client is one for the process, kept by `network/`.

The shell's screens are activities, so that the way between them and out of the app is the system's own, the back
gesture with its preview of what is beneath included (predictive back, Android 14+); the app draws none of it.
`MainActivity` is the list of players or the connected player's web client, `PlayerEditActivity` the settings of a
player over the list. `MainActivity` is `singleTask`: what another app shares and what a notification opens land in the
one of it. Started anew, such an activity is alone in its task again, so the launcher's icon would close the settings
open over it; the icon starts `LauncherActivity` instead, which shows nothing and starts `MainActivity` where the app
has no task, and where it has one the task comes forward as it is.

### The app of the connected player

Once a player is connected, the app behaves as that player's own app:

- Opening the app shows the player's web client at once: no list of players and no sign of connecting.
- Back on the client's first screen leaves the app for the launcher and keeps the player connected. That Back is the
  system's, which shows where it leads under the gesture (predictive back, Android 14+); the app turns the close it ends
  with into sending its task to the back, so the page is still there on return. The system does that by itself only from
  Android 12 on and only for an Activity the launcher started, which this one never is. On the client's other screens
  the app has Back go back in the page, with nothing shown under the gesture: the web view has no preview of its
  history. The page could show one for the drawer and for the player's sheet if the app told it how the gesture goes
  over the bridge; put off, for two steps of the client's five.
- One player is connected at a time, and the list of players is there only while none is. The way to it is to
  disconnect: a button in the player's card that the web client shows only in the app (over the bridge, see
  [android-bridge.md](android-bridge.md)).
- Which player is connected is kept by the app's container, never by a screen: the service, the bridge and the Activity
  read it from one place. An Activity restored after the system killed the process goes on with its player.
- Where that button is missing, the app disconnects by itself. A page that does not load disconnects the player, and the
  list says of it what it says after a connection that got no answer. On a page that is not the client (an older
  plugin's), Back disconnects.
- The connection is what the media notification stands for. With no connected player the app starts with the list, and
  connects the player marked for it on a cold start.

Out of sight the app has its network only while its service is in the foreground, and Media3 keeps it there while the
player plays and for ten minutes after, no longer: see [Notification and volume](#notification-and-volume).

### Where the code lives

| Package      | What                                                                                                 | Used by                                  |
| ------------ | ---------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| `network/`   | The HTTP client (OkHttp) with the token of each player; the request for access; the event stream     | everything below                         |
| `player/`    | `PlayerConnection` (stream and status), `ConnectedPlayer`, `PlayerApi` (commands), the state's types | the service, the bridge, calls           |
| `playback/`  | `PlaybackService` with its `SimpleBasePlayer`, the cover loader                                      | the system; the Activity by a controller |
| `bridge/`    | The web view's bridge: the client's requests, events, connection status, downloads, uploads          | the web client                           |
| `calls/`     | The call receiver, the actions, the record of what was changed                                       | runs without the rest of the app         |
| `access/`    | The notifications of the devices that wait to be let in by the connected player                      | the app's container                      |
| `transfers/` | Background jobs of downloads and uploads                                                             | the bridge                               |

Three rules keep the code where it is first put:

- **Commands to a player are in `PlayerApi` only,** and one is made for any kept player with no connection to it: the
  calls reach players the app is not connected to, with the app closed. The requests of the web client are not the app's
  commands: the bridge passes them on as they are.
- **`PlayerConnection` gives each event twice:** as it came (a name and a text) for the bridge, and read into the
  player's state for the service. Its status has the fields of the web client's `connection.ts`, so that the bridge
  passes it on as it is. Its rules — the retries, the silence watchdog, the wait before a loss is told — are those of
  the client's own stream in a browser (`browserTransport.ts`), and a change to either is a change to both.
- **The connection belongs to `ConnectedPlayer`,** in the app's container: made when a player is connected, closed when
  it is disconnected, and everything that talks to the connected player does so through it. The service does not own it;
  it keeps the app in the foreground, without which the system cuts the app's network (seen on Android 17: the stream's
  socket is aborted within seconds of the app leaving the screen, and comes back on return).

### Network

- **Cleartext HTTP** to the local network is allowed (`usesCleartextTraffic`); the plugin serves no HTTPS.
- **HTTPS through a proxy:** a player kept with `https://` before its host is reached through a reverse proxy or
  `tailscale serve` that encrypts; its certificate is checked as the system checks it for any app (the system's
  authorities, not the user's own), by the app's requests and by the web view alike, and the token goes to that scheme,
  host and port alone. A certificate the system does not trust, or one of another name, is told on the card ("The
  certificate at this address did not pass the check") and goes no further; a handshake that breaks off, as with plain
  HTTP at that address, is a player that does not answer. The address field takes `https://` before the host; typed by
  hand it turns the port of the plugin into 443 and back where the port is still the other scheme's, and a pasted link
  of HTTPS without a port gives 443. Such a player is none of the found ones, which the plugin announces at its own
  address, and its settings offer no other form of the host: a certificate is for a name. Tried on the Android 17
  emulator against a proxy whose certificate is signed by itself; a trusted one was tried by the unit tests alone.
- **Wi-Fi without internet:** Android moves traffic to mobile data when Wi-Fi has no internet, which loses the player.
  The app follows its Wi-Fi and Ethernet networks and their subnets (`network/LocalNetworks.kt`). Each socket of the
  app's HTTP client is bound, as it connects, to the network whose subnet holds the player's address, and a name the
  default network does not know is looked up in those networks: the connection, the checks of the list, the calls with
  the app closed and the transfers all go there, whichever player they are for. The web view makes its sockets itself,
  so while it shows a player the whole process is bound to that player's network (`bindProcessToNetwork`), and the web
  view is made only after that; a socket of the app to a player elsewhere is bound to the default network meanwhile.
  Only a private address is taken for a network's own (10/8, 172.16/12, 192.168/16, fc00::/7): a network may name any
  subnet, and one the system has found no internet through would take what is meant for the internet. A player in no
  such subnet (behind a router, through a VPN) is reached through the default network as before, and so is one whose
  network a VPN refuses to bind: a VPN that takes all traffic lets no app past it unless it says otherwise, both
  bindings are refused (`EPERM`), and the player is reached only where the VPN itself leads to it. Not binding the whole
  process always: the calls and the transfers run without the web view, and a player through a VPN or the internet would
  be lost. The jobs of the transfers ask for any network, not one validated as `NETWORK_TYPE_ANY` does. Tried on Android
  11 (a OnePlus, whose "intelligent" switch keeps such a Wi-Fi and sends the traffic to mobile data): connecting, the
  web view, the controls and the search work; with a VPN that takes all traffic the player is lost until the VPN is off,
  and slow where the VPN leads back to it; a VPN that leaves the local network alone changes nothing. On the emulator of
  Android 17 the system takes that request and runs the job; a Wi-Fi without internet is not tried on Android 14 or
  later.
- **Access:** the requests to a player go with `Authorization: Bearer` and the token of the session it opened for the
  device ([web-api.md](web-api.md), Access), added by a network interceptor to what goes to the player's address alone,
  wherever a redirect leads; without a token they go as anybody's, which a player open to everyone answers. The app
  keeps no password and signs nothing: the plugin's Digest is for the old app.
- **Local network permission:** targeting Android 17, the app asks for `ACCESS_LOCAL_NETWORK` at run time before it
  reaches a player (see [android-probe.md](android-probe.md)).

### The API, through the app

In the app the web client reaches the player's API through the bridge and never by itself
([android-bridge.md](android-bridge.md) has the messages):

- `web-client/app/_api/helpers/transport.ts` is the one way to the API, made twice: with `fetch` and `EventSource` in a
  browser, with the bridge in the app. Requests, images and the stream of events all go through it, and it keeps
  `connection.ts` told.
- The app makes the client's requests with its own HTTP client, as the device the player let in, and answers with what
  the player said. It makes no request that leaves `/api/` of the player's address: any version of the API, so that a
  client of a newer player needs no newer app.
- The app keeps the one stream of events and tells the page of it: each event with its name and data, and `open`
  whenever the stream opens, on which the client reads its state anew. A page that begins to listen while the stream is
  open is told so at once.
- The connection state is the app's too: the banner, paused queries and blocked navigation of the client work unchanged,
  fed by the app. The silence watchdog and the retries are in `PlayerConnection`.
- Images the player lets be kept (the covers, which it names by their bytes) are kept by the app's HTTP cache, which the
  notification's covers share.

### Authentication in the web view

There is none. The web view loads the player's pages, which are public, and has no login: `onReceivedHttpAuthRequest`
cancels whatever asks. The handler is told the host and the realm of a challenge, not its scheme nor the port, so it
cannot tell the player's `Digest` from a `Basic` challenge of whoever answers for the player's address, and an answer
would give a password in clear (found on the emulator); the app keeps none to answer with anyway. A player that lets the
device in no more is found by the app's own requests and its stream (`401`); the app then disconnects, and the card of
the player says that access is needed. The token is kept until another takes its place: the player answers a token it
does not know as it answers none, so one open to everyone refuses nobody, and the player that refused may be another one
that had the address for a while.

The web view shows the player's pages only: a link that leads elsewhere opens in the browser, and the page gets nothing
it asks another address for.

### Downloads

- The system `DownloadManager` sends no header of the app's when it resumes a download, and the app's token is not to be
  handed to another app. Downloads are native: OkHttp with the app's client, `Range` to resume, written to
  `MediaStore.Downloads` from Android 10 on (no storage permission; hidden from other apps while pending), progress in a
  notification with a button that cancels. Android 8 and 9 have no such collection: the file goes to the public
  downloads folder, which needs `WRITE_EXTERNAL_STORAGE` (asked for with the first download), and the system is told of
  it by `MediaScannerConnection`. The system's type of the file comes from its name: given the player's type, MediaStore
  numbers a name that is taken after its extension ("Alpha.wav (1)"); without it, before ("Alpha (1).wav"), which the
  finished notification shows.
- The page has no login to save a file with, so the client asks the app over the bridge: `download` with the path of the
  file ([android-bridge.md](android-bridge.md)). The app asks the player first, as the browser did, and answers with the
  player's refusal, which the client shows as before; on a good answer it schedules the job, which asks again. Until the
  app names the feature the client offers no download in the app. The notifications are asked for with the first
  download (Android 13+).
- In the background: one `JobService` (`transfers/TransferJob`, of the uploads too: `Transfers` has what the two share,
  the jobs, their notifications and buttons, the retries and the waiting), a user-initiated data transfer job on Android
  14+ (`RUN_USER_INITIATED_JOBS`, no time limit, shown among the running apps, its notification set by the job), an
  ordinary job before that (`setOverrideDeadline(0)`, stopped by the system after ten minutes and started again). A
  stopped job is rescheduled and resumes from the file's length, with `If-Range` and the `ETag` of the file its bytes
  are of (the plugin's: size, time of writing and time of the last change of the file's record, so a file written over
  with its time set back is another; see web-api.md). A file the player has changed meanwhile comes whole, and the
  download starts over; so does one whose length in `Content-Range` is another, that answers `416` short of its length,
  or whose rest comes without the tag it was asked for under. A tag is kept only if it is of the plain characters a
  header takes: with any other the request for the rest could not be made, and the job would fail each time it ran. What
  a download learns of the player's file is kept apart from its job, in the app's preferences under the file it writes
  to (`DownloadStates`, `downloads.xml`, out of backups: on another device it names nothing): the system runs a job
  again with what it was scheduled with, so one that started over would ask for the rest of the file it began with and
  start over on every run, without end where a run is too short for the file (ten minutes before Android 14). The file
  is emptied before the new tag is kept, so what is kept never names bytes of another file; a state that is lost costs
  one more start. The tag is of the file as an answer begins, and a file written to while it is sent comes as a mix of
  two under the tag of the first. So with the file whole the app asks for the rest once more, under the tag: `416` with
  the same tag ends the download, anything else starts it over. A download that started over three times is given up
  with a word of it: a file that is being written, a radio capture, is another each time it is asked for, and so cannot
  be saved until it is done. A broken connection is tried again within the run after 2, 4, 8, 15 and 30 s while nothing
  more comes, a minute in all (a restart of the player, a moment without Wi-Fi). After that the download waits instead
  of failing: it keeps what it has, its notification says there is no connection, with Continue (the job scheduled anew,
  at once) and Cancel, and the job is handed back to the system with its backoff (`jobFinished(params, true)`, 30 s
  doubling). The system runs it again when it sees fit, and on the Android 17 emulator it did not in 38 minutes with the
  job ready and the app on the screen (its batching of jobs that need the network allows 31,
  `conn_max_connectivity_job_batch_delay_ms`); a transfer the system stops for the network shows the same notification.
  So the app runs the downloads of the connected player again itself as its connection finds the player (`online`
  turning true), 3 s later so as not to meet the start of the screen; the other way round, a download the player sends
  its file to has the connection try at once (`retry()`, as the banner's button), so that the banner does not wait out
  its own pause of up to 30 s while the file comes. A download is its job and its notification and nothing else (the
  user's choice: a notification gone is a download given up): the waiting notification put away cancels it and deletes
  what it has; a restart of the device ends both, and the app deletes such leftovers as it starts (its own pending files
  of `MediaStore` older than a minute that neither a job nor a notification names, by the file kept in each; Android 10
  cannot ask for pending files alone, and the system deletes them after a week). The buttons carry the download
  themselves, for the system drops a job whose app does not answer `onStartJob` in time (seen: the web view and the
  media session starting on the starved emulator's main thread): such a download goes on from Continue alone. Android 8
  and 9 write a hidden `.aimp-download-…` file and give it its name once it is whole. By its sources the system drops
  the updates of an app's notifications that come faster than five a second, by an average of the app's pace
  (`NotificationManagerService`: "Shedding"), and the last word of a download as readily as a tick of its progress. So
  the downloads send theirs one at a time: what became of a download a second after the app's last notification, which
  the system takes whatever came before, and the progress only while none of those waits. What the device refuses to
  write, a full disk above all, ends the download with a word of it, and does not wait for the player. Tried on the
  emulator: the player gone for 15 s (went on by itself in the run), for more than a minute (waited, went on 3 s after
  the connection was back), the waiting notification put away (job and file gone), the device restarted mid-download
  (nothing went on, the file was deleted as the app started); each saved file matched. With the notifications sent one
  at a time: two downloads at once, ended four seconds apart, each told so; one that waited went on and told the
  player's refusal; Cancel took the notification and the file. With two at once the starved emulator read so slowly that
  the player cut each connection every ten seconds or so (its server gives a write 5 s), and each went on from where it
  was. A 300 MB file changed early on (a byte at 100, its time of writing set back) while the player was closed, then
  opened again: the player sent it whole, and the saved file matched the new one. A 200 MB file changed in place while
  it was sent, at 90% and with no break after: the question at the end found another file (`416`, another tag), and the
  download started over. One that had started over, its job stopped as by the system's timeout
  (`cmd jobscheduler stop -s 3`) and run again: it went on from where it was under the kept tag, not from the start, and
  matched the player's file. A download whose file was last written to a day ago is given up; so is one whose player
  refused (its words), whose file the user deleted, or whose player is no longer in the app. Chosen over WorkManager in
  foreground mode for Android 8–13: that needs the `dataSync` foreground service type, which Google Play asks to
  justify, and a second way of doing the same. A plain coroutine dies with the process. Tried on the emulators (Android
  17 and 11): a 400 MB file with a Cyrillic name, a connection broken by the server (httplib's write timeout of 5 s,
  when the starved emulator read too slowly) and a job stopped by the system both resumed, the checksum matched; cancel
  deletes the pending file. Not tried: a phone, Android 8–9, Wi-Fi without internet (stage 12, see Network).

### Uploads

- The page has no login to send a file with, and a file of gigabytes does not go through the bridge, so the app sends:
  the client asks over the bridge for an upload to a path of the API (`upload`), the app opens the picker, streams one
  multipart as the server expects (see the drag & drop upload in [web-api.md](web-api.md)) and tells the client's upload
  queue of the progress and the outcome (`uploads`, the whole list whenever it changes, and at once to a page that
  greets); the queue's Cancel and OK are the app's (`cancel`). The notification tells the same, with its own Cancel: the
  user's choice was both. Until the app names the feature the client offers no upload in the app, and in the app it
  takes no files dropped on the page: the page could not send them. The client asks the transport what it can do, never
  whether it runs in the app: `sendFiles` (a browser: its own dialog and drops), `picker` (the app: files, a folder
  where it names `uploadFolder`, and the files shared).
- **Files:** `ACTION_OPEN_DOCUMENT` with several, filtered by the types of the formats the player takes (those the
  system knows, and any audio); at most 100 in one upload (each is named in the job), and the page is told how many more
  were picked.
- **Grants:** the picker's grant of a file, and that of a file shared, belongs to the screen (seen on the emulator: its
  owner is the activity), and an upload outlives the screen and the process. The job of an upload holds the grant itself
  (`JobInfo.setClipData`, with the prefix flag for a folder): the system keeps it for as long as the job is there, hands
  it to the job it schedules in place of one (a stop, a backoff, the app scheduling it anew while it holds it), and
  drops it with the job. Seen on the emulator: the screen gone, the job's grant alone read the file through a stop by
  the system and through a wait for the player. A job the system dropped has no grant to go on with: its upload fails as
  a file that is gone. Stage 10 took lasting grants instead (`takePersistableUriPermission`), at most 128 of an app (512
  from Android 11), which a file shared does not offer.
- **Folders:** `ACTION_OPEN_DOCUMENT_TREE`, walked with `DocumentsContract` each time the upload is sent and sent whole
  with relative names (`Album/CD1/01.flac`), as a folder dropped in a browser: the same system files left out
  (`droppedFiles.ts`), the same order by path with numbers by value. The page is told `empty` for a folder with no file.
  The player's `uploadFileLimit` is checked with its settings before the files go. In a browser the menu offers a folder
  too, through `<input webkitdirectory>`, where a fine pointer is (mobile browsers pick files instead).
- Uploads run in the job of downloads, so that they outlive the page in the background. An upload is one request, which
  the player takes whole or not at all: one that broke off, or whose job the system stopped, is sent again from the
  start; one whose player is not there waits for it as a download does, and goes on as the app finds the player. One
  whose body went whole and whose answer was lost is given up with a word of it: sent again, its files could go to the
  playlist twice. For the same reason a job stopped once the body went whole is not run again, and tells what became of
  the files as it ends. Before the files go the app asks for the player's settings: a refusal of the device comes then
  and not in the middle of the files, and an upload the player would refuse (uploads turned off, larger than it takes)
  is refused before it goes, for a player that refuses a request before its body has come closes the connection, and the
  answer is lost in the files being sent. A player that keeps breaking an upload off while it answers otherwise refuses
  it. The uploads of a playlist go one after another, in the order they came, as from a browser. Before Android 14 an
  ordinary job is stopped after ten minutes and sent again from the start, so an upload longer than that never ends
  there; a foreground service would have to be justified to Google Play.
- The notification of a finished upload opens the playlist the files went to (`showPlaylist`; a new one by the `id` of
  the player's answer): the app connects the upload's player, leaving another one through the list, which shows the
  connection being made; the page is told once, as it greets the app. Other apps may send the activity the same intent,
  but know no id of a player: those are the app's own.
- Tried on the Android 17 emulator against a player with a login: three files, one of 53 MB with a Cyrillic name, went
  in one upload, with the page's queue and the notification telling of it, and the file on the player matched; Cancel on
  the page mid-upload (the player kept nothing, the grant given back); the job stopped as by the system's timeout
  (`cmd jobscheduler stop -s 3`), run again and sent from the start (matched); the player killed mid-upload (waited,
  went on as it came back, and told the player's refusal: the killed player had a new playlist). Not tried: a phone,
  Android 8–13.
- **Shared files:** the activity takes `SEND` and `SEND_MULTIPLE` of `audio/*` and of the types of playlists (CUE, M3U,
  XSPF, WPL, ASX), offered as “Upload to AIMP” (the filter's label; Android 10+ shows it below the app's name), and the
  player takes what it plays, as from a drop (`singleTask`: one activity in the app's own task, the files come in
  `onNewIntent`), documents of other apps only (`content:` of a provider that is not the app's: one naming the app's own
  files would have it send them to the player). The app keeps them until the page says where they go: the page of the
  connected player asks (`shared`: one of its playlists, at its end, or a new one), and sends them with an `upload` of
  the source `shared`; with no player connected the list of players shows how many wait, with Don't send, and the page
  asks once a player is connected. Files shared anew take the place of those that wait; the process gone, they are gone.
  An app opened again from the recent ones gets the intent it was first opened with (`LAUNCHED_FROM_HISTORY`): files
  shared then are not taken again, the grant of them went with that screen. Not `application/octet-stream` (the user's
  choice: the app would be offered for any file of no known type), which is what the system gives a CUE sheet
  (MediaStore, Android 17): a sheet alone is not offered, one shared with its audio is, for a mixed choice goes as
  `*/*`, which any filter of types matches; a sheet goes with a folder too. M3U is `audio/x-mpegurl` there, XSPF
  `application/xspf+xml`.
- Tried on the Android 17 emulator (stage 11): a folder with a Cyrillic name, a subfolder and system files (`Thumbs.db`,
  a dot file) went whole, matched, the system files left behind; a 210 MB file, its job stopped by the system's timeout
  and the screen removed, sent from the start on the job's grant alone (matched); the player killed mid-upload, the
  screen removed: the job waited, and the system ran it again later on the grant it handed on (matched); with the screen
  there the app ran it as it found the player. A file shared with no player connected showed on the list of players, and
  the page asked once connected; Cancel dropped it. Not tried: a phone, Android 8–13. Seen: after the screen was
  removed, the app did not run the waiting job itself as it found the player again; the system did, later. Shared from
  the Files app: an XSPF of a stream (its URL went into the playlist), an XSPF with a WAV, a CUE with its WAV (its
  tracks went in twice: the player's `AddList`, given a sheet and its audio as files of their own, expands both into the
  sheet's tracks, as from a browser's drop; in a folder they go in once).

### Notification and volume

- Media3 builds the notification from the session; the foreground service runs while the player plays (type
  `mediaPlayback`) and for ten minutes after it has paused or stopped (`DEFAULT_FOREGROUND_SERVICE_TIMEOUT_MS`, which is
  also the most Media3 allows), then leaves the foreground and keeps a dismissible notification. Media session
  notifications are exempt from the notification permission of Android 13.
- The session shows the track the player is on and whether it plays. A stopped player is shown by its name, as
  `Stopped`, with the cover of a track that has none (the app's sign on black), as the player's own mobile app shows an
  empty player: the session is never empty, for Media3 takes the notification away at once when it is, and the
  foreground with it, and the app would then never hear the player begin again. A lost player keeps its track and plays
  no more.
- Before the player has played since the app connected, the service is not in the foreground, and out of sight the app
  is cut off from it within seconds (Android 17): the notification shows the stopped player until the app is opened.
- The service is started by a controller the screen of the connected player holds, and ends when no player is connected.
  It is not open to other apps: the system reaches the session through its notification, and so does the watch's
  companion app (not tried on a watch yet).
- A task swiped away while the player plays leaves the service and the notification, which opens the player's web client
  again; swiped away otherwise, it takes them along (Media3's own rule).
- The notification has a button of its own, ✕ "Disconnect" (the web client's icon and word): the app leaves the player,
  which goes on as it was, the notification goes, and the app's window closes as after Back: the app stays among the
  recent ones. The next start is a cold one, which connects the player marked for it. The command is given to trusted
  controllers alone: the system's and the notification's.
- Covers come from `GET /api/v1/covers/{hash}?size=512` through a bitmap loader that uses the app's client and its
  cache.
- The position is extrapolated from the last `player` event, as the web client does; a lost player stays where it was
  when it was lost.
- The controls are play, pause, next, previous and the seek bar. A command shows at once what it is to do, and is sent
  apart: the request is answered before the player's event comes, and a state read in between would put the seek bar
  back where it was. What the player tells next stands, and so does what it told last when the command fails.
- Previous is the track before, as the player's own button and the web client's have it, never the start of the playing
  one, which Media3 would choose after the first seconds of a track: the session takes the command for the track before
  whatever the position. Both commands of each kind are offered, `COMMAND_SEEK_TO_PREVIOUS` and
  `COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM`, and so for next: the system's media card (Android 13 and later) is content with
  either, but the notification's own buttons before that send a media key, which Media3 drops without the first.
- The player's play starts a playing track anew and its pause is a toggle, so neither is sent to a player that is
  already there. Media3 pauses its player as it stops the service; a player the app has disconnected from is sent
  nothing, and goes on playing.
- The buttons of a headset do not reach the session: the system gives them to the app that last played sound, and this
  one plays none. Playing silence would get them (the probe has it), and would also take them from the music app of the
  phone itself, so the app does not.
- The rocker: the session is a remote one with 20 steps of 5 % (`DeviceInfo.PLAYBACK_TYPE_REMOTE`, from the start and
  always: Media3 gives the platform session its kind and its commands only as the device info changes). The system's
  volume panel then shows the player's level with a cast icon, and the phone's own music below it. A step or a level set
  in the panel sends `PATCH /api/v1/player` with `volume`, one request at a time with the latest change: the rocker
  repeats faster than the player answers, and two requests at once may reach it in either order. For 2 s after a change
  the level shown is the one made here, as the web client's slider has it, or the player's echoes of the steps before
  would take it back and the next step would start from there. The player tells 0 while muted and brings the level back
  as it is unmuted: a step down then does nothing, a step up unmutes it; the mute key does not reach a remote session.
- Android routes the rocker to a remote session only while it plays (AOSP `getDefaultVolumeSession`), screen off
  included; paused, the rocker is the phone's own. The emulator cannot try the screen off: a key injected there goes to
  the app, not to the sessions. OEM builds differ — verify on a Pixel and a Samsung, screen on and off.
- The media card's output chip still says "This phone": the system names the device by the session's MediaRouter route,
  and the app has none (a route provider would put the player in the output switcher, as if the phone's sound could go
  there).
- Not MediaRouter: it routes the phone's own audio to another device, which is not the case here.

### Calls

Each player has its own action for a call: nothing, a lower volume (a set share) or a pause. While a call rings or goes
on, the action applies to every saved player that has one and answers, whether the app is connected to it or not. After
the call the volume or the playback comes back unless the user changed it meanwhile.

- **Ordinary calls, with the app closed too:** a manifest receiver of `PHONE_STATE` with `READ_PHONE_STATE`, asked for
  when the user first turns an action on (the system calls it "make and manage phone calls"), with the notifications
  from Android 13 on; refused, the card of each player with an action and the choice itself say so, with a button that
  asks again or opens the app's settings; not while the system asks, and what tells it is one state for the whole app.
  The permission is checked with its app op (`PermissionChecker`): OxygenOS 11 takes it back in its settings by the app
  op alone (`REVOKED_COMPAT`, still granted), and answers a request then with "granted" without asking; the way back is
  through the settings. The system wakes an app that is not running for the broadcast
  (`FLAG_RECEIVER_INCLUDE_BACKGROUND`), but not one the user stopped by force in the settings, and sends it once per
  state without `READ_CALL_LOG`. It sends the requests to the saved addresses; there is no time for discovery. To be
  verified on OEM builds that stop background receivers.
- Ringing and talking are a call alike, outgoing calls too; only a playing player is changed, and a volume is only
  lowered (to the player's share), never raised. After the call a lowered volume comes back if it is still the one set,
  and a paused track resumes if it is still paused on it.
- Each player changed has a notification (channel "Calls", silent, among the ordinary ones) with a button that undoes
  the change at once: "Restore" sets the volume as it was, whatever it is now, "Resume" plays a paused player; put away,
  the notification forgets its change. A player that does not answer as the call ends keeps its notification, and the
  button undoes the change later; a notification left without its change goes as its button is pressed. The button's
  broadcast is sent ahead of the others (`FLAG_RECEIVER_FOREGROUND`), for which the system waits ten seconds: it has 7
  s. The notifications only show: what was changed is kept in `call.json` (out of backups), by player, for after each
  broadcast the process is a cached one, which the system may end at any time, a notification or not (only a foreground
  service keeps it), and the notifications may be refused. The record names the boot of the device and is forgotten
  after a restart (agreed with the user); one that cannot be read, as another version of the app may have left it, is
  forgotten too, with a warning in the log.
- The states are taken one after the other in the order they came: a process started for them gets a short call's start
  and end at once, and the end taken first would leave the player paused. A pause is waited for until the player tells
  it (up to 3 s): AIMP fades out for about half a second, playing still by its word, and a short call's end would take
  it for resumed by the user. Each state has 30 s, from its broadcast on (the system waits a minute); which call goes on
  is noted even where the time is over before the requests are made, so that an end given up is an end still.
- **Calls in messengers** (and the phone's own with no permission), by the phone's sound, while the media session
  service runs, that is while its notification is there (`SoundCalls`): a ringtone, a voice or the microphone of a call
  or the mode of a phone's call is a call; the mode of communication alone is a call being placed. What plays is told by
  `AudioPlaybackCallback` (Android 8+, anonymized but with its usage, active players only), what records by
  `AudioRecordingCallback`; the mode by `OnModeChangedListener` from Android 12 on, and before that it is looked at
  every second while the service runs (Telegram's beeps of a call placed were not told of on Android 11, the mode is the
  one sign of it). The end of a call is taken after its sound is gone, by the shortest wait of what was heard of it: 0.5
  s after the mode of the phone's own call (`MODE_IN_CALL`, which the system alone sets; the mode of a ringtone any app
  may set, and it counts as a ringtone), 2 s once the microphone of a call was on, 5 s after a ringtone or beeps alone
  (the ringtone gives way to the voice as the call is answered, 0.6 s on the phone; beeps every 2.4–3.3 s), and after
  the mode of one only placed 30 s on Android 12+ (the system takes the mode back after some seconds without a voice,
  AOSP; not tried with a messenger), 2 s before (OxygenOS 11 keeps it while the call is placed). The system keeps the
  mode of the phone's own call after the call's end, while the tone of the end plays (3 to 7 s on the emulators; not
  measured on a phone), which is why the sound of a call the telephony tells of does not count (see the last point). The
  service starting with no call undoes what an earlier one left. Tried on the user's phone with Telegram: incoming,
  outgoing, answered and busy; the volume comes back 2–3 s after the end.
- What a messenger's call does to the sound, seen with `dumpsys audio` on the user's phone (OnePlus 8 Pro, Android 11,
  Telegram; WhatsApp's history the same while talking); `mCallState` of the telephony stays 0 throughout. Ringing: the
  mode stays `NORMAL`, the messenger plays its ringtone with `USAGE_NOTIFICATION_RINGTONE`; missed, the ringtone stops
  and nothing else changes. Talking: `MODE_IN_COMMUNICATION`, a player of `USAGE_VOICE_COMMUNICATION`, the microphone
  with `VOICE_COMMUNICATION`. Calling out: `MODE_IN_COMMUNICATION` at once, "mode IN COMMUNICATION timeout" in the log 3
  s later while nothing plays or records (the system may put the mode back), no player while it rings at the other end,
  then the voice and the microphone as it is answered (here after 6–7 s). The end: `MODE_NORMAL`, nothing plays. So the
  mode alone misses the ringing; what plays (`AudioPlaybackCallback`, Android 8+) tells both phases, and the end of a
  call is to be taken after a grace that bridges calling out and the answer.
- Both feed one call state (`told`): a call begins with the first source that tells of it and ends with the last, so
  that a call seen by both changes a player once; an end with none left is an end whatever was known before. The sound
  that begins while the telephony tells of a call is the sound of that call and does not count: the volume comes back
  with the telephony's end, as with the app closed, not seconds later with the sound's (tried on both emulators). A
  messenger's call that began before the phone's goes on after it; one that begins while the phone's call or its
  lingering sound goes on is missed. Where the sound is first, by the mode's listener ahead of the broadcast, the call
  ends with the sound.

### Discovery and credentials

- mDNS: the plugin announces the service `_aimp-remote._tcp`, and the app looks for it with `NsdManager`. The UDP
  discovery on port 3332 stays for the old app alone. A kept player is its address and nothing else: the app connects to
  the kept address only. `GET /api/v1/settings` tells whether the player lets the device in (`401` where it does not),
  and the record `access` of the announcement whether a found player lets in only the devices it has allowed
  (`approval`).
- The token of the device goes only to the player that gave it. Over plain HTTP, before the token goes to an address for
  the first time, the app asks whoever is there to prove that it has the session of the token
  (`POST /api/v1/access/proof`, `SessionProof`), and asks again after anything happened to the networks of the device
  (`LocalNetworks.state`: one came or went, or got other addresses or routes, the mobile one and a VPN among them): in
  another network another player may have the address, while in the same ones it is taken to lead where it led. The
  system tells of a change a moment after it; a socket to a player in a local network is bound to a network the app has
  been told of, so only a request to a player elsewhere, begun in that moment, goes by what was proved before. A player
  that gives no proof is asked as anybody: one that lets in its own devices alone refuses, and opening its card asks it
  to let the device in, whose token takes the place of the one there was. Over HTTPS the certificate tells the player,
  and no proof is asked. A player that does not take the name it is kept by (`403`, the open mode and a name that is
  none of the computer's) is told apart.
- Before Android 14 the system resolves one found service at a time for each `NsdManager` and cannot cancel a
  resolution, and one that never ends stops the others for as long as the process lives: seen with a record Windows kept
  without its TXT (`Home PC(1)`, left where a registration was once taken back by the wanted name and not the one the
  system gave). The app resolves through one queue for the process, gives a resolution ten seconds, then leaves its
  manager for a new one and does not ask for that service again until the system has lost it.
- A found player is kept by the name its address has in the local network's DNS where it has one, so that an address
  changed on the router, by DHCP or by a static entry, does not take the player from the app: the app asks the name
  servers of the Wi-Fi network for the PTR record of the address itself, over UDP, as the system asks the default
  network's servers or those of private DNS, and keeps the name only where it stands for the address again as the app
  looks the player's host up; else the address. A found player shows once its name is looked up, by the name with the
  address under it, and is the kept one that has its address or its name, whether that name stands for anything now or
  not. The card of a kept player shows its host alone; its settings offer the other form of the host under the address
  ("DNS: …" or "IP: …"), and the web client's About shows both, told over the bridge.
- A player that answers `401` is asked to let the device in as soon as the user opens it, which is the user's word for
  that: `POST /api/v1/access/requests` with the name of the device (the one given in the system's settings, else its
  maker and model) and the kind `app`. A dialog shows what the player saw, the name and the address, and asks to allow
  the connection on the computer with AIMP, or on another connected device where one could; the app asks what became of
  the request every two seconds, for the player holds no connection open for it. Allowed, the token is kept with the
  player and the connection goes on; declined or gone after its ten minutes, the dialog says so with Retry; Cancel, Back
  and the app leaving the list take the request back. A touch beside the dialog does not: the phone is in a hand on its
  way to the computer. A player connected by itself (on a cold start, from a notification) is never asked: its card says
  that access is needed, until the user opens it.
- The card of a kept player has a lock while the player lets in only the devices it has allowed, and says "Access
  needed" while it does not let this device in: the check every 15 s asks with the player's token.
- The token stays with the player when the user gives it another address, as the address of a computer changes.
- A device whose session may manage the connections hears of the devices that wait to be let in, in the `accessRequests`
  event of its stream, which `PlayerConnection` keeps (`waitingRequests`; the player tells nothing while its own setting
  to tell of them is off). For as long as the app is connected to that player, each request has a notification of its
  own in the channel "Requests for access", with the words of the plugin's own ("Pixel (192.168.1.7) asks for access to
  the player") and the player's name; it goes as the request goes (allowed, declined, taken back, too old) and all of
  them as the player is left. A tap opens the app on that player, connecting it, and its page shows the connections
  (`showConnections`, see [android-bridge.md](android-bridge.md)). The notifications are asked for (Android 13+) as the
  app learns that the connected device may manage the connections, and the requests that wait when the user allows them
  are told of then: the app looks again each time a screen of it comes back. Refused, the web client's mark on the card
  of the player stays the one sign.
- The tokens are kept in DataStore, in a file of their own in the app's private storage, and not sealed with a key of
  the Android Keystore: such a key stays on its device, and the tokens would not survive a move to a new one. A backup
  takes them only in a transfer from device to device, where the new device takes the place of the old one; a copy in
  the cloud has the list without them, and a phone restored from it asks to be let in again. From Android 12 on the
  rules name the two apart; on Android 9 to 11 one list serves both, and the tokens go with `deviceToDeviceTransfer`
  only; Android 8 cannot tell the two apart and backs up the list alone.
- No file the app keeps stops it, whatever a backup, another version of the app or a broken write left there
  (`players/JsonStore.kt`). One that cannot be read (the list of players, the tokens, a player's settings or favorites,
  `call.json`) is forgotten with a warning in the log, and the app goes on as without it. A key this version does not
  know is skipped, and a value it does not know gives way to the field's own. Of a file that can be read, what the app
  could not keep is left out: a player whose id is not the app's or whose address is none, a token that could go in no
  header, a favorite that is no record the bridge would take.
- The app works with the plugin 3.0 and later, and tells an older one before it asks for access or opens the web view:
  the web client of the plugins 2.0 knows nothing of the bridge and reaches the API by itself, which the web view has
  nothing to be let in with. The plugin names its version in the header `AIMP-Remote-Control-Version` of every answer,
  the `401` of the check among them, and in the `version` of its mDNS announcement; a plugin that names none is older
  than 3.0. Such a player stays in the list, with a card that says to update the plugin.

## Web client changes

Each made in the stage that needs it, and described in a bridge contract (`docs/android-bridge.md`, begun in stage 2 and
extended by the later ones):

- detecting the app, and the button that disconnects from the player;
- one way to the API, made twice, for a browser and for the bridge: requests, images, events and the connection state;
- the download of a track and the upload of files asked of the app, and hidden in the app until it can do them.

Done in stage 12, the icons as SVG in place of the icon font. Over a slow link (seen through a VPN that leads back to
the player) the font of 1.1 MB came later than the three seconds a browser hides its text for, and the buttons showed
the names of their icons. Each icon is an import, now of `@iconify-icons/material-symbols`, one module per icon (first
`unplugin-icons` with `@iconify-json/material-symbols`), the same Material Symbols (Apache 2.0, weight 400) under the
names of fonts.google.com with hyphens for underscores, `-outline` for the unfilled one. Only the imported icons reach
the bundle, a wrong name fails the build, and nothing waits for a font; the icons are in the exported HTML. Subsetting
the font instead would need a list of names kept by hand, for they come from properties and data, and a ligature font
keeps every ligature of the letters left in it. The drawings match the font's at 18 to 40 px; no fill was animated. The
licence goes to the notices as the package ships it.

## Repository and builds

- The app lives in `android/` in this repository, beside `plugin/` and `web-client/`: the bridge is a contract between
  parts of it, and the docs and the e2e bench are shared.
- Its own tags, `android-v*`, and its own workflow with path filters; the plugin's releases are tagged `plugin-v*`.
- `versionCode` comes from the version in the sources (1.2.3 → 10203), never from a CI run number, so that F-Droid
  builds the same number.
- AGENTS.md and the protocol doc call the old app "the app"; with the new one they say "the old Android app".

### Tools

Android Studio, Kotlin 2.x, AGP, Gradle Kotlin DSL with a version catalog. Compose BOM, Material 3, Media3 session,
OkHttp, kotlinx.serialization, kotlinx.coroutines, DataStore, androidx.webkit. `minSdk` 26, `targetSdk` the latest. R8
with resource shrinking.

The system web view must be 111 or later, the Chromium the web client is built for (the baseline of Next.js), and have
the message listener of the bridge; the list of players asks for an update where it is older, and connects to no player
until then. Android 8 and 9 get the web view up to 138 (Chrome 138 was the last for them, in 2025), which is enough, but
no more security updates.

### Testing

- JUnit for the HTTP client, the request for access and the SSE parser, Robolectric for the service.
- The emulator against the throwaway AIMP of the e2e tests, at `10.0.2.2`.
- A real device for discovery (the emulator's NAT drops broadcasts), the rocker, calls and OEM behaviour.
- `chrome://inspect` for the web view in debug builds (`setWebContentsDebuggingEnabled`).

## Signing and distribution

- **One signing key everywhere**, so that users can move between sources without reinstalling and losing their players.
  Kept in two safe places outside GitHub, and in CI secrets.
- **Google Play:** 25 USD once; identity check; a new personal account needs a closed test with 12 testers for 14 days;
  privacy policy, data safety form, a declaration with a video for the `mediaPlayback` foreground service; AAB. Play App
  Signing with **our own key uploaded** at registration, so that Play and GitHub builds match. Paying from Russia may
  not work — check first.
- **F-Droid:** builds from source; all dependencies are free. Merge request to `fdroiddata` with metadata; reproducible
  builds let it publish our signature. Risk: the unlicensed AIMP SDK in this repository — ask the F-Droid reviewers
  early; their metadata can delete it before the build.
- **GitHub releases** with the APK; IzzyOnDroid and Obtainium take it from there.
- **No self-updater**, so that one build serves all sources and Play's rules on updating outside Play are kept. A link
  to the sources is fine.
- Google's developer verification for apps outside Play (from September 2026 in four countries, worldwide in 2027) —
  check its state before release.

### Release automation

On an `android-v*` tag, GitHub Actions builds the signed APK and AAB, creates the GitHub release with the APK and
uploads the AAB to Play's internal track with `fastlane supply`, whose metadata layout F-Droid reads too. Play access
through Workload Identity Federation rather than a JSON key. Promotion to production stays manual. The first AAB is
uploaded by hand: the API cannot create the app.

## Stages

Built: the project, the list of players with their settings, discovery over mDNS, access asked of the players and kept
with them, checked before the web view opens, the web view with back navigation. The logins of stages 1 to 3 gave way to
access by approval of the plugin 3.0 (`docs/web-api.md`, Access); the stages tell what was built then.

The stages, in this order; the first eleven are built too. Each stage is one finished change: it is reviewed and tried
on a device before the next one begins, and builds only on the stages before it.

1. **HTTP base** (built). OkHttp with a Digest session per player; the check made before connecting moves onto it, so
   that the app has one HTTP stack. On a device: connecting, a wrong password and a player that is off behave as before.
2. **The player's own app** (built). The connected player is kept by the container; opening the app shows it at once;
   Back leaves the app; the web client gets the button that disconnects, which leads to the list of players. The bridge
   and its contract begin here, with these messages alone.
3. **The API through the app** (built). The reader of the event stream, `PlayerConnection` with its retries,
   `ConnectedPlayer`; the web client reaches the API over the bridge alone — requests, images, events and the connection
   status — and the web view has no login. Brought forward from the end of the list: everything after it stands on the
   app's one connection, and it closed the web view's answering of any login challenge. On a device: the client works as
   before with and without a login, follows the player, shows a loss and comes back, and a changed password leads to the
   login.
4. **The notification shows the player** (built). The state's types, `PlaybackService` with a session that only shows:
   the track, the artist, the cover, playing or not. The service keeps the connection's network alive out of the screen.
   On a device: the notification follows the player, and comes back after the player restarts or Wi-Fi drops.
5. **Controls** (built) in the notification and on the lock screen: play, pause, next, previous and seeking through
   `PlayerApi`, the position told between events. The app plays no silence for the buttons of a headset.
6. **The volume rocker** (built): the session is a remote one, and the rocker and the system's volume panel set the
   player's volume while it plays.
7. **Ordinary calls** (built): the receiver, the actions, the record of what was changed; they work with the app closed.
8. **Calls in messengers** (built), while the service runs.
9. **Downloads** (built), asked of the app over the bridge.
10. **Uploads of files** (built), picked and sent by the app.
11. **Uploads of folders** and the share target (built).
12. **Polish,** each a change of its own: binding to Wi-Fi without internet (built), predictive back (built), Russian
    and English throughout (built), the web client's icons as SVG (built).
13. **Release:** signing, CI, Play internal track, F-Droid submission.

Stages 7 to 11 depend on nothing after stage 5 and may change places; stages 1 to 6 may not. The covers, once a stage of
their own, came with stage 4: a notification without one was not wanted.

## Open questions

- A player silent for more than ten minutes is lost to the app in the background, and so is one that never played while
  the app was open: the service is then out of the foreground, the system cuts the network within seconds (Android 17),
  and the stream is retried to no end until the system freezes the app. The notification shows the last track until the
  app is opened again. Is that enough, or does the app need a way to stay with a silent player? A foreground service of
  another type would have to be justified to Google Play.
- A player that begins to play while the app is out of sight and out of the foreground, on a system that still gives it
  the network (before Android 17): Media3 is refused the foreground (Android 12 and later) and the notification may stay
  as it was. Not seen yet; to be tried on a phone.
- Can a Play developer account be paid for and kept from Russia?
- Will F-Droid build from this repository with the AIMP SDK in it?
- How do OEM builds route the rocker to a remote session, screen off included?
