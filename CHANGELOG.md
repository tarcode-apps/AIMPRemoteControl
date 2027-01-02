# Changelog

The plugin, with its web interface, and the Android app are versioned separately.

## Android app 3.0.0 — 2027-01-02

First release: the player's web interface as an app, with a list of players, a notification with the playing track and
the player's volume on the phone's buttons.

## Plugin 3.0.0 — 2027-01-02

Access with approval and a new Android app.

### Before updating

- With authentication on, the player switches to access with approval. The password is now for the old app only; each
  browser requests access once, and you allow it in the plugin's options.
- Without a password the player stays open to its network. The mode is on the first tab of the options.
- Windows 10 or later is required.

### Access

- Two modes: with approval (the default of a new installation) and open.
- A device is allowed at the player's computer or from a connected device that may manage connections. The player shows
  a notification for each request.
- Per-device permissions; access can be revoked.
- Requests from other sites open in the browser are refused.
- The old AIMP Remote Control app has its own tab in the options. In a new installation it is off.

### In a browser

- Personal settings of a playlist with a preview: grouping, line templates, row contents. AIMP 6.0 build 3105 or later:
  own tempo and shuffle.
- The player's grouping and sorting templates. AIMP 6.0 build 3105 or later: its macros.
- Landscape layout of the player on a phone.
- "Rating" and "Remove from queue" in the menus of tracks, groups and the selection.
- "Reload tags for all entries" in the playlist menu.
- "Upload a folder from this device" in the Add menu.
- "Go to the playing track" in the menus of the favorites and the queue.
- Extended search button in the search of a list; "Search tracks" in the search of playlists.
- More of the player's keys in the lists: `Q` and `Alt+Q` queue and unqueue, `Shift+Del` deletes the file, `Shift+E`
  removes tracks whose files are missing, `Ins` and `Ctrl+Ins` upload files and a folder, `Ctrl+F` opens the extended
  search, `Space` pauses and resumes, `S` and `R` switch shuffle and repeat, `Shift+F10` and the Menu key open the menu
  of a row. Menus and buttons show the keys.
- List scrollbar: the thumb shows the visible part; a click anywhere on the bar scrolls there.
- A track whose file is missing: the actions that need the file are disabled.
- Track lengths are rounded as in AIMP.
- Fixed: track progress and the sleep timer countdown drifted from the player.
- Fixed: stars given to a track whose file is missing stayed on screen, though the player keeps none for it.
- Fixed: icon names showed instead of icons on a slow connection.

### Plugin

- Daily check for updates; can be turned off.
- The player is announced in the local network (mDNS) for the new app.
- Pitch and tempo ranges follow the running version of AIMP.
- Linux: no dependency on the version of the system's C++ library.
- Fixed: on Windows a file uploaded from the old app could lose its track name.

## Plugin 2.0.1 — 2026-11-23

- Fixed: the web interface did not open when the path to the plugin had non-Latin letters.

## Plugin 2.0.0 — 2026-11-21

Web interface: AIMP is controlled from a browser on any device of the local network. The AIMP Remote Control app works
as before.

### In a browser

- Playlists with groups, covers and ratings; creating, renaming and deleting playlists; sorting, moving and removing
  tracks.
- Search in a playlist or across all playlists.
- Playback, seeking, volume, shuffle and repeat, synced lyrics, track information, radio capture.
- Queue, sleep timer, sound effects, 20-band equalizer with presets.
- Favorites.
- Adding files of the computer and streams; uploading files and folders by dragging them onto a playlist; downloading
  tracks.
- Mobile and wide-screen layouts, light and dark themes, English and Russian.

### Plugin

- Permission to download tracks, on by default.
- Uploads up to 16 GB (4 GB in the 32-bit build); a failed upload leaves nothing behind.
- Authentication refuses a repeated request and slows down password guessing.
- The options page marks addresses whose port another program has taken.
- Error messages in the language of the player's interface.

### The AIMP Remote Control app

- Downloads resume after a broken connection, unless authentication is on.
- The file browser sorts names as the system does: `Track 9` before `Track 10`.

## Plugin 1.3.1 — 2026-09-01

- The Stop command.
- Browsing the computer's files needs the upload permission too: the app opens its file browser from the upload menu.

## Plugin 1.3.0 — 2026-08-27

First release: an open-source server for the AIMP Remote Control Android app, for AIMP 5 and 6 on Windows and Linux.
