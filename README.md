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

With a keyboard the lists take the keys of the player: `Del` removes a track and `Shift+Del` deletes its file, `Q` puts
it in the queue and `Alt+Q` takes it out, `Shift+E` removes the tracks whose files are gone, `Ins` and `Ctrl+Ins` upload
files and a folder, `Ctrl+A` selects everything, `/` searches the list, `Ctrl+F` every playlist and `Ctrl+K` the names
of the playlists. `Space` pauses and resumes, `S` and `R` switch the shuffle and the repeat. The menus and the buttons
tell the keys.

**The Android app** in [android/](android/), for Android 8 and later with Android System WebView 111 or later. It shows
the same web client, loaded from the player, and adds what a browser cannot: a list of players, found on the local
network or added by hand; a notification with the playing track and its controls, on the lock screen too; the volume
rocker for the player's volume; lowering the volume or pausing while a call rings; downloads and uploads that go on in
the background; notifications of requests for access. It needs the plugin 3.0 or later. See
[Installation](#the-android-app); the bridge between the app and the web client is described in
[docs/android-bridge.md](docs/android-bridge.md).

**The old AIMP Remote Control app.** The old Android app (2.0.31) works with this plugin unchanged: the plugin speaks
the protocol of the original one, documented in [docs/remote-control-protocol.md](docs/remote-control-protocol.md).
Playlists, queue, playback, the equalizer, covers, lyrics, the file browser, uploads, downloads and the timer all work
as the app expects. A player the plugin is installed on anew answers the app only once it is allowed on the _Old app_
tab of the plugin's options; one that had the plugin before keeps answering it. The app is no longer maintained and has
been removed from Google Play, and its [official site](https://aimpremote.blogspot.com) has no APK; in practice it is
found in the [4PDA thread](https://4pda.to/forum/index.php?showtopic=499539). Its protocol stays frozen, so new features
come to the browser and the app of this repository.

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

|         | Required                                                                       |
| ------- | ------------------------------------------------------------------------------ |
| AIMP    | 5.00 or later                                                                  |
| Windows | 10 or later, 32-bit or 64-bit                                                  |
| Linux   | 64-bit, glibc 2.38 or later: Ubuntu 24.04, Debian 13, Fedora 39, Linux Mint 22 |

The plugin does not start in an older player or on an older system, although AIMP itself runs on systems older than
these.

Two features need a newer player: shuffling a playlist by groups needs AIMP 5.10, and marking the tracks whose files the
player did not find needs AIMP 6.0.

Tested with AIMP 5.00 to 5.40 on Windows and AIMP 6.0 on Windows and Linux.

## Installation

### The plugin

1. Download `aimp_remote_control.aimppack` from the [latest release](../../releases/latest).
2. Open it with AIMP: double-click it or drop it onto the player. If double-clicking does nothing, open _Options →
   Plugins_ and click _install_. The package contains the builds for all platforms; AIMP picks the right one.
3. Enable the plugin in _Options → Plugins_, then open `http://<address>:3333/` in a browser (see [Setup](#setup)).

### The Android app

1. Install the plugin 3.0 or later and enable it.
2. Download `aimp-remote-control-<version>.apk` from the [releases of the app](../../releases?q=android-v) on the phone
   and open it. Android asks to allow installing apps from the browser.
3. Connect the phone to the network of the computer and open the app: the player appears in the list by itself, or add
   it by its address. A player that lets devices in with approval has to allow the phone once.

An update is installed the same way, over the app; its players and favorites stay.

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

## Contributing

[CONTRIBUTING.md](CONTRIBUTING.md) tells how to report a bug, build the plugin, the web client and the Android app, run
the tests, and what lies where. Report a vulnerability privately, see [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE.txt). Bundled third-party libraries keep their own licenses; their texts are collected into
`THIRD-PARTY-NOTICES.txt` (generated at build time, shipped with every release). The Android app shows those of its own
libraries under _About_, in the menu of the list of players.

[plugin/third_party/aimp-sdk](plugin/third_party/aimp-sdk) is the official AIMP SDK, © Artem Izmaylov
([aimp.ru](https://www.aimp.ru/)), vendored unchanged. It ships without an explicit license text and is not covered by
this project's MIT license.
