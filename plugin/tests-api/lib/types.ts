// What docs/web-api.md says the web API answers with and takes, as far as the
// tests ask for it. The clients have types of their own.

// A playlist's settings come in three groups, as in the player. Each is the
// playlist's own or the player's general one, and holds the values in effect
// either way.
export type PlaylistView = {
    own: boolean;
    showNumbers: boolean;
    absoluteNumbers: boolean;
    showDuration: boolean;
    showSecondLine: boolean;
    showThumbnails: boolean;
    // The player's name for showing the marks in the rows.
    showMarks: boolean;
    // The check boxes that take tracks out of playback; hidden, the player
    // plays every track whatever its switch says.
    showSwitches: boolean;
    // The buttons that fold the groups.
    showExpandButtons: boolean;
};

export type PlaylistGrouping = {
    own: boolean;
    enabled: boolean;
    template: string;
    autoMerge: boolean;
    // Folds the groups not in use; false where the player has no such setting.
    autoCollapse: boolean;
};

// The templates of the two lines of a track's row.
export type PlaylistFormatting = {
    own: boolean;
    line1: string;
    line2: string;
};

// What a playlist plays by of its own. The shuffle is null while the player
// has one for all playlists, or cannot tell; the tempo, 1 being the recorded
// one, while the playlist plays at the player's.
export type PlaylistPlayback = {
    shuffle: boolean | null;
    tempo: number | null;
};

export type Playlist = {
    id: string;
    name: string;
    readOnly: boolean;
    itemCount: number;
    duration: number;
    size: number;
    revision: number;
    view: PlaylistView;
    grouping: PlaylistGrouping;
    formatting: PlaylistFormatting;
    playback: PlaylistPlayback;
};

// What the row of an item would show by templates that are only tried.
export type PlaylistPreviewRow = {
    group: string;
    displayText: string;
    secondLine: string;
    duration: number;
};

export type PlaylistPreview = {
    items: PlaylistPreviewRow[];
};

// A macro as a template writes it, with its arguments, and what the player's
// language says of it, written to follow the macro on its line; empty where it says nothing.
export type Macro = { text: string; description: string };

// A category of the player's menu of macros: the player's own number of it and its
// name in the player's language, empty where that has none.
export type MacroCategory = {
    category: number;
    title: string;
    macros: Macro[];
};

// What the player's own options keep for all playlists.
export type PlaylistOptions = {
    // The general settings, which a playlist shows by in every group it has
    // none of its own for.
    general: {
        view: PlaylistView;
        grouping: PlaylistGrouping;
        formatting: PlaylistFormatting;
    };
    groupingTemplates: string[];
    sortTemplates: string[];
    macros: MacroCategory[];
};

export type PlaylistItem = {
    index: number;
    displayText: string;
    secondLine: string;
    duration: number;
    size: number;
    // The stars the user gave, the player's own rating of the track (0..1), and
    // what the player shows, in halves of a star: the mark, or the rating as stars
    // when there is none, drawn hollow.
    mark: number;
    rating: number;
    displayingMark: number;
    enabled: boolean;
    // The player did not find the file when it last tried to play it.
    dead: boolean;
    isUrl: boolean;
    // A part of a container file, such as one track of a CUE sheet.
    inContainer: boolean;
    // Names the cover in its URL; changes when the tags are written.
    cover: string;
    // The URI as the player stores it: the one stable name of a track, compared
    // byte for byte.
    fileUri: string;
};

// An item with the tags a client keeps for lists of its own.
export type ItemDetails = PlaylistItem & {
    playlistId: string;
    // The playlist's, which `index` belongs to.
    revision: number;
    artist: string;
    album: string;
    genre: string;
    year: string;
    folder: string;
};

export type ItemDetailsResponse = {
    items: ItemDetails[];
};

// A remembered file found in its playlist, at the playlist's `revision`.
export type LocatedItem = PlaylistItem & {
    playlistId: string;
    revision: number;
};

export type LocateResponse = {
    found: LocatedItem[];
};

// What the player's own track information window shows: the tags, read from
// the file itself, the stream's parameters and the player's statistics. Every
// tag is a string, empty when missing; a parameter the player does not know is 0.
export type TrackInfo = {
    playlistId: string;
    // Where the item is right now, for its cover.
    revision: number;
    index: number;
    fileUri: string;
    fileName: string;
    isUrl: boolean;
    inContainer: boolean;
    cover: string;
    title: string;
    artist: string;
    album: string;
    albumArtist: string;
    genre: string;
    year: string;
    trackNumber: string;
    lyricist: string;
    // The codec, or the audio file's extension when the tags name none.
    format: string;
    sampleRate: number; // Hz
    bitrate: number; // kbps
    bitDepth: number;
    channels: number;
    duration: number; // seconds
    size: number; // bytes
    playCount: number;
    // ISO 8601 in UTC; null for a track that has not played yet.
    lastPlayed: string | null;
};

export type LyricsLine = {
    text: string;
    // The second from the track's start at which the line is sung; synced lyrics only.
    time?: number;
};

export type Lyrics = {
    type: 'none' | 'unsynced' | 'synced';
    lines: LyricsLine[];
};

export type PlaylistItemsPage = {
    total: number;
    revision: number;
    offset: number;
    items: PlaylistItem[];
    // Of every match, with a search only.
    duration?: number;
    size?: number;
};

export type PlaylistGroup = {
    index: number;
    name: string;
    count: number;
    // Of `count`, the items whose switch is on.
    enabledCount: number;
    duration: number;
    size: number;
    expanded: boolean;
    firstPosition: number;
};

export type PlaylistGroups = {
    revision: number;
    groups: PlaylistGroup[];
};

export type SearchHit = PlaylistItem & {
    playlistId: string;
    // The playlist's, which `index` belongs to.
    revision: number;
};

export type SearchPlaylist = ItemsSummary & {
    id: string;
    revision: number;
};

// One page of the extended search; `total`, `duration` and `size` cover every
// match, `playlists` lists those with matches in the order the hits come.
export type SearchPage = {
    total: number;
    duration: number;
    size: number;
    items: SearchHit[];
    playlists: SearchPlaylist[];
};

export type ItemsSummary = {
    count: number;
    duration: number;
    size: number;
};

// An entry of the playback queue: the same track may be queued several times, so
// an entry is named by its position.
export type QueueItem = PlaylistItem & {
    position: number;
    playlistId: string;
};

export type Queue = {
    revision: number;
    // Kept but not played from.
    suspended: boolean;
    items: QueueItem[];
};

export type PlaybackState = 'playing' | 'paused' | 'stopped';

export type RepeatMode = 'off' | 'playlist' | 'track';

export type PlayingTrack = {
    playlistId: string;
    // `index` is only valid for this revision of the playlist.
    playlistRevision: number;
    index: number;
    // As tagged, "3" or "3/12"; empty without a tag.
    trackNumber: string;
    title: string;
    artist: string;
    album: string;
    isUrl: boolean;
    inContainer: boolean;
    mark: number;
    rating: number;
    displayingMark: number;
    // The image by its bytes: the same across the tracks of an album, empty without a cover.
    coverHash: string;
    fileUri: string;
};

export type PlayerState = {
    state: PlaybackState;
    position: number;
    duration: number;
    // Seconds of the track in one of the clock.
    rate: number;
    volume: number;
    mute: boolean;
    repeat: RepeatMode;
    shuffle: boolean;
    radioCapture: boolean;
    // Empty while stopped, as the player's own window is.
    track: PlayingTrack | null;
};

// Where the player's own window stands; `index` is null when the playlist has no
// item to point at.
export type PlayerCursor = {
    playlistId: string;
    index: number | null;
};

export type PlayerPatch = Partial<
    Pick<PlayerState, 'position' | 'volume' | 'mute' | 'repeat' | 'shuffle' | 'radioCapture'>
>;

// What the sleep timer does at its moment.
export type TimerAction = 'pause' | 'closePlayer' | 'shutdown' | 'sleep' | 'hibernate' | 'reboot' | 'logOff';

// What brings the moment: a delay, a time, or the end of the playing track, its
// playlist or the playback queue.
export type TimerTrigger = 'after' | 'at' | 'trackEnd' | 'playlistEnd' | 'queueEnd';

export type ActiveTimer = {
    actions: TimerAction[];
    trigger: TimerTrigger;
    // The moment and when it was set, in milliseconds since the Unix epoch; for
    // `after` and `at` only.
    expiresAt?: number;
    setAt?: number;
    // Milliseconds to the moment as the player answered.
    remaining?: number;
    // A track playing at the moment finishes first.
    waitTrackEnd?: boolean;
    // The moment has come and the track is being let finish.
    waitingTrackEnd?: boolean;
    // For `trackEnd`: how many tracks are to end, and how many still are.
    tracks?: number;
    tracksLeft?: number;
    // For the triggers that wait for tracks to end: how many have since the timer was set.
    tracksEnded?: number;
};

export type TimerState = {
    // What this computer can do, in the order to offer it.
    supportedActions: TimerAction[];
    timer: ActiveTimer | null;
};

export type FileType = 'audio' | 'playlist';

export type FileRoot = {
    path: string;
    // The volume label; empty when it has none.
    label: string;
};

export type FolderEntry = {
    name: string;
    path: string;
};

export type FileEntry = {
    name: string;
    path: string;
    type: FileType;
    size: number;
};

// The roots of the computer's file system, or one folder of it.
export type FolderListing =
    | { roots: FileRoot[]; parent?: undefined; folders?: undefined; files?: undefined }
    | { roots?: undefined; parent: string; folders: FolderEntry[]; files: FileEntry[] };

// Extensions, lower-case and without the dot.
export type FileFormats = {
    audio: string[];
    playlists: string[];
};

export type EqualizerBand = {
    frequency: number; // Hz
    gain: number; // dB
};

export type EqualizerState = {
    active: boolean;
    // The player picks a preset by the track's genre.
    auto: boolean;
    preamp: number; // dB
    // The preset whose gains the bands hold; none for a custom curve.
    preset: string | null;
    bands: EqualizerBand[];
};

// The sound effects besides the equalizer, by the SDK's names.
export type SoundEffect =
    'echo' | 'reverb' | 'flanger' | 'chorus' | 'trueBass' | 'enhancer' | 'speed' | 'tempo' | 'pitch';

// The player's sound, in its own ranges.
export type EffectsState = Record<SoundEffect, number> & {
    // Grows with every change: the greater one is the newer state.
    revision: number;
    balance: number; // from left to right
    equalizer: EqualizerState;
};

// How far a value goes, and the step a control changes it by.
export type ValueRange = { min: number; max: number; step: number };

// The range of each value of the sound, as the player that runs has it; `bandGain`
// is that of every band of the equalizer.
export type EffectRanges = Record<SoundEffect | 'balance' | 'preamp' | 'bandGain', ValueRange>;

export type EqualizerPatch = {
    active?: boolean;
    auto?: boolean;
    preamp?: number;
    // Only the bands to change.
    bands?: { index: number; gain: number }[];
};

export type EffectsPatch = Partial<Record<SoundEffect | 'balance', number>> & {
    equalizer?: EqualizerPatch;
};

export type EqualizerPreset = {
    name: string;
};

// Who the player is, as the event stream says it on connecting and again when the
// player is renamed; kept apart from the queries, which a reconnection refetches.
export type About = {
    name: string;
    aimpVersion: string;
    pluginVersion: string;
    // A newer release of the plugin that its update check has found, null for none.
    pluginUpdate: PluginUpdate | null;
    // Whom the player answers: anyone in the network, or the devices it let in.
    access: AccessMode;
    // What the player can do that an older one cannot.
    features: {
        groupShuffle: boolean;
        thumbnailsSetting: boolean;
        groupAutoCollapse: boolean;
        playlistTempo: boolean;
    };
};

export type AccessMode = 'open' | 'approval';

// `published` is the day it came out, YYYY-MM-DD in UTC, null where GitHub did not say.
export type PluginUpdate = { version: string; published: string | null };
