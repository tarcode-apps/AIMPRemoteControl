import type { About, EffectRanges } from './types';

// What a player does by its build: the one place of the tests that names builds. The plugin tells a part of it
// itself, the features of its `hello` and the ranges of the sound; the tests go by this table and never by
// what the plugin says or does, so that a plugin that takes a player for a lesser one fails them.
export type PlayerAbilities = {
    // What the `hello` of the plugin says of the player.
    features: About['features'];
    // How far each value of the sound goes.
    soundRanges: EffectRanges;
    // Has a shuffle for each playlist, where its options say so.
    playlistShuffle: boolean;
    // Lists the templates to group and to sort a playlist by.
    templateLists: boolean;
    // Lists the macros of templates.
    macroList: boolean;
    // Marks a track whose file it did not find.
    deadState: boolean;
    // Reads an ID3 tag in a WAV file.
    id3InWav: boolean;
    // Reads the synced lyrics of a tag.
    syncedLyricsTag: boolean;
    // Takes the RIFF INFO of a WAV file for UTF-8.
    utf8Info: boolean;
};

// The build of a version as the player shows it: "v6.00.3105 RC 3", and "v5.00, build 2344" before v5.10.
export function playerBuild(aimpVersion: string): number {
    const version = /^v\d+\.\d+(?:\.|, build )(\d+)/.exec(aimpVersion);
    if (!version) throw new Error(`the player tells no build: ${aimpVersion}`);
    return Number(version[1]);
}

// v5.00 is build 2344, v5.10 is 2418, v5.40 is 2730; the builds of v6.00 are numbered from 3000.
export function abilitiesOf(build: number): PlayerAbilities {
    const v6 = build >= 3000;
    return {
        features: {
            groupShuffle: build >= 2418,
            thumbnailsSetting: build >= 3090,
            groupAutoCollapse: build >= 3105,
            playlistTempo: build >= 3105,
        },
        soundRanges: {
            balance: { min: -1, max: 1, step: 0.01 },
            speed: { min: 0.5, max: 3, step: 0.01 },
            tempo: { min: v6 ? 0.5 : 0.8, max: 3, step: 0.01 },
            pitch: { min: v6 ? -12 : -10, max: v6 ? 12 : 10, step: 0.1 },
            echo: { min: 0, max: 1, step: 0.01 },
            reverb: { min: 0, max: 1, step: 0.01 },
            flanger: { min: 0, max: 1, step: 0.01 },
            chorus: { min: 0, max: 1, step: 0.01 },
            trueBass: { min: 0, max: 2, step: 0.02 },
            enhancer: { min: 1, max: 5, step: 0.04 },
            preamp: { min: -15, max: 15, step: 0.1 },
            bandGain: { min: -15, max: 15, step: 0.1 },
        },
        playlistShuffle: build >= 3105,
        templateLists: build >= 2418,
        macroList: build >= 3105,
        deadState: build >= 3095,
        id3InWav: build >= 2418,
        syncedLyricsTag: v6,
        utf8Info: build >= 2730,
    };
}
