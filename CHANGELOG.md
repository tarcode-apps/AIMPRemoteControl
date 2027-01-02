# Changelog

The plugin, with its web interface, and the Android app have versions of their own.

## Android app 3.0.0 — 2026-12-27

The first release: the web interface of the player as an app, with a list of players, the playing track in a
notification and the player's volume on the phone's buttons.

## Plugin 3.0.0 — 2026-12-27

The player now decides which devices control it, and there is a new Android app.

### Before updating

- A player with authentication turned on goes over to access with approval: the password no longer opens the web
  interface, it is asked of the old app only. Each browser asks for access once, and you allow it in the plugin's
  options.
- A player without a password stays open to its network, as before. The mode is in the options, on the first tab.
- Windows 10 or later is required.

### Access to the player

- Two modes: with approval, the one of a new installation, and open.
- Devices are allowed at the player's computer or from a connected device that may manage the connections. A request is
  told by a notification of the player.
- Permissions of its own for each device; the access of a device can be revoked.
- Requests made by other sites open in the browser are refused.
- The old AIMP Remote Control app has a tab of its own in the options and works as before. In a new installation it is
  off until you allow it there.

### In a browser

- Personal settings of a playlist: grouping, the templates of the lines and what the rows show, with a preview; with
  AIMP 6.0 build 3105 or later a tempo and a shuffle of its own as well.
- The player's own templates to group and to sort by, and with AIMP 6.0 build 3105 or later its macros.
- A layout of the player for a phone held sideways.
- "Go to the playing track" in the menus of the favorites and the queue.
- "Remove from queue" in the menus of the tracks, the groups and the selection.
- "Reload tags for all entries" in the menu of a playlist.
- "Search tracks" in the search of playlists.
- A button of the extended search in the search of a list.
- "Rating" in the menus of the tracks, the groups and the selection.
- More of the player's keys in the lists: `Q` and `Alt+Q` for the queue, `Shift+Del` to delete a file, `Shift+E` to
  remove the tracks whose files are gone, `Ins` and `Ctrl+Ins` to upload files and a folder, `Ctrl+F` for the extended
  search, `Space` to pause and resume, `S` and `R` for the shuffle and the repeat. Where there is a keyboard, the menus
  and the buttons tell the keys.
- The interface no longer shows the names of icons in their place over a slow connection.

### Plugin

- A check for updates, once a day; it can be turned off.
- The player is announced in the local network (mDNS) for the new app.
- Pitch and tempo go as far as the running version of AIMP lets them.
- On Linux the plugin no longer depends on the version of the system's C++ library.
- Fixed: on Windows a file uploaded from the old app could be left without the name of its track.

## Plugin 2.0.1 — 2026-11-23

- Fixed: the web interface did not open when the path to the plugin had letters other than Latin.

## Plugin 2.0.0 — 2026-11-21

AIMP can now be controlled from a browser on any device of the local network. The AIMP Remote Control app keeps working
unchanged.

### In a browser

- Every playlist with its groups, covers and ratings; creating, renaming and deleting playlists; sorting, moving and
  removing tracks.
- Search in a playlist or across all playlists.
- Playback, seeking, volume, shuffle and repeat, synced lyrics, track information, radio capture.
- The queue, the sleep timer, sound effects and the 20-band equalizer with its presets.
- Favorites.
- Adding files of the computer and streams; uploading files and whole folders by dragging them onto a playlist;
  downloading tracks.
- Layouts for a mobile and a wide screen, light and dark themes, English and Russian.

### Plugin

- A permission to download tracks, on by default.
- Uploads of up to 16 GB (4 GB in the 32-bit build); an upload that fails leaves nothing behind.
- Authentication refuses a request sent twice and slows down password guessing.
- The options page marks the addresses whose port another program has taken.
- Error messages in the language of the player's interface.

### The AIMP Remote Control app

- Downloads resume after a broken connection, unless authentication is on.
- The file browser sorts names as the system does: `Track 9` before `Track 10`.

## Plugin 1.3.1 — 2026-09-01

- The Stop command.
- Browsing the computer's files needs the upload permission too: the app reaches its file browser through the upload
  menu.

## Plugin 1.3.0 — 2026-08-27

The first release: an open-source server for the AIMP Remote Control Android app, for AIMP 5 and 6 on Windows and Linux.
