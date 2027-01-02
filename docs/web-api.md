# AIMP Remote Control web API

The API behind the web client in `wwwroot/`. Unlike the [frozen protocol](remote-control-protocol.md) of the old Android
app it is not a compatibility contract: it is versioned by path (`/api/v1`) and changes together with the client that
ships in the same package.

- [Conventions](#conventions): requests, revisions, permissions, errors
- [Playlists](#playlists): the list, settings, groups, sorting
- [Items of a playlist](#items-of-a-playlist): pages, adding and uploading, track information, lyrics, files
- [Selections of items](#selections-of-items): one action on many items, in several playlists
- [Search](#search): one text over all playlists
- [Queue](#queue): the playback queue
- [Player](#player): state and playback commands
- [Effects](#effects): sound, equalizer and its presets
- [Covers](#covers): album art
- [Files](#files): the player's computer, for picking what to add
- [Timer](#timer): the sleep timer
- [Settings](#settings): what the request may do
- [Access](#access): how a device gets in and stays in
- [Connections](#connections): managing the devices
- [Events](#events): the stream of changes

## Conventions

### Requests and responses

- **Transport.** JSON in UTF-8 over HTTP under `/api/v1`, on the same port as everything else (3333). Field names are
  camelCase.
- **Descriptions.** Each route names its `Query` or `Body`, its `Response` and its `Errors`. A route with no `Response`
  answers `200` with an empty object.
- **Units.** Durations and positions are in seconds, sizes in bytes. A moment is in milliseconds since the Unix epoch
  unless its field says otherwise.
- **Body size.** A body above 16 MB, and a chunked one, whose size is unknown, is refused with `413`. Only the
  [uploads](#post-apiv1playlistsidupload) take more.
- **Plugin version.** Every answer of the server, a `401` and a static file too, has the header
  `AIMP-Remote-Control-Version` with the plugin's version (`3.0.0.0`), so a client learns it before it is let in.
  Plugins before 3.0 send none.
- **Other sites.** A request of a page of another site is refused with `403`. So is, in the open access mode, a request
  to a name that is not the computer's: see
  [Requests from other sites](remote-control-protocol.md#requests-from-other-sites).
- **Authorization.** In the open access mode anyone in the network is answered. In the approval mode a request needs
  `Authorization: Bearer <token>`, or it is answered `401` with `WWW-Authenticate: Bearer`: see [Access](#access).

### Playlists, items and revisions

- A playlist `id` is the player's own string, stable across its restarts.
- An item has no stable id. It is addressed by its `index` in the playlist, which is valid only for the `revision` it
  was read at.
- `revision` is a counter that grows with every change of a playlist. The queue and the effects have counters of their
  own.
- A body that names indexes or positions may carry the `revision` they were read at. When it is no longer the current
  one, the request is refused with `409` and nothing is changed. Without `revision` there is no such check.
- `fileUri` is the one stable name of a track: a path, a URL, or a part of a container file such as one track of a CUE
  sheet. It is compared byte for byte.
- Changes reach every client through the [events](#events), whoever made them.

### Permissions

What a request may do is decided by the permissions of its [session](#access), or, without a session, by the default
ones on the plugin's options page. [`GET /api/v1/settings`](#get-apiv1settings) tells them.

| Permission          | Allows                                         | Without it                     |
| ------------------- | ---------------------------------------------- | ------------------------------ |
| `downloadTracks`    | downloading the files of tracks                | `403 downloadDisabled`         |
| `uploadTracks`      | uploading files into a playlist                | `403 uploadDisabled`           |
| `browseFiles`       | browsing the computer and adding files by path | `403 browseFilesDisabled`      |
| `physicalDeletion`  | deleting files from disk                       | `403 physicalDeletionDisabled` |
| `scheduler`         | the sleep timer                                | `403 schedulerDisabled`        |
| `manageConnections` | managing the [connections](#connections)       | `403 connectionsDisabled`      |

The default permissions never include `manageConnections`.

### Errors

An error is an HTTP status with this body:

```json
{ "error": { "code": "playlistNotFound", "message": "…" } }
```

- `code`: stable, for the client to act on.
- `message`: for people, in the language of the player's interface.
- Some errors carry more fields; the routes that answer them say which.

| Status | `code`                     | Meaning                                                                        |
| ------ | -------------------------- | ------------------------------------------------------------------------------ |
| `400`  | `invalidJson`              | the body is not valid JSON                                                     |
| `400`  | `invalidBody`              | the body is not the expected object, or a value in it is out of range          |
| `400`  | `invalidQuery`             | a query parameter is missing, malformed or out of range                        |
| `400`  | `itemInContainer`          | an item to delete from disk is a part of a container file                      |
| `403`  | `playlistReadOnly`         | the player has the playlist as read-only                                       |
| `403`  | `filesNotDeletable`        | some of the files cannot be deleted from disk right now                        |
| `403`  | `downloadDisabled`         | no permission to download tracks                                               |
| `403`  | `uploadDisabled`           | no permission to upload tracks                                                 |
| `403`  | `browseFilesDisabled`      | no permission to browse files                                                  |
| `403`  | `physicalDeletionDisabled` | no permission to delete files from disk                                        |
| `403`  | `schedulerDisabled`        | no permission to use the timer                                                 |
| `403`  | `connectionsDisabled`      | no permission to manage connections                                            |
| `403`  | `permissionNotHeld`        | the session gives a permission it does not have itself                         |
| `404`  | `playlistNotFound`         | no loaded playlist has this `id`                                               |
| `404`  | `groupNotFound`            | the playlist has no group with this index                                      |
| `404`  | `itemNotFound`             | the playlist or the queue has no such item                                     |
| `404`  | `fileNotFound`             | the item has no file on disk: it is a stream, or the file is gone              |
| `404`  | `coverNotFound`            | the item has no cover, or the `key` or the hash is out of date                 |
| `404`  | `pathInaccessible`         | the folder does not exist or cannot be read                                    |
| `404`  | `presetNotFound`           | the equalizer has no preset of this name                                       |
| `404`  | `accessRequestNotFound`    | no such request for access: never made, withdrawn, too old or already answered |
| `404`  | `sessionNotFound`          | no such session, or the request came without one                               |
| `409`  | `playlistChanged`          | the `revision` in the request is not the playlist's current one                |
| `409`  | `queueChanged`             | the `revision` in the request is not the queue's current one                   |
| `409`  | `presetExists`             | another equalizer preset already has the new name                              |
| `500`  | `playlistUpdateFailed`     | the player refused the change of a playlist or of the queue                    |
| `500`  | `playerCommandFailed`      | the player refused a playback command or a setting of the sound                |
| `500`  | `uploadFailed`             | a file could not be written, or the upload folder is not usable                |
| `507`  | `uploadNoSpace`            | the drive of the upload folder has no room for the files                       |

`400 invalidJson` may come from any route that takes a JSON body, so the routes do not list it.

## Playlists

### `GET /api/v1/playlists`

All loaded playlists, in the player's order.

**Response**

```json
[
  {
    "id": "{A1B2C3D4-...}",
    "name": "Music",
    "readOnly": false,
    "itemCount": 2,
    "duration": 428.3,
    "size": 20512384,
    "revision": 7,
    "view": {
      "own": false,
      "showNumbers": true,
      "absoluteNumbers": false,
      "showDuration": true,
      "showSecondLine": true,
      "showThumbnails": true,
      "showMarks": true,
      "showSwitches": true,
      "showExpandButtons": true
    },
    "grouping": { "own": true, "enabled": true, "template": "%Album", "autoMerge": false, "autoCollapse": false },
    "formatting": {
      "own": false,
      "line1": "%IF(%Artist,%Artist - %Title,%Title)",
      "line2": "%FileFormat :: %SampleRate, %BitRate, %FileSize"
    },
    "playback": { "shuffle": null, "tempo": null }
  }
]
```

- `readOnly`: the playlist cannot be sorted, reordered, added to or removed from.
- `itemCount`, `duration`, `size`: the totals of its items.
- `revision`: compare it with the one in the [`playlists` event](#events) to learn which playlists to reload. It starts
  at 1 when the playlist is loaded and is not kept across restarts of the player. It grows on every change of:
  - the name, the read-only flag, the content, the tags, the statistics and the switches of the tracks. A change of
    content, tags or marks counts within a second; the bookkeeping the player does when it starts a track is not
    counted.
  - the settings below. Saving any of the player's options moves the revision of every playlist, since the player does
    not say which of them changed. With a player older than v6.00 build 3090 a change of the settings counts within two
    seconds.
- `view`, `grouping`, `formatting`, `playback`: the [settings](#settings-of-a-playlist).

#### Settings of a playlist

`view`, `grouping` and `formatting` are the groups of the player's own window of a playlist's personal settings. In
each, `own` tells whether the group is the playlist's own or the player's [general](#get-apiv1playlistsoptions) one; the
values are those in effect either way.

`view` is what a row shows; the client lays out the rows by it:

- `showNumbers`: the numbers of the tracks.
- `absoluteNumbers`: the numbers run through the whole playlist; when off, they restart in every group.
- `showDuration`, `showSecondLine`: the duration and the second line of a row.
- `showThumbnails`: the covers, shown only with `showSecondLine`. The value is kept while the second line is off. A
  player older than v6.00 build 3090 has no such setting, and there it equals `showSecondLine`.
- `showMarks`: the marks of the tracks.
- `showSwitches`: the check boxes in front of the tracks. With them hidden the player plays every track, whatever its
  `enabled` says, so a client shows nothing of the switches then.
- `showExpandButtons`: the buttons that fold the groups. Without them a group still folds by its heading.

`grouping` is how the playlist is split into groups:

- `enabled`: the playlist is split.
- `template`: the template that names the groups.
- `autoMerge`: groups of the same name are merged.
- `autoCollapse`: the player folds the groups not in use by itself. A player older than v6.00 build 3105 has no such
  setting, and the value is `false` there.

`formatting` is the templates of the two lines of a row: `line1` makes the `displayText` of an [item](#the-item),
`line2` its `secondLine`.

`playback` is what the playlist plays by of its own. A player older than v6.00 build 3105 tells neither value, and both
are `null` there.

- `shuffle`: the playlist's own shuffle, while the player's option "Each playlist has its own playback mode" is on. The
  `shuffle` of the [player](#get-apiv1player) is then the one of the playlist being played. `null` while the option is
  off: the player has one shuffle for all playlists.
- `tempo`: the playlist's own tempo, `1` being the recorded one. While such a playlist plays, the `tempo` of the
  [effects](#get-apiv1effects) is the playlist's, and changing it there changes it here. `null` while the playlist has
  none: the player then plays it at the recorded tempo until the tempo of the effects is changed.

### `GET /api/v1/playlists/options`

The player's own options for playlists: its general settings, the templates it offers and the macros a template may use.

**Response**

```json
{
  "general": {
    "view": {
      "own": false,
      "showNumbers": true,
      "absoluteNumbers": true,
      "showDuration": true,
      "showSecondLine": true,
      "showThumbnails": false,
      "showMarks": true,
      "showSwitches": true,
      "showExpandButtons": true
    },
    "grouping": { "own": false, "enabled": true, "template": "%FileDir", "autoMerge": false, "autoCollapse": false },
    "formatting": {
      "own": false,
      "line1": "%IF(%Artist,%Artist - %Title,%Title)",
      "line2": "%FileFormat :: %SampleRate, %BitRate, %FileSize"
    }
  },
  "groupingTemplates": ["%Album", "%Artist", "%Genre", "%FileDir", "%Year", "%Genre - %Artist", "%Artist - %Album"],
  "sortTemplates": ["%Artist - %Title", "%TrackNumber", "%!%Mark", "%FileCreatedDate", "%!%FileModifiedDateAndTime"],
  "macros": [
    {
      "category": 10,
      "title": "Meta",
      "macros": [
        { "text": "%Album", "description": " - album" },
        { "text": "%Artist", "description": " - artist" }
      ]
    }
  ]
}
```

- `general`: the general [settings](#settings-of-a-playlist), which a playlist takes in every group that is not its own.
  With a player older than v6.00 build 3105 they are those of the last time its options were applied.
- `groupingTemplates`, `sortTemplates`: the templates the player offers to group and to
  [sort](#post-apiv1playlistsidsort) a playlist by, in the order of its options. `%!` before a sort template reverses
  the order. Both are empty with a player older than v5.10.
- `macros`: the macros a template may use, by category, in the order of the player's own menu and in its language. Empty
  with a player older than v6.00 build 3105.
  - `category`: the player's number of the category: `0` general, `1` case, `2` conditions, `3` strings, `10` metadata,
    `11` file, `20` statistics.
  - `title`: the name of the category; empty where the player's language has none.
  - `text`: the macro with its arguments, as a template takes it.
  - `description`: what the player's menu writes after the macro, the joining dash included; empty where it says
    nothing.

No event tells of a change of the templates alone: saving any of the player's options raises the
[`playlists` event](#events). A client asks for the options again when it is about to show them.

### `POST /api/v1/playlists`

Creates an empty playlist, without activating it.

**Body** (may be left out)

```json
{ "name": "Trip" }
```

- `name`: when left out or empty, the player names the playlist itself: it starts with the player's default name and is
  renamed by the player's own rules once files are added.

**Response**

```json
{ "id": "{A1B2C3D4-...}" }
```

**Errors:** `400 invalidBody`, `500 playlistUpdateFailed`.

### `PATCH /api/v1/playlists/{id}`

Renames the playlist, changes its [settings](#settings-of-a-playlist), or both. What the body leaves out stays as it is.

**Body**

```json
{
  "name": "Trip",
  "view": {
    "own": true,
    "showNumbers": true,
    "absoluteNumbers": false,
    "showDuration": true,
    "showSecondLine": true,
    "showThumbnails": true,
    "showMarks": false,
    "showSwitches": false,
    "showExpandButtons": true
  },
  "grouping": { "own": true, "enabled": true, "template": "%Album", "autoMerge": false, "autoCollapse": false },
  "formatting": { "own": false },
  "playback": { "shuffle": true, "tempo": 1.25 }
}
```

- `name`: an empty one hands the naming back to the player, as for a new playlist.
- `view`, `grouping`, `formatting`:
  - With `own` set, the group becomes the playlist's own and must come whole: the player brings back the values the
    playlist once had, so a value left out would be an old one.
  - With `own` unset, the group follows the general settings again, and nothing else of it is read.
  - A player that has no such setting refuses a `showThumbnails` other than `showSecondLine`, and `autoCollapse` set.
- `playback`: either value, or both.
  - `shuffle`: the playlist's own shuffle. Refused while the player has one shuffle for all playlists.
  - `tempo`: a tempo of its own, within the `tempo` of [the ranges](#get-apiv1effectsranges), kept in whole percent;
    `null` takes it away. Where the playlist is the one that plays, the tempo of the sound changes at once.
  - Both are refused by a player older than v6.00 build 3105.

A request refused for what it asks, a wrong body or a setting the player has not, changes nothing. The settings are
applied in one change of the `revision`. A read-only playlist takes its settings like any other.

**Errors:** `400 invalidBody` (also for a body that changes nothing), `404 playlistNotFound`, `500 playlistUpdateFailed`
(also for a refused setting).

### `DELETE /api/v1/playlists/{id}`

Closes the playlist and removes it from the player.

**Errors:** `404 playlistNotFound`, `500 playlistUpdateFailed`.

### `POST /api/v1/playlists/{id}/preview`

What the first items of the playlist would show by other templates. Nothing changes in the player.

**Body**

```json
{ "grouping": { "template": "%Artist" }, "formatting": { "line1": "%Title", "line2": "%Album (%Year)" }, "limit": 2 }
```

- `grouping.template`, `formatting.line1`, `formatting.line2`: the templates to try. One left out is the playlist's
  current one.
- `limit`: how many items from the start of the playlist to show, 10 by default and at most.

**Response**

```json
{
  "items": [
    { "group": "Artist A", "displayText": "Track One", "secondLine": "Album X (2001)", "duration": 214.5 },
    { "group": "Artist A", "displayText": "Track Two", "secondLine": "Album X (2001)", "duration": 187.2 }
  ]
}
```

- `group`: the name of the item's group, whether or not the playlist is grouped. For `%FileDir` it is the name of the
  folder alone, as the player shows it.
- `displayText`, `secondLine`: the two lines of the row.

The player has no error for a template it cannot read: a broken one comes back as written. Where the playlist has fewer
items than `limit`, made-up tracks ("Artist - Title 1" and the like) stand in for the rest, so that an empty playlist
shows the templates too.

**Errors:** `400 invalidBody`, `404 playlistNotFound`.

### `POST /api/v1/playlists/{id}/sort`

Sorts the playlist in the player.

**Body**

```json
{ "by": "template", "template": "%Year %Album", "descending": true, "revision": 7 }
```

- `by`: the order.
  - `title`, `artist`, `fileName`, `duration`: by a field.
  - `template`: by the text the `template` of the body makes of each item.
  - `inverse`: the current order reversed.
  - `random`: the items shuffled; `randomGroups`: the groups; `randomGroupItems`: the items inside each group;
    `randomAll`: both. Without `features.groupShuffle` of the [`hello` event](#hello) the player knows `random` alone,
    and the other three fail with `500 playlistUpdateFailed`.
- `descending`: inverts the result, `false` by default. Of use for the orders by a field and by a template.
- `revision`: optional, as [everywhere](#playlists-items-and-revisions).

**Errors:** `400 invalidBody`, `403 playlistReadOnly`, `404 playlistNotFound`, `409 playlistChanged`,
`500 playlistUpdateFailed`.

### `GET /api/v1/playlists/{id}/groups`

The groups of the playlist as the player shows them, in order. Empty when the playlist is not grouped.

**Query**

| Parameter | Default | Meaning                                                                       |
| --------- | ------- | ----------------------------------------------------------------------------- |
| `search`  |         | the same as for the [items](#get-apiv1playlistsiditems): only matches counted |

**Response**

```json
{
  "revision": 7,
  "groups": [
    {
      "index": 0,
      "name": "Album X",
      "count": 12,
      "enabledCount": 12,
      "duration": 2870.4,
      "size": 114819072,
      "expanded": true,
      "firstPosition": 0
    },
    {
      "index": 1,
      "name": "Album Y",
      "count": 9,
      "enabledCount": 7,
      "duration": 2011.0,
      "size": 80445440,
      "expanded": false,
      "firstPosition": 12
    }
  ]
}
```

- `name`: what the player shows; for the template `%FileDir` the name of the folder alone, not the path.
- `firstPosition`, `count`: a group is an unbroken run of items: the first one's index and how many there are.
- `enabledCount`: how many of the items have their switch on.
- `duration`, `size`: the totals of the items.
- `expanded`: the player's own state of the group, folded or not.

With `search`, the groups describe the matches alone: the counts and totals are those of the matching items,
`firstPosition` runs through the matches as `offset` does, and groups without matches are left out. `index` stays the
group's real one, so that it can still be folded.

**Errors:** `404 playlistNotFound`.

### `PATCH /api/v1/playlists/{id}/groups/{index}`

Folds or unfolds one group in the player.

**Body**

```json
{ "expanded": false, "revision": 7 }
```

- `revision`: optional, as [everywhere](#playlists-items-and-revisions).

**Errors:** `400 invalidBody`, `404 playlistNotFound`, `404 groupNotFound`, `409 playlistChanged`.

### `PATCH /api/v1/playlists/{id}/groups`

Folds or unfolds every group of the playlist at once. The body is the one for a single group.

**Errors:** `400 invalidBody`, `404 playlistNotFound`, `409 playlistChanged`.

## Items of a playlist

### The item

Every route that lists tracks of playlists gives them as this object. Some add fields of their own, such as the
`playlistId`.

```json
{
  "index": 0,
  "displayText": "Artist A - Track One",
  "secondLine": "MP3 :: 44 kHz :: 320 kbps :: Stereo :: 10,16 MB",
  "duration": 266.4,
  "size": 10655744,
  "mark": 4,
  "rating": 0.8,
  "displayingMark": 4,
  "enabled": true,
  "dead": false,
  "isUrl": false,
  "inContainer": false,
  "cover": "7068c7442182d15a",
  "fileUri": "C:\\Music\\Artist A\\Track One.mp3"
}
```

- `index`: the item's place in its playlist.
- `displayText`, `secondLine`: the two lines the player shows for the item, made by the templates of its playlist. In a
  page of a playlist that hides the second line, `secondLine` is empty; the other routes always fill it.
- `mark`: the stars the user gave, `0..5`, `0` for none.
- `rating`: the player's own rating of the track from its statistics, `0..1`.
- `displayingMark`: what the player shows, in stars and halves: the mark, or, when there is none, the rating as stars,
  which the player draws hollow.
- `enabled`: the switch in front of the track; the player skips a track with it off. It counts only while the playlist
  shows the switches (`showSwitches` of its [settings](#settings-of-a-playlist)).
- `dead`: the player did not find the file the last time it tried to play the track, and skipped it, or to
  [read its tags](#post-apiv1playlistsiditemsreloadinfo). Clears once the track plays or its tags are read. Always
  `false` with a player older than v6.00 build 3095.
- `isUrl`: the item is a stream.
- `inContainer`: the item is a part of a container file, such as one track of a CUE sheet, and cannot be deleted from
  disk on its own.
- `cover`: the `key` of the item's [cover](#get-apiv1playlistsiditemsindexcover). It changes when the file is replaced
  or its size changes, as when its tags are written; that of a stream, with its artist or album.
- `fileUri`: the stable [name of the track](#playlists-items-and-revisions).

### `GET /api/v1/playlists/{id}/items`

A page of the playlist's items, in the player's order. Sorting and grouping happen in the player, not in the API.

**Query**

| Parameter | Default | Meaning                                                            |
| --------- | ------- | ------------------------------------------------------------------ |
| `offset`  | `0`     | the position of the first item to return                           |
| `limit`   | `200`   | the size of the page, `1..500`                                     |
| `search`  |         | only items with this text in title, artist, album, genre or folder |

The search ignores case and the whitespace around the text; a blank text means no search.

**Response**

```json
{ "total": 15930, "revision": 7, "offset": 0, "items": [] }
```

- `total`: how many items there are in all pages.
- `items`: the [items](#the-item) of this page.
- `duration`, `size`: with `search` only, the totals of every match.

With `search`, `total` and `offset` count the matches, while the `index` of an item stays its place in the playlist.

**Errors:** `400 invalidQuery`, `404 playlistNotFound`.

### `POST /api/v1/playlists/{id}/items`

Appends files, folders and playlist files of the player's computer, and URLs of streams. `files` needs the permission
`browseFiles`; `urls` needs none.

**Body**

```json
{
  "files": ["C:\\Music\\Artist A", "C:\\Music\\Album.cue"],
  "urls": ["https://stream.example/radio"]
}
```

- `files`: the player expands the folders, keeping the formats it plays, and imports the tracks of a playlist file, CUE
  sheets included.
- `urls`: each must have a scheme.

Either list may be left out, but not both. The new items come with the [`playlists` event](#events).

**Errors:** `400 invalidBody`, `403 browseFilesDisabled`, `403 playlistReadOnly`, `404 playlistNotFound`,
`500 playlistUpdateFailed`.

### `POST /api/v1/playlists/{id}/upload`

Saves files into the upload folder set on the player and adds them to the playlist. Needs the permission `uploadTracks`.

**Query**

| Parameter   | Default | Meaning                                                      |
| ----------- | ------- | ------------------------------------------------------------ |
| `placement` | `end`   | where the new items go: `end`, `start`, `at` or `scatter`    |
| `index`     |         | for `at`: the item to put them before; past the end, appends |

`scatter` puts each new item at a random place.

**Body:** `multipart/form-data` with one or more file parts, of up to `uploadLimit` bytes in at most `uploadFileLimit`
parts, both told by the [settings](#get-apiv1settings).

The `filename` of a part is a path relative to what the user picked, with `/` between its parts: `song.mp3` for a file
of its own, `Album/CD1/01.flac` for one in a folder.

- The folders are recreated in the upload folder. A top folder or a file whose name is taken gets a suffix: ` (2)`,
  ` (3)`… Nothing that was there is written over.
- A path with an empty, `.` or `..` part is refused.
- Control characters become `_`, and so do, on Windows, the characters its file system does not take, a `\` among them.
  A name that is not UTF-8 becomes `_`.

What is added:

- Every file is saved, whatever its type. The player then expands the folders and takes what it plays; covers and other
  files stay on disk only.
- The top folders and the files of their own are added in the order they came.
- The items may appear after the answer, with the [`playlists` event](#events). With `scatter` they are there before it.

The upload is all or nothing: a body that breaks off, a file that cannot be written or a playlist that refuses the files
leaves nothing behind. The playlist and the permission are checked before anything is written; a request refused before
the end of its body is answered at once, and the connection is closed.

This route takes no `revision`: the playlist changes by itself while the player reads the tags of new items, and a
refusal would cost the whole upload.

**Errors:** `400 invalidQuery`, `400 invalidBody` (no files, a path refused, too many parts, or a body that broke off),
`403 uploadDisabled`, `403 playlistReadOnly`, `404 playlistNotFound`, `500 uploadFailed`, `500 playlistUpdateFailed`,
`507 uploadNoSpace`.

### `POST /api/v1/playlists/upload`

The same [upload](#post-apiv1playlistsidupload) into a new playlist, which the player names by its content. Takes no
query. Needs the permission `uploadTracks`. A failed upload leaves no empty playlist.

**Response**

```json
{ "id": "{A1B2C3D4-...}" }
```

**Errors:** `400 invalidBody`, `403 uploadDisabled`, `500 uploadFailed`, `500 playlistUpdateFailed`,
`507 uploadNoSpace`.

### `POST /api/v1/playlists/{id}/items/move`

Moves items to another place in the playlist.

**Body**

```json
{ "indexes": [12, 13], "target": 40, "revision": 7 }
```

- `indexes`: the items to move, in any order; they keep their playlist order.
- `target`: the index the first of them has once they are moved, from `0` to the number of items less the number of
  moved ones.
- `revision`: optional, as [everywhere](#playlists-items-and-revisions).

Items may cross the borders of groups; the player splits or merges the groups by its settings.

**Errors:** `400 invalidBody`, `403 playlistReadOnly`, `404 playlistNotFound`, `404 itemNotFound`,
`409 playlistChanged`, `500 playlistUpdateFailed`.

### `POST /api/v1/playlists/{id}/items/removeNonExistent`

Takes the tracks whose files are gone out of the playlist. Streams stay; a part of a container file goes when the audio
it is cut from is gone. Nothing is deleted from disk. Takes no body.

**Response**

```json
{ "removed": 3 }
```

**Errors:** `403 playlistReadOnly`, `404 playlistNotFound`, `500 playlistUpdateFailed`.

### `POST /api/v1/playlists/{id}/items/reloadInfo`

Reads the tags of the playlist's items from their files again, as the player's own command does. The player does not
look at a file by itself once it has read it, so tags written by another program show after this. Takes no body.

The files are read after the answer. What was read changes the playlist, which the [`playlists` event](#events) tells.
An item whose file is gone keeps what it had and becomes `dead`; one whose file is back is `dead` no longer.

**Errors:** `404 playlistNotFound`, `500 playlistUpdateFailed`.

### `GET /api/v1/playlists/{id}/items/info`

What the player's own window of track information shows for one item: its tags, the parameters of the stream and the
player's statistics.

**Query**

| Parameter | Default  | Meaning              |
| --------- | -------- | -------------------- |
| `uri`     | required | the item's `fileUri` |

**Response**

```json
{
  "playlistId": "{A1B2C3D4-...}",
  "revision": 7,
  "index": 12,
  "fileUri": "C:\\Music\\Artist A\\Track One.flac",
  "fileName": "Track One.flac",
  "isUrl": false,
  "inContainer": false,
  "cover": "7068c7442182d15a",
  "title": "Track One",
  "artist": "Artist A",
  "album": "Album",
  "albumArtist": "Artist A",
  "genre": "Rock",
  "year": "2008",
  "trackNumber": "07",
  "lyricist": "",
  "format": "FLAC",
  "sampleRate": 48000,
  "bitrate": 1704,
  "bitDepth": 24,
  "channels": 2,
  "duration": 139.005,
  "size": 29624320,
  "playCount": 0,
  "lastPlayed": null
}
```

- `index`, `revision`: where the item is right now, for its [cover](#get-apiv1playlistsiditemsindexcover).
- `isUrl`, `inContainer`, `cover`: as in the [item](#the-item).
- `title` … `lyricist`: the tags, read from the file itself; where the file gives none, and for a stream, the playlist's
  copy. All are strings, empty when missing. The [lyrics](#get-apiv1playlistsiditemslyrics) have a route of their own.
- `format`: the codec the tags name, else the extension of the audio file in upper case.
- `sampleRate` in Hz, `bitrate` in kbps, `bitDepth`, `channels`: `0` where the player does not know.
- `lastPlayed`: ISO 8601 in UTC; `null` for a track that has not played yet.

**Errors:** `400 invalidQuery`, `404 playlistNotFound`, `404 itemNotFound`.

### `GET /api/v1/playlists/{id}/items/lyrics`

The lyrics of one item, as the player's own lyrics window shows them.

**Query**

| Parameter | Default  | Meaning              |
| --------- | -------- | -------------------- |
| `uri`     | required | the item's `fileUri` |

**Response**

```json
{
  "type": "synced",
  "lines": [
    { "time": 13.5, "text": "I am in a rush" },
    { "time": 15.19, "text": "I should quickly pack my bag" }
  ]
}
```

- `type`: `synced` when every line has a `time`, `unsynced` for plain text, `none` when nothing was found.
- `lines`: the lines in order, empty for `none`. `time` is when the line is sung, in seconds from the start of the
  track; `unsynced` lines have none.

The lyrics are looked for as the player does it, and the first found are returned:

1. the lyrics tag of the file: synced when the tag has the times (an ID3 `SYLT` frame), plain otherwise;
2. the player's lyrics providers: the files beside the track (`.lrc`, `.srt`, `.txt` of the same name) and, when the
   player's settings allow it, the internet. The request waits for them to answer;
3. the comment tag of the file, whatever it holds.

**Errors:** `400 invalidQuery`, `404 playlistNotFound`, `404 itemNotFound`.

### `GET /api/v1/playlists/{id}/items/file`

The file of one item, for the browser to save. Needs the permission `downloadTracks`. Only files of the playlist's items
are sent, never another path.

**Query**

| Parameter | Default  | Meaning              |
| --------- | -------- | -------------------- |
| `uri`     | required | the item's `fileUri` |

**Response:** the file as it lies on disk.

- `Content-Type`: by the extension (`audio/mpeg`, `audio/flac`, …), `application/octet-stream` for the rest.
- `Content-Disposition`: `attachment` with the name of the file, both as ASCII and as the UTF-8 name of RFC 6266.
- `ETag`: a strong tag of this version of the file. There is no `Last-Modified`.

A part of a container file, such as one track of a CUE sheet, sends the whole audio file the parts are cut from.

A broken download can be resumed:

- A `Range` request is answered `206` with the part asked for.
- With `If-Range` and a tag that is no longer the file's, it is answered `200` with the whole file, wherever the range
  begins.
- A file written to while it is being sent comes as it is read, under the tag it had at the start. A client that minds
  asks for the range past the end once it has the whole file: `416` with the same tag says the file is still that one.
- The tag is made of the size and the times of the file, not of its content, so a change that keeps them all goes
  unseen.

**Errors:** `400 invalidQuery`, `403 downloadDisabled`, `404 playlistNotFound`, `404 itemNotFound`, `404 fileNotFound`.

### `POST /api/v1/playlists/locate`

Finds remembered tracks, such as favorites, in the playlists they were remembered from.

**Body**

```json
{ "items": [{ "fileUri": "C:\\Music\\Artist A\\Track One.mp3", "playlistId": "{A1B2C3D4-...}" }] }
```

**Response**

```json
{ "found": [{ "playlistId": "{A1B2C3D4-...}", "revision": 7, "index": 12, "displayText": "Artist A - Track One" }] }
```

- `found`: whole [items](#the-item), shortened here, each with its `playlistId` and the `revision` its `index` belongs
  to.

Each track is looked for in its own playlist only, and the first item that matches is returned. A track that is not
there, or whose playlist is not loaded, is absent from `found`; that is not an error.

**Errors:** `400 invalidBody`.

## Selections of items

The routes under `/api/v1/items` act on many items at once, which may lie in several playlists. All of them, and
[adding to the queue](#post-apiv1queueitems), take a selection in the body, beside the fields of their own.

### The selection

```json
{
  "playlists": [
    { "playlistId": "{A1B2C3D4-...}", "revision": 7, "indexes": [3, 4, 9] },
    { "playlistId": "{B2C3D4E5-...}", "revision": 3, "ranges": [[0, 41], [57, 57]] }
  ]
}
```

- `playlists`: one entry per playlist, each with either `indexes` or `ranges`, not both. Nothing here may be an empty
  list.
- `indexes`: the items by their index.
- `ranges`: inclusive `[from, to]` spans of positions, in any order.
- `revision`: that of the playlist, optional, as [everywhere](#playlists-items-and-revisions).

With `ranges` a client selects whole groups, or everything but a few rows, without loading the items: a
[group](#get-apiv1playlistsidgroups) covers `count` positions from its `firstPosition`.

A selection may be made in the results of a search:

```json
{
  "search": "beatles",
  "fields": ["artist"],
  "playlists": [
    { "playlistId": "{A1B2C3D4-...}", "revision": 7, "ranges": [[0, 2]] },
    { "playlistId": "{B2C3D4E5-...}", "revision": 3, "ranges": [[0, 41], [57, 57]] }
  ]
}
```

- `search`: the positions are then those in the list the search makes in each playlist, and the entries take `ranges`
  alone. An empty text lists the whole playlist.
- `fields`: with it the search is that of [`GET /api/v1/search`](#get-apiv1search), by the same names of fields; without
  it, that of a [playlist's items](#get-apiv1playlistsiditems). Not allowed without `search`.

The items are taken in the order of the entries, and within a playlist in its order.

The selection is checked as a whole before anything is done: when one playlist fails, nothing is changed anywhere, and
the error names the playlist in `playlistId`:

```json
{ "error": { "code": "playlistChanged", "message": "…", "playlistId": "{B2C3D4E5-...}" } }
```

**Errors of a selection:** `400 invalidBody`, `404 playlistNotFound`, `404 itemNotFound`, `409 playlistChanged`.

### `POST /api/v1/items/mark`

Marks the selected items with stars.

**Body:** a [selection](#the-selection) and `mark`.

```json
{ "playlists": [{ "playlistId": "{A1B2C3D4-...}", "indexes": [3] }], "mark": 4 }
```

- `mark`: `0..5`, `0` takes the mark away.

Every mark changes the playlist, so marks given to one item in quick succession go without a `revision`, or only the
first of them would count.

**Errors:** those of a selection, `500 playlistUpdateFailed`.

### `POST /api/v1/items/enabled`

Sets the switch in front of the selected items; `false` takes them out of playback.

**Body:** a [selection](#the-selection) and `enabled`.

```json
{ "playlists": [{ "playlistId": "{A1B2C3D4-...}", "revision": 7, "ranges": [[12, 40]] }], "enabled": false }
```

A switch changes the playlist as a mark does, and goes without a `revision` for the same reason.

**Errors:** those of a selection, `500 playlistUpdateFailed`.

### `POST /api/v1/items/details`

The selected items with the tags a client keeps for lists of its own, such as favorites.

**Body:** a [selection](#the-selection).

**Response**

```json
{
  "items": [
    {
      "playlistId": "{A1B2C3D4-...}",
      "revision": 7,
      "index": 12,
      "displayText": "Artist A - Track One",
      "secondLine": "MP3 :: 44 kHz :: 320 kbps :: Stereo :: 10,16 MB",
      "duration": 266.4,
      "size": 10655744,
      "mark": 4,
      "rating": 0.8,
      "displayingMark": 4,
      "enabled": true,
      "dead": false,
      "isUrl": false,
      "inContainer": false,
      "cover": "7068c7442182d15a",
      "fileUri": "C:\\Music\\Artist A\\Track One.mp3",
      "artist": "Artist A",
      "album": "Album",
      "genre": "Rock",
      "year": "2008",
      "folder": "Artist A"
    }
  ]
}
```

- `items`: [items](#the-item) with their `playlistId`, its `revision` and the fields below.
- `artist`, `album`, `genre`, `year`: the tags as written, empty when missing.
- `folder`: the name of the file's folder.

**Errors:** those of a selection.

### `POST /api/v1/items/summary`

What the selected items amount to, for a selection the client has not loaded.

**Body:** a [selection](#the-selection).

**Response**

```json
{ "count": 44, "duration": 11023.6, "size": 440401920 }
```

**Errors:** those of a selection.

### `POST /api/v1/items/remove`

Takes the selected items out of their playlists and, if asked, deletes their files.

**Body:** a [selection](#the-selection) and `physically`.

```json
{ "playlists": [{ "playlistId": "{A1B2C3D4-...}", "revision": 7, "indexes": [12, 13] }], "physically": false }
```

- `physically`: deletes the files from disk too, on Windows into the Recycle Bin; `false` by default. Needs the
  permission `physicalDeletion`.

Before any file is deleted, all of them are checked, and nothing is removed when:

- an item is a part of a container file, such as one track of a CUE sheet: `400 itemInContainer`;
- a file cannot be deleted right now, for want of rights or because another program holds it: `403 filesNotDeletable`,
  which lists such files in `files`:

```json
{ "error": { "code": "filesNotDeletable", "message": "…", "files": ["Z:\\Music\\Track.mp3"] } }
```

Should the player itself refuse the removal from one of the playlists, those before it stay changed, and the error names
the one that failed in `playlistId`.

**Errors:** those of a selection, `400 itemInContainer`, `403 playlistReadOnly`, `403 physicalDeletionDisabled`,
`403 filesNotDeletable`, `500 playlistUpdateFailed`.

## Search

### `GET /api/v1/search`

One text over every loaded playlist, or over the named ones. The matches come in playlist order, the playlists in the
player's order, and are paged as one list.

**Query**

| Parameter   | Default  | Meaning                                                             |
| ----------- | -------- | ------------------------------------------------------------------- |
| `search`    | required | the text to look for; case and the whitespace around it are ignored |
| `fields`    | all      | where to look, comma-separated                                      |
| `playlists` | all      | the ids of the playlists to look in, comma-separated                |
| `offset`    | `0`      | the position of the first match to return                           |
| `limit`     | `200`    | the size of the page, `1..500`                                      |

`fields` takes `title` (the tag, or the name of the file without one), `artist`, `album`, `genre` and `file` (the whole
path or URL).

**Response**

```json
{
  "total": 37,
  "duration": 9124.6,
  "size": 365248512,
  "items": [],
  "playlists": [
    { "id": "{A1B2C3D4-...}", "revision": 7, "count": 25, "duration": 6230.1, "size": 249233408 },
    { "id": "{B2C3D4E5-...}", "revision": 3, "count": 12, "duration": 2894.5, "size": 116015104 }
  ]
}
```

- `total`, `duration`, `size`: of every match, not of the page.
- `items`: the [items](#the-item) of this page, each with its `playlistId` and the `revision` its `index` belongs to.
- `playlists`: the playlists with matches, in order, with their counts and totals, so that a client can lay out the
  whole result before it has loaded the pages.

**Errors:** `400 invalidQuery` (also for no text or an unknown field), `404 playlistNotFound` (one of `playlists`).

## Queue

The playback queue holds the items the player plays next, before it goes on with the playlist. A track may be queued any
number of times, so an entry is named by its `position` in the queue.

### `GET /api/v1/queue`

The whole queue, in playing order.

**Response**

```json
{
  "revision": 12,
  "suspended": false,
  "items": [{ "position": 0, "playlistId": "{A1B2C3D4-...}", "index": 17, "displayText": "Artist - Title" }]
}
```

- `revision`: the counter of the queue, kept while the player runs. It grows when a position comes to hold another track
  or `suspended` changes.
- `suspended`: the queue is kept but not played from.
- `items`: whole [items](#the-item), shortened here, each with its `position` in the queue and its `playlistId`.

### `POST /api/v1/queue/items`

Adds the selected items to the queue, in the order of the selection.

**Body:** a [selection](#the-selection) and `atBeginning`.

```json
{ "playlists": [{ "playlistId": "{A1B2C3D4-...}", "revision": 7, "indexes": [3, 4, 9] }], "atBeginning": false }
```

- `atBeginning`: puts them before what is there instead of after it; `false` by default.

**Errors:** those of a selection, `500 playlistUpdateFailed`.

### `POST /api/v1/queue/remove`

Takes entries out of the queue: those at the given positions, or every entry of the selected items.

**Body:** either `positions` or a [selection](#the-selection), not both.

```json
{ "positions": [2, 5], "revision": 12 }
```

```json
{ "playlists": [{ "playlistId": "{A1B2C3D4-...}", "revision": 7, "ranges": [[12, 40]] }] }
```

- `positions`: the entries themselves; other entries of the same tracks stay.
- `playlists`: the items whose every entry goes; those of them that are not in the queue are passed by.
- `revision`: that of the queue, optional, as [everywhere](#playlists-items-and-revisions).

**Errors:** `400 invalidBody`, `404 itemNotFound`, `409 queueChanged`, `500 playlistUpdateFailed`; with a selection,
those of a selection as well.

### `POST /api/v1/queue/move`

Moves entries within the queue; they keep their order.

**Body**

```json
{ "positions": [5], "target": 0, "revision": 12 }
```

- `target`: the position the first of them has once they are moved.
- `revision`: that of the queue, optional.

**Errors:** `400 invalidBody`, `404 itemNotFound`, `409 queueChanged`, `500 playlistUpdateFailed`.

### `PATCH /api/v1/queue`

Suspends the queue or resumes it.

**Body**

```json
{ "suspended": true }
```

**Errors:** `400 invalidBody`, `500 playlistUpdateFailed`.

### `DELETE /api/v1/queue`

Empties the queue.

**Body** (may be left out)

```json
{ "revision": 12 }
```

**Errors:** `400 invalidBody`, `409 queueChanged`, `500 playlistUpdateFailed`.

## Player

### `GET /api/v1/player`

The state of the player at the time of the request.

**Response**

```json
{
  "state": "playing",
  "position": 83.2,
  "duration": 266.4,
  "rate": 1,
  "volume": 0.75,
  "mute": false,
  "repeat": "off",
  "shuffle": true,
  "radioCapture": false,
  "track": {
    "playlistId": "{A1B2C3D4-...}",
    "playlistRevision": 7,
    "index": 12,
    "trackNumber": "3",
    "title": "Track One",
    "artist": "Artist A",
    "album": "Album X",
    "isUrl": false,
    "inContainer": false,
    "mark": 4,
    "rating": 0.8,
    "displayingMark": 4,
    "coverHash": "b34839fba2927a883f861e5460f8698d",
    "fileUri": "C:\\Music\\Artist A\\Track One.mp3"
  }
}
```

- `state`: `playing`, `paused` or `stopped`.
- `position`: where the player is as it answers. It tells no more while it merely plays on, so a client counts on from
  there. In a [`player`](#player-1) event it is where the player was as the event was sent, and a client may hear the
  event much later, as a device that slept does: one that shows the position asks `GET /api/v1/player` when an event
  tells of a player that plays.
- `rate`: how many seconds of the track pass in one of the clock, which is the speed by the tempo of the
  [effects](#effects); `1` as recorded. The position counts on by it.
- `volume`: `0..1`.
- `repeat`: `off`, `playlist` (the player repeats the playlist at its end) or `track`.
- `radioCapture`: the playing stream is being recorded.
- `track`: what the player plays or is paused on. `null` when stopped, though the player remembers what to restart.
  - `index`, `playlistRevision`: the item's place, and the revision of the playlist it is valid for. When the playlist
    changes, a new `player` event brings the current ones.
  - `title`, `artist`, `album`: for a stream, what the station is playing now, not the station itself.
  - `trackNumber`: the tag as written, `"3"` or `"3/12"`; empty when there is none.
  - `coverHash`: the hash of the [cover](#get-apiv1covershash), the same for every track that shares the image; empty
    without a cover.
  - The rest is as in the [item](#the-item).

Nothing is sent while the position merely advances. A seek, like any other change, comes with the
[`player` event](#events).

### `GET /api/v1/player/cursor`

Where the player's own window stands: the playing or paused track; while stopped, the active playlist and its focused
item. A client reads it once, at its start, to open on that track; nothing tells of its changes.

**Response**

```json
{ "playlistId": "{A1B2C3D4-...}", "index": 12 }
```

- `index`: `null` when the playlist has no item to point at.

Without a loaded playlist the whole response is `null`.

### `POST /api/v1/player/play`

Plays one item. Without a body it does what the player's own play button does: resumes a paused track, or restarts the
last one after a stop.

**Body** (may be left out)

```json
{ "playlistId": "{A1B2C3D4-...}", "index": 12, "revision": 7 }
```

- `revision`: optional, as [everywhere](#playlists-items-and-revisions).

**Errors:** `400 invalidBody`, `404 playlistNotFound`, `404 itemNotFound`, `409 playlistChanged`,
`500 playlistUpdateFailed`, `500 playerCommandFailed`.

### `POST /api/v1/player/pause`, `.../stop`, `.../next`, `.../previous`

The player's own commands. They take no body.

`pause` works as the player's button, so it also resumes a paused track. A command that has nothing to do, such as
`pause` while stopped, succeeds and changes nothing.

**Errors:** `500 playerCommandFailed`.

### `PATCH /api/v1/player`

Changes any of the values; those left out stay as they are. An empty object is refused.

**Body**

```json
{ "position": 120.5, "volume": 0.5, "mute": false, "repeat": "playlist", "shuffle": false, "radioCapture": true }
```

- `position`: seeks in the playing track.
- `volume`: `0..1`.
- `repeat`: `off`, `playlist` or `track`. Leaving `playlist` restores the player's default action at the end of the
  playlist, the jump to the next one, unless it is set to do nothing.
- `radioCapture`: records the playing stream. Refused while the track is not a stream.

**Errors:** `400 invalidBody`, `500 playerCommandFailed` (also for a refused `radioCapture`).

## Effects

The sound of the player: the balance, speed, tempo and pitch, the effects of its page "Sound Effects: General" and the
equalizer with its library of presets.

### `GET /api/v1/effects`

**Response**

```json
{
  "revision": 42,
  "balance": 0,
  "speed": 1,
  "tempo": 1,
  "pitch": 0,
  "echo": 0,
  "reverb": 0,
  "flanger": 0,
  "chorus": 0,
  "trueBass": 0,
  "enhancer": 1,
  "equalizer": {
    "active": true,
    "auto": false,
    "preamp": 0.3,
    "preset": "Rock",
    "bands": [
      { "frequency": 31.5, "gain": 7.4 },
      { "frequency": 43, "gain": 7 }
    ]
  }
}
```

- `revision`: grows with every change. Of two states the one with the greater revision is the newer, so a client can
  drop an event that arrives after a newer response.
- `balance`: from left to right, `0` in the middle.
- `speed`, `tempo`: `1` for the recorded one.
- `pitch`: in semitones, `0` for the recorded one.
- `echo`, `reverb`, `flanger`, `chorus`, `trueBass`, `enhancer`: each is off at its lowest value, which for the stereo
  `enhancer` is `1`.
- `equalizer`:
  - `active`: the equalizer is on.
  - `auto`: the player picks a preset by the genre of the track.
  - `preamp`: in dB.
  - `preset`: the preset whose gains the bands hold right now; `null` when they match none, as after a change by hand.
  - `bands`: the 20 bands of the player, shortened here: `frequency` in Hz, `gain` in dB.

How far each value goes is told by [the ranges](#get-apiv1effectsranges).

### `PATCH /api/v1/effects`

Changes any of the values; those left out stay as they are. An empty object is refused.

**Body**

```json
{ "balance": 0.1, "equalizer": { "active": true, "bands": [{ "index": 0, "gain": 3.5 }] } }
```

- `balance` … `enhancer`: as in the state.
- `equalizer`: any of `active`, `auto`, `preamp` and `bands`.
- `bands`: only the bands to change, by their `index` in the state.

A value outside [its range](#get-apiv1effectsranges) is refused, not clamped.

**Response:** the state after the change, as [`GET /api/v1/effects`](#get-apiv1effects) gives it.

**Errors:** `400 invalidBody`, `500 playerCommandFailed`.

### `GET /api/v1/effects/ranges`

How far each value goes in the player that runs, and the step a control of it moves by.

**Response**

```json
{
  "balance": { "min": -1, "max": 1, "step": 0.01 },
  "speed": { "min": 0.5, "max": 3, "step": 0.01 },
  "tempo": { "min": 0.5, "max": 3, "step": 0.01 },
  "pitch": { "min": -12, "max": 12, "step": 0.1 },
  "echo": { "min": 0, "max": 1, "step": 0.01 },
  "reverb": { "min": 0, "max": 1, "step": 0.01 },
  "flanger": { "min": 0, "max": 1, "step": 0.01 },
  "chorus": { "min": 0, "max": 1, "step": 0.01 },
  "trueBass": { "min": 0, "max": 2, "step": 0.02 },
  "enhancer": { "min": 1, "max": 5, "step": 0.04 },
  "preamp": { "min": -15, "max": 15, "step": 0.1 },
  "bandGain": { "min": -15, "max": 15, "step": 0.1 }
}
```

- `bandGain`: of every band of the equalizer.

The ranges differ between versions of the player and do not change while it runs. A client takes them from here and
keeps none of its own.

### `GET /api/v1/effects/presets`

The presets of the player's equalizer, in its order. An `effects` [event](#get-apiv1events) follows a change of the list
made through these routes; one made in the player itself is told by none.

**Response**

```json
[{ "name": "Rock" }, { "name": "Mine" }]
```

### `POST /api/v1/effects/presets`

Keeps the current gains of the equalizer as a preset: a new one, or the one of this name, whose gains are replaced.

**Body**

```json
{ "name": "Mine" }
```

- `name`: 1 to 100 characters without the spaces around it.

**Errors:** `400 invalidBody`, `500 playerCommandFailed`.

### `POST /api/v1/effects/presets/apply`

Sets the bands of the equalizer to the gains of the preset.

**Body**

```json
{ "name": "Rock" }
```

**Errors:** `400 invalidBody`, `404 presetNotFound`, `500 playerCommandFailed`.

### `POST /api/v1/effects/presets/rename`

Renames the preset.

**Body**

```json
{ "name": "Mine", "newName": "Evening" }
```

- `newName`: 1 to 100 characters without the spaces around it. The name of another preset is refused.

**Errors:** `400 invalidBody`, `404 presetNotFound`, `409 presetExists`, `500 playerCommandFailed`.

### `POST /api/v1/effects/presets/remove`

Deletes the preset from the library.

**Body**

```json
{ "name": "Mine" }
```

**Errors:** `400 invalidBody`, `404 presetNotFound`, `500 playerCommandFailed`.

## Covers

An image is served by the hash of its bytes, so the tracks of an album, which mostly share one image, share one download
and one entry in the browser's cache. The hash of the playing track's cover comes with the [player](#get-apiv1player);
for any other item, ask for the cover of the item, which redirects to the image.

### `GET /api/v1/playlists/{id}/items/{index}/cover`

Finds the cover of one item as the player's own window does: in the tags, in the folder and, when the player's settings
allow it, on the internet.

**Query**

| Parameter | Default  | Meaning                                        |
| --------- | -------- | ---------------------------------------------- |
| `key`     | required | the `cover` of the [item](#the-item)           |
| `size`    |          | passed on to the [image](#get-apiv1covershash) |
| `name`    |          | passed on to the image                         |

The `key` is checked against the item, so that an index that has moved does not bring another item's cover.

**Response:** `302` to [`GET /api/v1/covers/{hash}`](#get-apiv1covershash), with `Cache-Control: no-store`. A missing
cover is not cached either, since it may be written into the tags at any time.

**Errors:** `400 invalidQuery`, `404 playlistNotFound`, `404 itemNotFound`, `404 coverNotFound`.

### `GET /api/v1/covers/{hash}`

The image named by the hash.

**Query**

| Parameter | Default | Meaning                                                      |
| --------- | ------- | ------------------------------------------------------------ |
| `size`    |         | the longer side in pixels, or `original`                     |
| `name`    |         | the file name to save the image under, without the extension |

- `size`:
  - Images are only scaled down; one that already fits is sent as it is.
  - Without it the image is the copy the player holds, which the player has scaled down to a limit of its own.
  - `original` is the image as found in the tags or the folder, for saving it.
  - The web client asks for `64`, `128`, `256` or `512`.
- `name`: adds `Content-Disposition: inline` with this name and the extension of the image. Characters a file system
  refuses become `_`.

**Response:** the image, with `Cache-Control: private, max-age=31536000, immutable`, as the bytes under one hash never
change. The hash is that of the player's copy whatever the `size`.

The plugin forgets the hashes when the player restarts, and answers `404 coverNotFound`, not to be cached, to one it
does not know. Asking for the cover of the item again brings the current hash; the playing track's cover is always
found.

**Errors:** `400 invalidQuery`, `404 coverNotFound`.

## Files

### `GET /api/v1/files`

A folder of the computer the player runs on, for picking what to add. Needs the permission `browseFiles`.

**Query**

| Parameter    | Default | Meaning                                                  |
| ------------ | ------- | -------------------------------------------------------- |
| `path`       |         | the folder to list; without it, the roots                |
| `types`      | `audio` | the files to list, comma-separated: `audio`, `playlists` |
| `sort`       | `name`  | `name`, or `modified` for the time of the last change    |
| `descending` | `false` | `true` reverses the order                                |

**Response** without `path`: the drives with their volume labels on Windows, the root of the file system on Linux.

```json
{ "roots": [{ "path": "C:\\", "label": "" }, { "path": "D:\\", "label": "Data" }] }
```

**Response** with `path`: the folders and the files of the types asked for, without the hidden and system ones.

```json
{
  "parent": "C:\\Music",
  "folders": [{ "name": "Artist A", "path": "C:\\Music\\Album\\Artist A" }],
  "files": [
    { "name": "Track One.mp3", "path": "C:\\Music\\Album\\Track One.mp3", "type": "audio", "size": 10655744 },
    { "name": "Album.cue", "path": "C:\\Music\\Album\\Album.cue", "type": "playlist", "size": 1832 }
  ]
}
```

- `parent`: the folder above; empty for a drive or the root of the file system.
- `path`: whole, so that a client never joins paths: the separator depends on the player's system.
- `type`: `audio` or `playlist`. A CUE sheet is a playlist: the player expands it into its tracks.

Names are sorted as the file manager of the player's system sorts them, "Track 9" before "Track 10".

**Errors:** `400 invalidQuery`, `403 browseFilesDisabled`, `404 pathInaccessible`.

### `GET /api/v1/formats`

The extensions the player opens, in lower case and without the dot.

**Response**

```json
{ "audio": ["mp3", "flac", "ogg"], "playlists": ["m3u", "m3u8", "pls", "cue"] }
```

## Timer

The plugin's sleep timer: at its moment it does what it was told, on the player's computer. The player's own scheduler
is apart from it: neither sees the timers of the other. Every route here needs the permission `scheduler`.

### `GET /api/v1/timer`

**Response**

```json
{
  "supportedActions": ["pause", "closePlayer", "shutdown", "sleep", "hibernate", "reboot", "logOff"],
  "timer": {
    "actions": ["pause", "shutdown"],
    "trigger": "after",
    "setAt": 1761994800000,
    "expiresAt": 1761996600000,
    "remaining": 1800000,
    "waitTrackEnd": true,
    "waitingTrackEnd": false
  }
}
```

`supportedActions` are the actions this computer can do, in the order a client should offer them:

- `pause`, `closePlayer`: pauses the playback, closes the player.
- `shutdown`, `reboot`, `logOff`: do that to the computer, after the player's own countdown of 10 seconds with a
  _Cancel_ button.
- `sleep`, `hibernate`: at once; listed only when the system has them.

`timer` is `null` while no timer is set. Its `trigger` is what brings the moment:

| `trigger`     | The moment                                       | Fields of the timer                                                  |
| ------------- | ------------------------------------------------ | -------------------------------------------------------------------- |
| `after`       | a delay after the timer was set                  | `setAt`, `expiresAt`, `remaining`, `waitTrackEnd`, `waitingTrackEnd` |
| `at`          | a time                                           | `setAt`, `expiresAt`, `remaining`, `waitTrackEnd`, `waitingTrackEnd` |
| `trackEnd`    | so many tracks have ended, the playing one first | `tracks`, `tracksLeft`, `tracksEnded`                                |
| `playlistEnd` | the playlist has ended; one on repeat does not   | `tracksEnded`                                                        |
| `queueEnd`    | the playback queue has ended                     | `tracksEnded`                                                        |

- `setAt`, `expiresAt`: when the timer was set and when it fires, by the clock of the computer.
- `remaining`: milliseconds to `expiresAt` as the player answers. A client counts down by it from when it got the
  answer: its own clock need not be the computer's. In a `timer` [event](#get-apiv1events) it is as old as the event,
  which a client may hear late: one that counts down asks `GET /api/v1/timer` when the event comes.
- `waitTrackEnd`: a track that is playing at the moment is let finish first.
- `waitingTrackEnd`: that is happening now.
- `tracks`, `tracksLeft`: how many tracks were to end and how many still are.
- `tracksEnded`: how many have ended since the timer was set. A track ends by itself, by a switch to another one or by a
  stop.

```json
{ "actions": ["pause"], "trigger": "trackEnd", "tracks": 3, "tracksLeft": 2, "tracksEnded": 1 }
```

**Errors:** `403 schedulerDisabled`.

### `PUT /api/v1/timer`

Sets the timer, in place of the one set before.

**Body**, one of:

```json
{ "actions": ["pause"], "trigger": "after", "seconds": 1800, "waitTrackEnd": true }
```

```json
{ "actions": ["shutdown"], "trigger": "at", "at": 1762030800000 }
```

```json
{ "actions": ["pause", "closePlayer"], "trigger": "trackEnd", "tracks": 3 }
```

- `actions`: one or more of `supportedActions`, with at most one of `shutdown`, `sleep`, `hibernate`, `reboot` and
  `logOff`. Beside one of those, closing the player is left to the system.
- `trigger`: one of the table above. `playlistEnd` and `queueEnd` take no more fields.
- `seconds`: for `after`, a positive number.
- `at`: for `at`, a moment in the future.
- `waitTrackEnd`: for `after` and `at`, `false` by default.
- `tracks`: for `trackEnd`, `1..1000`, 1 by default.

A moment more than a year ahead is refused.

**Response:** the state, as [`GET /api/v1/timer`](#get-apiv1timer) gives it.

**Errors:** `400 invalidBody`, `403 schedulerDisabled`.

### `DELETE /api/v1/timer`

Cancels the timer. Succeeds with none set too.

**Errors:** `403 schedulerDisabled`.

## Settings

### `GET /api/v1/settings`

What a client may know of the plugin's settings. The [`settings` event](#events) tells of their changes.

**Response**

```json
{
  "permissions": {
    "downloadTracks": true,
    "uploadTracks": true,
    "browseFiles": false,
    "physicalDeletion": false,
    "scheduler": true,
    "manageConnections": false
  },
  "uploadLimit": 17179869184,
  "uploadFileLimit": 100000
}
```

- `permissions`: the [permissions](#permissions) of the request.
- `uploadLimit`: the largest body of an [upload](#post-apiv1playlistsidupload): 16 GB, 4 GB in the x86 build.
- `uploadFileLimit`: the most parts it may have.

## Access

Whom the API answers is a setting of the plugin, the access mode:

- `open`: anyone in the network. A request without a session has the default [permissions](#permissions).
- `approval`: only the devices that were let in, each with a session and permissions of its own.

### How a device gets in

There is no password and no code: whoever allows a request knows it by the name and the address of the device.

1. The device [makes a request](#post-apiv1accessrequests) and gets a `secret`.
2. It [asks for the state](#post-apiv1accessrequestsstate) of the request every few seconds.
3. Somebody allows the request, at the player's computer or on a device that may manage [connections](#connections).
4. The device is told a `token`, and a session is opened for it. From then on it sends `Authorization: Bearer <token>`.

It works the same in both modes; in the open one a device asks for a session to get more than the default permissions.

The routes of these steps, [`GET /api/v1/access/device`](#get-apiv1accessdevice) and [the proof](#post-apiv1accessproof)
answer anyone, in either mode, and take a body of 4 KB at most.

### Sessions and tokens

- A session has no term: it ends when it is revoked or its device leaves.
- A session whose token was not used within ten minutes is closed, and one not used before the player restarts does not
  outlive the restart.
- A token the player does not know is treated as none: `401` in the approval mode, the default permissions in the open
  one. [`GET /api/v1/access`](#get-apiv1access) tells whether a token is known.
- A device need not forget a token that was refused: the player that refused it may be another one that had the address
  for a while.

### What it does not protect from

- Nothing here is encrypted: whoever can read the traffic of the network reads the tokens too. The approval mode keeps
  out devices that merely are in the network, not one that listens to it.
- Plain HTTP does not tell a device which player it talks to: in another network another one may have the address. A
  device that sends its token by itself, as the Android app does, first asks for a [proof](#post-apiv1accessproof) that
  the player has its session. A browser has no use for the proof, as the page that would ask comes from the same
  address; over HTTPS, as through a proxy, the certificate tells the player.

### `GET /api/v1/access/device`

The device as the player sees it, for the device to show before it asks to be let in.

**Response**

```json
{ "address": "192.168.1.5", "host": null }
```

- `address`, `host`: those a [request](#post-apiv1accessrequests) of this device would have.

### `POST /api/v1/access/requests`

Asks to be let in.

**Body**

```json
{ "name": "Chrome on Windows", "kind": "browser" }
```

- `name`: the name of the device. The player keeps one line of at most 256 bytes, without the characters that show
  nothing or turn the text around, by which a name could look like another.
- `kind`: `browser` or `app`.

**Response**

```json
{
  "id": "5f0c3a9e2b7d4c18",
  "secret": "9b1c…",
  "name": "Chrome on Windows",
  "address": "192.168.1.5",
  "host": null,
  "hasManagers": true
}
```

- `id`: names the request to whoever allows it.
- `secret`: 32 random bytes in hex, by which the device learns its answer. Nobody else is told it.
- `name`, `address`: the device as the list of requests shows it. The device shows them too, so that its user knows
  which row to allow.
- `host`: the name the request was sent to, when it is not one of the computer's: in lower case, without the port.
  Otherwise `null`.
- `hasManagers`: a connected device could allow the request; otherwise only the player's computer can.

A `host` is either the domain of the owner's own proxy or another site that has pointed its name at the player (DNS
rebinding) and asks for itself, from the address of the device it is open on. So whoever allows a request with a `host`
is shown the name and asked again, and a client that manages connections does the same.

The player keeps up to eight waiting requests, each for ten minutes. A new one beyond that pushes out the oldest request
of the address that has the most.

**Errors:** `400 invalidBody`.

### `POST /api/v1/access/requests/state`

What became of a request. The answer comes at once.

**Body**

```json
{ "secret": "9b1c…" }
```

**Response**, one of:

```json
{ "state": "pending", "hasManagers": true }
```

```json
{ "state": "allowed", "token": "4e7a…" }
```

```json
{ "state": "declined" }
```

- `pending`: nobody has answered yet. `hasManagers` is as in the request.
- `allowed`: the device is let in, and `token` is the token of its session.
- `declined`: the device may make another request at once.

An answer other than `pending` is told once, and the request is gone with it. It waits for its device for ten minutes.

**Errors:** `400 invalidBody`, `404 accessRequestNotFound`.

### `POST /api/v1/access/requests/withdraw`

Takes a request back. Succeeds whether or not it was still there.

**Body**

```json
{ "secret": "9b1c…" }
```

**Errors:** `400 invalidBody`.

### `POST /api/v1/access/proof`

Proves that the player has the session of a token, to a device that has not told it the token.

**Body**

```json
{
  "tokenId": "03111fb2d75652051d96cfb0111376554de0cd6ccc3729a73fb3d8e48edb29e0",
  "nonce": "000102030405060708090a0b0c0d0e0f"
}
```

- `tokenId`: the SHA-256 of the SHA-256 of the token.
- `nonce`: 16 random bytes the device makes up for this one question.

**Response**

```json
{ "proof": "f9cda6df0e2eabd5a6311981f6c143e846a9ff75db48e3803f65d280d4404e11" }
```

- `proof`: the HMAC-SHA-256 of `nonce`, with the SHA-256 of the token as the key. The device computes the same and
  compares.

All values are lower-case hex and are hashed as that text. The example is of the token `4e7a`.

The question does not count as a use of the token. The proof does not stop one who passes the question on to the real
player, nor one who reads the traffic.

**Errors:** `400 invalidBody`, `404 sessionNotFound`.

### `GET /api/v1/access`

Who the request is to the player.

**Response**

```json
{
  "mode": "approval",
  "session": { "id": "c41d0e7f5a2b9c36", "name": "Chrome on Windows", "kind": "browser", "created": 1797800000000 },
  "permissions": {
    "downloadTracks": true,
    "uploadTracks": false,
    "browseFiles": false,
    "physicalDeletion": false,
    "scheduler": false,
    "manageConnections": false
  }
}
```

- `mode`: the access mode, `open` or `approval`.
- `session`: `null` for a request without one.
- `permissions`: the [permissions](#permissions) of the request.

### `DELETE /api/v1/access/session`

Ends the session of the request: its device leaves.

**Errors:** `404 sessionNotFound`.

### `POST /api/v1/access/tickets`

A ticket for a request that cannot carry the token: a browser's `EventSource` and a link to a file send no headers of
the page's.

**Body**

```json
{ "path": "/api/v1/playlists/%7BA1B2C3D4-...%7D/items/file?uri=C%3A%5CMusic%5Ctrack.mp3" }
```

- `path`: the path and the query of the request to make, under `/api/`, of 8192 bytes at most.

**Response**

```json
{ "ticket": "0f3b…" }
```

The request is then made with the parameter `ticket` added to its query.

- A ticket is good for a `GET` of that one resource. The order of the parameters and the way they are escaped do not
  matter.
- It is good for a minute; one for the [file of an item](#get-apiv1playlistsiditemsfile) for a day, so that a browser
  can go on with a download after a pause. The time is checked when a request begins.
- Within its time it may be used again.
- It ends with its session and with a restart of the player. A session has 1024 tickets at most; a new one beyond that
  takes the place of its first.

**Errors:** `400 invalidBody`, `404 sessionNotFound`.

## Connections

The devices: those asking to be let in and the sessions of those that were. The player's options page shows the same
lists. Every route here needs the permission `manageConnections`.

### `GET /api/v1/connections`

**Response**

```json
{
  "requests": [
    {
      "id": "5f0c3a9e2b7d4c18",
      "name": "Guest's phone",
      "kind": "app",
      "address": "192.168.1.7",
      "host": null,
      "created": 1797800100000,
      "allowed": false
    }
  ],
  "sessions": [
    {
      "id": "c41d0e7f5a2b9c36",
      "name": "Chrome on Windows",
      "kind": "browser",
      "permissions": {
        "downloadTracks": true,
        "uploadTracks": true,
        "browseFiles": true,
        "physicalDeletion": false,
        "scheduler": true,
        "manageConnections": true
      },
      "created": 1797800000000,
      "lastUsed": 1797800120000,
      "address": "192.168.1.5",
      "current": true
    }
  ],
  "defaultPermissions": {
    "downloadTracks": true,
    "uploadTracks": false,
    "browseFiles": false,
    "physicalDeletion": false,
    "scheduler": false,
    "manageConnections": false
  }
}
```

- `requests`: the requests for access, oldest first.
  - `host`: the [other name it came through](#post-apiv1accessrequests), to show beside the address and to ask about
    before the request is allowed.
  - `allowed`: the request was allowed, and its device has not come for its session yet. The row then has the name the
    session will have.
- `sessions`: the sessions, oldest first.
  - `lastUsed`, `address`: when the last request came, and where from.
  - `current`: the session of this very request.
- `defaultPermissions`: those of the plugin's options page, which a client offers for a new device.

**Errors:** `403 connectionsDisabled`.

### `POST /api/v1/connections/requests/{id}/allow`

Lets the device of a request in.

**Body**

```json
{
  "permissions": {
    "downloadTracks": true,
    "uploadTracks": false,
    "browseFiles": false,
    "physicalDeletion": false,
    "scheduler": false,
    "manageConnections": false
  },
  "name": "Phone"
}
```

- `permissions`: all six must be named. One that the giving session does not have is refused, and the request waits on.
- `name`: the name of the session, optional; without it, the one the device asked with. The rules are those of the
  [name in a request](#post-apiv1accessrequests).

The session opens when the device next asks for the state of its request.

**Errors:** `400 invalidBody`, `403 connectionsDisabled`, `403 permissionNotHeld`, `404 accessRequestNotFound`.

### `POST /api/v1/connections/requests/{id}/decline`

Declines a request. The device is told, and may ask again. Takes no body.

**Errors:** `403 connectionsDisabled`, `404 accessRequestNotFound`.

### `PATCH /api/v1/connections/sessions/{id}`

Changes the permissions of a session, its name, or both. The device hears a [`settings` event](#events) at once.

**Body:** `permissions` and `name`, as for [allowing a request](#post-apiv1connectionsrequestsidallow); at least one of
them.

- Any permission may be taken away, and those the session had may stay. One it did not have is given only by a session
  that has it; otherwise the whole change is refused.

**Errors:** `400 invalidBody`, `403 connectionsDisabled`, `403 permissionNotHeld`, `404 sessionNotFound`.

### `DELETE /api/v1/connections/sessions/{id}`

Revokes a session. Its token is no longer known, and its event streams and uploads end.

**Errors:** `403 connectionsDisabled`, `404 sessionNotFound`.

### `DELETE /api/v1/connections/sessions`

Revokes every session, that of the request too, and drops every request for access: all devices have to ask again.

**Errors:** `403 connectionsDisabled`.

## Events

### `GET /api/v1/events`

A stream of [Server-Sent Events](https://html.spec.whatwg.org/multipage/server-sent-events.html) (`text/event-stream`),
one event per change, with a JSON object as `data`.

| `event`                             | When                                                                                            | `data`                                   |
| ----------------------------------- | ----------------------------------------------------------------------------------------------- | ---------------------------------------- |
| [`hello`](#hello)                   | first, and when something in it changes                                                         | the player and the plugin                |
| [`player`](#player-1)               | the playback, the track or its place, a seek, the pace, the volume or a mode                    | as [`GET /player`](#get-apiv1player)     |
| [`playlists`](#playlists-1)         | a playlist was added, removed or changed                                                        | the revisions of all playlists           |
| [`queue`](#queue-1)                 | the queue changed, was suspended or resumed                                                     | its revision and length                  |
| `effects`                           | a value of the sound or of the equalizer changed                                                | as [`GET /effects`](#get-apiv1effects)   |
| `timer`                             | the timer was set, cancelled or fired, began to wait for a track, or counted a track that ended | as [`GET /timer`](#get-apiv1timer)       |
| `settings`                          | the permissions of the stream's request changed                                                 | as [`GET /settings`](#get-apiv1settings) |
| [`accessRequests`](#accessrequests) | after `hello`, and when the waiting requests for access change                                  | the waiting requests                     |
| [`connections`](#connections-1)     | a request for access or a session changed                                                       | `{}`                                     |
| [`ping`](#keeping-the-stream)       | nothing was sent for 30 seconds                                                                 | `{}`                                     |
| [`shutdown`](#keeping-the-stream)   | the player is closing; the stream ends after it                                                 | `{}`                                     |

**Errors:** `503` with `Retry-After: 3` and no body, when there are too many streams: see
[Limits](#limits-of-the-streams).

#### `hello`

```json
{
  "pluginVersion": "3.0.0.0",
  "aimpVersion": "v6.00.3105",
  "name": "DESKTOP-OFFICE",
  "pluginUpdate": { "version": "3.0.1", "published": "2026-12-03" },
  "access": "open",
  "features": { "groupShuffle": true, "thumbnailsSetting": true, "groupAutoCollapse": true, "playlistTempo": true }
}
```

- `pluginVersion`: compare it with that of the previous connection to learn that the plugin was updated while the page
  was open.
- `name`: the name of the player: the one set in the plugin settings, else the computer's.
- `pluginUpdate`: the newer release of the plugin its update check found; `null` for none. `published` is the day it
  came out, `YYYY-MM-DD` in UTC, or `null` when it is not known.
- `access`: the [access mode](#access), `open` or `approval`.
- `features`: what the player that runs has:
  - `groupShuffle`: the shuffles of groups in the [sort](#post-apiv1playlistsidsort);
  - `thumbnailsSetting`: `showThumbnails` as a setting of its own;
  - `groupAutoCollapse`: the setting `autoCollapse`;
  - `playlistTempo`: a tempo of a playlist's own.

Plugins before 3.0 leave out `pluginUpdate`, `access` and every feature but `groupShuffle`.

#### `player`

The same object as [`GET /api/v1/player`](#get-apiv1player). It also comes when a change of the playing playlist may
have moved the index of the track.

#### `playlists`

```json
{ "playlists": [{ "id": "{A1B2C3D4-...}", "revision": 7 }] }
```

Every loaded playlist with its current revision: those whose revision is new are to be reloaded.

#### `queue`

```json
{ "revision": 12, "count": 3, "suspended": false }
```

Enough for a badge; the list itself is [`GET /api/v1/queue`](#get-apiv1queue).

#### `accessRequests`

Only for a session with the permission `manageConnections`.

```json
{ "requests": [] }
```

- `requests`: the requests nobody has answered yet, as in [`GET /api/v1/connections`](#get-apiv1connections). Always
  empty while the plugin's setting to tell of the requests is off.

A session that loses the permission is sent an empty list once.

#### `connections`

Only for a session with the permission `manageConnections`. The lists are to be asked for anew with
[`GET /api/v1/connections`](#get-apiv1connections). The event does not come for a new `lastUsed` alone.

#### Bursts

A track switch, a dragged slider or a large addition to the queue raises many changes in a row. The stream waits until
nothing has changed for 100 ms, but no longer than a second, and sends one event with the state after the burst.

#### Keeping the stream

- The server sends `retry: 3000` first, so a browser's `EventSource` reconnects three seconds after a loss.
- A `ping` comes when nothing else was sent for 30 seconds. A stream silent for longer than two pings is dead, though an
  `EventSource` goes on calling it open: open it again.
- `shutdown` tells a closed player from a lost connection.
- An `EventSource` gives up for good when it is answered with an error status, such as a proxy's while the player is
  down, or `503`. A client that is to outlive that opens the stream again itself. The web client does so after 3
  seconds, and after twice as long each further time, up to 30 seconds.
- A stream ends when its session is revoked, and one without a session when the access mode turns to `approval`.

#### Limits of the streams

At most 16 streams are open for one client address, and 56 for one network interface of the player's computer, the long
polls of the frozen protocol included. One beyond that is answered `503`. The place of a client that went away is free
again within a second.
