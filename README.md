# AIMP Remote Control

An open-source plugin for remote control of [AIMP](https://www.aimp.ru/) over the local network: from a browser, from
the Android app of this repository, or from the old **AIMP Remote Control** Android app. For the Windows and the Linux
builds of AIMP.

Not affiliated with the authors of AIMP or of the old app.

![The web client in a browser](docs/catalog/aimp_remote_control_web_en.png)

## Features

- **Playlists:** groups, covers and ratings; search in one playlist or in all; sorting, moving and removing tracks,
  deleting their files where allowed; personal settings of a playlist.
- **Player:** playback, seeking, volume, shuffle and repeat, synced lyrics, track information, radio capture.
- **Queue, sleep timer, sound effects**, equalizer with presets.
- **Favorites**, kept on your device.
- **Adding music:** files of the player's computer, URLs, uploads of files and folders from your device.
- **Downloading** tracks to your device.

## Clients

### Browser

Open `http://<address>:3333/`; the address is in the plugin's options (see [Setup](#setup)). Layouts for a phone and a
wide screen, light and dark themes, English and Russian. The API is in [docs/web-api.md](docs/web-api.md).

The lists take the player's keys; menus and buttons show them:

| Key                     | Action                                                     |
| ----------------------- | ---------------------------------------------------------- |
| `Del`, `Shift+Del`      | remove the track, delete its file                          |
| `Q`, `Alt+Q`            | add to the queue, remove from it                           |
| `Shift+E`               | remove the tracks whose files are missing                  |
| `Ins`, `Ctrl+Ins`       | upload files, upload a folder                              |
| `Ctrl+A`                | select all                                                 |
| `Shift+F10`, `Menu`     | the menu of the row under the cursor, or of the selection  |
| `/`, `Ctrl+F`, `Ctrl+K` | search the list, all playlists, the playlist names         |
| `Esc`                   | close what was opened last                                 |
| `Space`                 | pause and resume                                           |
| `S`, `R`                | shuffle, repeat: with the focus in a list or in the player |

### Android app

In [android/](android/). Requires Android 8 or later, Android System WebView 111 or later and the plugin 3.0 or later.
It shows the web client, loaded from the player, and adds:

- a list of players, found on the local network or added by hand;
- a notification with the playing track and its controls, on the lock screen too;
- the player's volume on the volume buttons;
- lowering the volume or pausing during a call, where set for the player;
- downloads and uploads in the background, sending files from other apps;
- notifications of requests for access.

See [Installation](#the-android-app). The bridge between the app and the web client is in
[docs/android-bridge.md](docs/android-bridge.md).

### Old AIMP Remote Control app

The old Android app (2.0.31) works unchanged: the plugin speaks the protocol of the original one,
[docs/remote-control-protocol.md](docs/remote-control-protocol.md). After a new installation of the plugin, allow the
app on the _Old app_ tab of the options; a player that had the plugin before keeps answering it.

The app is no longer maintained and is gone from Google Play. Its [official site](https://aimpremote.blogspot.com) has
no APK; the [4PDA thread](https://4pda.to/forum/index.php?showtopic=499539) has. Its protocol is frozen: new features
come to the browser and the new app only.

## Security

The player decides which devices control it:

- **With approval**, the default of a new installation: a device requests access and controls the player once you allow
  it, at the player's computer or from a device that may manage connections. Permissions are per device; access can be
  revoked.
- **Open:** every device of the network controls the player, with the default permissions.

Permissions: browsing the computer's files, deleting tracks from disk, downloading and uploading tracks, the timer,
managing connections. An excluded network interface has no open port.

The traffic is plain HTTP, not encrypted: approval keeps out devices that are merely in the network, not one that
listens to it.

The old Android app knows no approval. It is let in by a switch of its own, with a password (HTTP Digest) if set, and
has the default permissions. It opens its file browser from the upload menu, so browsing needs the upload permission
too.

## Requirements

|         | Required                                                                       |
| ------- | ------------------------------------------------------------------------------ |
| AIMP    | 5.00 or later                                                                  |
| Windows | 10 or later, 32-bit or 64-bit                                                  |
| Linux   | 64-bit, glibc 2.38 or later: Ubuntu 24.04, Debian 13, Fedora 39, Linux Mint 22 |

The plugin does not start in an older player or on an older system.

Some features need a newer player:

- AIMP 5.10: shuffling a playlist by groups, the player's grouping and sorting templates.
- AIMP 6.0: marking the tracks whose files the player did not find.
- AIMP 6.0 build 3105: macros in templates, a playlist's own tempo and shuffle.

Tested with AIMP 5.00 to 5.40 on Windows and AIMP 6.0 on Windows and Linux.

## Installation

### The plugin

1. Download `aimp_remote_control.aimppack` from the [latest release](../../releases/latest).
2. Open it with AIMP: double-click it or drop it onto the player. If double-clicking does nothing, open _Options →
   Plugins_ and click _install_. The package has the builds for all platforms; AIMP picks the right one.
3. Enable the plugin in _Options → Plugins_, then open `http://<address>:3333/` in a browser (see [Setup](#setup)).

### The Android app

1. Install the plugin 3.0 or later and enable it.
2. On the phone, download `aimp-remote-control-<version>.apk` from the [releases of the app](../../releases?q=android-v)
   and open it. Android asks to allow installing apps from the browser.
3. Connect the phone to the computer's network and open the app: the player appears in the list by itself, or add it by
   its address. A player with access by approval has to allow the phone once.

An update is installed the same way, over the app; its players and favorites stay.

## Setup

_Options → Plugins → Remote Control_:

- **Access**
  - _Connection_: the player's name, as a browser and the app show it (the computer's name unless set), and the
    addresses the server listens on. Open one as `http://<address>:3333/` or enter it in the app, which also finds the
    player by itself. Untick an interface to stop listening on it. An address whose port another program has taken is
    marked.
  - _Access mode_: with approval or open, see [Security](#security). A player that had the plugin before 3.0 stays open
    unless it had a password.
  - _Default permissions_: what a device without permissions of its own may do beyond playback, that is every device in
    the open mode and the old app. A new device is offered them when you allow it. Only downloading tracks is on by
    default.
- **Devices**: the requests for access and the connected devices. _Allow…_ opens the window of a device to name it and
  choose its permissions; both can be changed later, and the access revoked. Changes on this tab apply at once. The
  checkbox under the lists turns the notifications of requests off.
- **Updates**: once a day the plugin asks GitHub for a newer release, through the player's own HTTP client; the request
  carries only the player's usual User-Agent, which names AIMP's version and the operating system. _Check now_ asks at
  once; the automatic check can be turned off. A newer version shows on the options page and on the player's card in a
  browser, where it can be skipped.
- **Old app**: whether the old Android app is let in, and its username and password. The password is the old app's
  alone: a browser is let in by the access mode.

Ports: TCP `3333` (control, from a browser and the app), UDP `3332` (discovery for the old app). Make sure the firewall
lets AIMP accept connections on them.

## Contributing

[CONTRIBUTING.md](CONTRIBUTING.md): reporting a bug, building the plugin, the web client and the Android app, running
the tests, and what lies where. Report a vulnerability privately, see [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE.txt). Bundled third-party libraries keep their own licenses; their texts are collected into
`THIRD-PARTY-NOTICES.txt` (generated at build time, shipped with every release). The Android app shows those of its own
libraries under _About_, in the menu of the list of players.

[plugin/third_party/aimp-sdk](plugin/third_party/aimp-sdk) is the official AIMP SDK, © Artem Izmaylov
([aimp.ru](https://www.aimp.ru/)), vendored unchanged. It ships without an explicit license text and is not covered by
this project's MIT license.
