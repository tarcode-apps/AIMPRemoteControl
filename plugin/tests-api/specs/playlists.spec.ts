import fs from 'node:fs';
import path from 'node:path';
import { expect, test, withPluginSettings } from '../fixtures';
import { writeWav } from '../lib/media';
import { unreachableStreamUrl } from '../lib/streams';
import type {
    ItemDetailsResponse,
    LocateResponse,
    Lyrics,
    PlaylistItemsPage,
    PlaylistOptions,
    PlaylistPreview,
    TrackInfo,
} from '../lib/types';

const encode = encodeURIComponent;
const unknownId = '{00000000-0000-0000-0000-000000000000}';
// Before v6.00 the player keeps a space after a time as a part of the line.
const lrc = '[00:01.50]First line\n[00:03.00]Second line\n';

test.describe('playlists', () => {
    test('creates, renames and deletes a playlist', async ({ api }) => {
        const created = await api.post<{ id: string }>('/playlists', { name: 'rc-e2e created' });
        expect(created.status).toBe(200);
        const id = created.body!.id;
        try {
            const listed = await api.playlist(id);
            expect(listed).toMatchObject({ name: 'rc-e2e created', itemCount: 0, readOnly: false });
            expect(listed!.revision).toBeGreaterThan(0);

            expect((await api.patch(`/playlists/${encode(id)}`, { name: 'rc-e2e renamed' })).status).toBe(200);
            expect((await api.playlist(id))?.name).toBe('rc-e2e renamed');
        } finally {
            expect((await api.delete(`/playlists/${encode(id)}`)).status).toBe(200);
        }
        expect(await api.playlist(id)).toBeUndefined();
    });

    test('lets the player name a playlist created or renamed without a name', async ({ api, media, playlists }) => {
        const created = await api.post<{ id: string }>('/playlists', {});
        const id = created.body!.id;
        try {
            await api.addFiles(id, [media.track('Named', { album: 'Auto Album' })]);
            await expect.poll(async () => (await api.playlist(id))?.name).toBe('Auto Album');
        } finally {
            await api.deletePlaylist(id);
        }

        const playlist = await playlists.create({ name: 'rc-e2e named', tracks: [{ album: 'Other Album' }] });
        expect((await api.patch(`/playlists/${encode(playlist.id)}`, { name: '' })).status).toBe(200);
        await expect.poll(async () => (await api.playlist(playlist.id))?.name).toBe('Other Album');
    });

    test('reports the settings of a new playlist as the general ones', async ({ api, events, playlists }) => {
        const playlist = await playlists.create();
        const listed = await api.playlist(playlist.id);
        // Those of the profile the tests seed: every part of a row shown.
        expect(listed!.view).toEqual({
            own: false,
            showNumbers: true,
            absoluteNumbers: true,
            showDuration: true,
            showSecondLine: true,
            // A setting of its own where the player has one, off in the profile; shown with the second line before.
            showThumbnails: !events.abilities.features.thumbnailsSetting,
            showMarks: true,
            showSwitches: true,
            showExpandButtons: true,
        });
        expect(listed!.grouping).toEqual({
            own: false,
            enabled: true,
            template: '%FileDir',
            autoMerge: false,
            autoCollapse: false,
        });
        expect(listed!.formatting).toEqual({
            own: false,
            line1: '%IF(%Artist,%Artist - %Title,%Title)',
            line2: '%FileFormat :: %SampleRate, %BitRate, %FileSize',
        });
    });

    test("tells the player's general settings, which a new playlist shows by", async ({ api, playlists }) => {
        const playlist = (await api.playlist((await playlists.create()).id))!;
        const options = await api.get<PlaylistOptions>('/playlists/options');
        expect(options.body!.general).toEqual({
            view: playlist.view,
            grouping: playlist.grouping,
            formatting: playlist.formatting,
        });
    });

    test("lists the templates of the player's options, where the player keeps such lists", async ({ api, events }) => {
        const options = await api.get<PlaylistOptions>('/playlists/options');
        expect(options.status).toBe(200);
        // A new profile has the lists the player starts with.
        const lists = events.abilities.templateLists;
        expect(options.body!.groupingTemplates).toEqual(
            lists ? ['%Album', '%Artist', '%Genre', '%FileDir', '%Year', '%Genre - %Artist', '%Artist - %Album'] : [],
        );
        expect(options.body!.sortTemplates).toEqual(
            lists
                ? ['%Artist - %Title', '%TrackNumber', '%!%Mark', '%FileCreatedDate', '%!%FileModifiedDateAndTime']
                : [],
        );
    });

    test("lists the macros of templates by the categories of the player, in the words of the player's language, where the player lists them", async ({
        api,
        events,
    }) => {
        const menu = (await api.get<PlaylistOptions>('/playlists/options')).body!.macros;
        if (!events.abilities.macroList) {
            expect(menu).toEqual([]);
            return;
        }
        expect(menu.map(listed => [listed.category, listed.title])).toEqual([
            [0, 'General'],
            [1, 'Case'],
            [2, 'Conditions'],
            [3, 'Strings'],
            [10, 'Meta'],
            [11, 'File'],
            [20, 'Stats'],
        ]);
        const macros = menu.flatMap(listed => listed.macros);
        const described = (text: string) => macros.find(macro => macro.text === text)?.description;
        // Each as the player writes it after the macro, a macro with its arguments included.
        expect(described('%Artist')).toMatch(/artist/i);
        expect(described('%IF(A,B,C)')).toMatch(/\S/);
        // The list is the player's own, which has more of the metadata than its menu, and describes each.
        expect(described('%Conductor')).toMatch(/conductor/i);
        expect(macros.filter(macro => !/\S/.test(macro.description)).map(macro => macro.text)).toEqual([]);
    });

    test('refuses bad requests and unknown playlists', async ({ api }) => {
        expect((await api.post('/playlists', { name: 5 })).error?.code).toBe('invalidBody');
        expect((await api.patch(`/playlists/${encode(unknownId)}`, { name: 'x' })).error?.code).toBe(
            'playlistNotFound',
        );
        expect((await api.delete(`/playlists/${encode(unknownId)}`)).error?.code).toBe('playlistNotFound');
        expect((await api.get(`/playlists/${encode(unknownId)}/items`)).error?.code).toBe('playlistNotFound');
    });

    test('counts its changes in the revision and announces them', async ({ api, events, playlists }) => {
        const playlist = await playlists.create();
        const before = (await api.playlist(playlist.id))!.revision;
        const announced = events.next<{ playlists: { id: string; revision: number }[] }>('playlists', data =>
            data.playlists.some(p => p.id === playlist.id && p.revision > before),
        );
        await api.patch(`/playlists/${encode(playlist.id)}`, { name: 'rc-e2e revised' });
        await announced;
        expect((await api.playlist(playlist.id))!.revision).toBeGreaterThan(before);
    });
});

test.describe('items', () => {
    test('lists the tracks with their tags and totals', async ({ api, playlists }) => {
        const playlist = await playlists.create({
            tracks: [
                { title: 'One', artist: 'The Artist', seconds: 2 },
                { title: 'Two', seconds: 3 },
            ],
        });
        const page = await api.items(playlist.id);
        expect(page.total).toBe(2);
        expect(page.offset).toBe(0);
        expect(page.revision).toBe((await api.playlist(playlist.id))!.revision);
        expect(page.items.map(item => item.index)).toEqual([0, 1]);
        expect(page.items[0].displayText).toContain('One');
        expect(page.items[0].displayText).toContain('The Artist');
        expect(page.items[0]).toMatchObject({
            duration: expect.closeTo(2, 0),
            mark: 0,
            enabled: true,
            dead: false,
            isUrl: false,
            inContainer: false,
            fileUri: playlist.files[0],
        });
        expect(page.items[0].size).toBeGreaterThan(0);
        const listed = await api.playlist(playlist.id);
        expect(listed!.duration).toBeCloseTo(5, 0);
        expect(listed!.size).toBe(page.items[0].size + page.items[1].size);
    });

    test('gives the tags in letters of any language', async ({ api, events, playlists }) => {
        test.skip(!events.abilities.utf8Info, 'the player does not take the tags of a WAV file for UTF-8');
        const playlist = await playlists.create({ tracks: [{ title: 'Один', artist: 'Артист' }] });
        const [item] = (await api.items(playlist.id)).items;
        expect(item.displayText).toContain('Один');
        expect(item.displayText).toContain('Артист');
    });

    test('a track the player skipped for want of its file is dead until it plays again', async ({
        api,
        events,
        playlists,
    }) => {
        test.skip(!events.abilities.deadState, 'the player does not mark such a track');
        const playlist = await playlists.create({ tracks: [{ seconds: 20 }, { seconds: 20 }, { seconds: 20 }] });
        const missing = playlist.files[1];
        const kept = `${missing}.kept`;
        fs.renameSync(missing, kept);
        const before = (await api.playlist(playlist.id))!.revision;
        const announced = events.next<{ playlists: { id: string; revision: number }[] }>('playlists', data =>
            data.playlists.some(p => p.id === playlist.id && p.revision > before),
        );

        await api.play(playlist.id, 1);
        await expect.poll(async () => (await api.player()).track?.index).toBe(2);
        await announced;
        expect((await api.items(playlist.id)).items.map(item => item.dead)).toEqual([false, true, false]);

        fs.renameSync(kept, missing);
        await api.play(playlist.id, 1);
        await expect.poll(async () => (await api.items(playlist.id)).items[1].dead).toBe(false);
    });

    test('reads the tags of a playlist again, marking a track whose file is gone', async ({
        api,
        events,
        playlists,
    }) => {
        const playlist = await playlists.create({ tracks: [{ title: 'One' }, { title: 'Two' }, { title: 'Three' }] });
        const route = `/playlists/${encodeURIComponent(playlist.id)}/items/reloadInfo`;
        const texts = async () => (await api.allItems(playlist.id)).map(item => item.displayText);
        const dead = async () => (await api.allItems(playlist.id)).map(item => item.dead);
        const before = (await api.playlist(playlist.id))!.revision;

        // The player does not look at a file by itself.
        writeWav(playlist.files[0], 1, { title: 'Uno' });
        const missing = playlist.files[1];
        const kept = `${missing}.kept`;
        fs.renameSync(missing, kept);
        expect((await api.post(route)).status).toBe(200);
        await expect.poll(texts).toEqual(['Test Artist - Uno', 'Test Artist - Two', 'Test Artist - Three']);
        await expect.poll(dead).toEqual([false, events.abilities.deadState, false]);
        // What was read is a change of the playlist, which the clients are told of.
        await expect.poll(async () => (await api.playlist(playlist.id))!.revision).toBeGreaterThan(before);

        fs.renameSync(kept, missing);
        expect((await api.post(route)).status).toBe(200);
        await expect.poll(dead).toEqual([false, false, false]);

        expect((await api.post('/playlists/%7Bnone%7D/items/reloadInfo')).error?.code).toBe('playlistNotFound');
    });

    test('pages and refuses pages out of bounds', async ({ api, playlists }) => {
        const playlist = await playlists.create({ tracks: 5 });
        const page = await api.items(playlist.id, '?offset=2&limit=2');
        expect(page).toMatchObject({ total: 5, offset: 2 });
        expect(page.items.map(item => item.index)).toEqual([2, 3]);
        expect((await api.items(playlist.id, '?offset=4&limit=10')).items).toHaveLength(1);
        for (const query of ['?limit=0', '?limit=501', '?offset=-1', '?limit=x'])
            expect((await api.get(`/playlists/${encode(playlist.id)}/items${query}`)).error?.code, query).toBe(
                'invalidQuery',
            );
    });

    test('searches the playlist, case-insensitively, with the totals of the matches', async ({ api, playlists }) => {
        const playlist = await playlists.create({
            tracks: [
                { title: 'Morning Song', seconds: 2 },
                { title: 'Evening', seconds: 3 },
                { title: 'Late MORNING', seconds: 4 },
            ],
        });
        const page = await api.items(playlist.id, '?search=%20morning%20');
        expect(page.total).toBe(2);
        expect(page.items.map(item => item.index)).toEqual([0, 2]);
        expect((page as PlaylistItemsPage & { duration: number }).duration).toBeCloseTo(6, 0);
        expect((await api.items(playlist.id, '?search=%20%20')).total).toBe(3);
        expect((await api.items(playlist.id, '?search=nothing-like-this')).total).toBe(0);
    });

    test('appends files, folders and URLs, and refuses bad ones', async ({ api, media, playlists }) => {
        const playlist = await playlists.create();
        media.tracks(2, { folder: 'folder' });
        expect(
            (await api.post(`/playlists/${encode(playlist.id)}/items`, { files: [`${media.dir}\\folder`] })).status,
        ).toBe(200);
        await expect.poll(() => api.playlistItemCount(playlist.id)).toBe(2);

        const url = 'http://127.0.0.1:9/rc-e2e-stream';
        expect((await api.post(`/playlists/${encode(playlist.id)}/items`, { urls: [url] })).status).toBe(200);
        await expect.poll(() => api.playlistItemCount(playlist.id)).toBe(3);
        const stream = (await api.items(playlist.id)).items[2];
        expect(stream).toMatchObject({ isUrl: true, fileUri: url });

        const route = `/playlists/${encode(playlist.id)}/items`;
        expect((await api.post(route, {})).error?.code).toBe('invalidBody');
        expect((await api.post(route, { urls: ['no-scheme'] })).error?.code).toBe('invalidBody');
        expect((await api.post(`/playlists/${encode(unknownId)}/items`, { urls: [url] })).error?.code).toBe(
            'playlistNotFound',
        );
    });

    test('marks items with stars, one and many', async ({ api, playlists }) => {
        const playlist = await playlists.create({ tracks: 3 });
        const marks = async () => (await api.items(playlist.id)).items.map(item => item.mark);
        const part = (selection: object) => ({ playlists: [{ playlistId: playlist.id, ...selection }] });
        expect((await api.post('/items/mark', { ...part({ indexes: [1] }), mark: 4 })).status).toBe(200);
        await expect.poll(marks).toEqual([0, 4, 0]);
        expect((await api.items(playlist.id)).items[1].displayingMark).toBe(4);
        // Each mark changes the playlist: those given one after another go without a revision.
        expect((await api.post('/items/mark', { ...part({ indexes: [1] }), mark: 2 })).status).toBe(200);
        expect((await api.post('/items/mark', { ...part({ indexes: [1] }), mark: 0 })).status).toBe(200);
        await expect.poll(marks).toEqual([0, 0, 0]);
        expect((await api.post('/items/mark', { ...part({ ranges: [[1, 2]] }), mark: 5 })).status).toBe(200);
        await expect.poll(marks).toEqual([0, 5, 5]);

        expect((await api.post('/items/mark', { ...part({ indexes: [1] }), mark: 6 })).error?.code).toBe('invalidBody');
        expect((await api.post('/items/mark', part({ indexes: [1] }))).error?.code).toBe('invalidBody');
        expect((await api.post('/items/mark', { ...part({ indexes: [9] }), mark: 1 })).error?.code).toBe(
            'itemNotFound',
        );
        const revision = (await api.playlist(playlist.id))!.revision;
        expect(
            (await api.post('/items/mark', { ...part({ indexes: [0], revision: revision + 100 }), mark: 1 })).error
                ?.code,
        ).toBe('playlistChanged');
        expect(await marks()).toEqual([0, 5, 5]);
    });

    test('switches items out of playback, one and many', async ({ api, playlists }) => {
        const playlist = await playlists.create({
            tracks: [{ folder: 'Album A' }, { folder: 'Album A' }, { folder: 'Album B' }],
        });
        expect((await api.playlist(playlist.id))!.view.showSwitches).toBe(true);
        const enabled = async () => (await api.items(playlist.id)).items.map(item => item.enabled);
        const enabledCounts = async () => (await api.groups(playlist.id)).groups.map(group => group.enabledCount);
        const part = (selection: object) => ({ playlists: [{ playlistId: playlist.id, ...selection }] });

        expect((await api.post('/items/enabled', { ...part({ indexes: [1] }), enabled: false })).status).toBe(200);
        await expect.poll(enabled).toEqual([true, false, true]);
        expect(await enabledCounts()).toEqual([1, 1]);
        // Album A is the first two positions.
        expect((await api.post('/items/enabled', { ...part({ ranges: [[0, 1]] }), enabled: false })).status).toBe(200);
        await expect.poll(enabled).toEqual([false, false, true]);
        expect(await enabledCounts()).toEqual([0, 1]);
        expect((await api.post('/items/enabled', { ...part({ indexes: [0, 2] }), enabled: true })).status).toBe(200);
        await expect.poll(enabled).toEqual([true, false, true]);

        expect((await api.post('/items/enabled', part({ indexes: [0] }))).error?.code).toBe('invalidBody');
        expect((await api.post('/items/enabled', { ...part({ indexes: [9] }), enabled: true })).error?.code).toBe(
            'itemNotFound',
        );
        const revision = (await api.playlist(playlist.id))!.revision;
        expect(
            (await api.post('/items/enabled', { ...part({ indexes: [0], revision: revision + 100 }), enabled: false }))
                .error?.code,
        ).toBe('playlistChanged');
    });

    test('details the chosen items with their tags', async ({ api, playlists }) => {
        const playlist = await playlists.create({
            tracks: [
                { title: 'First', artist: 'Artist A', album: 'Album A', genre: 'Rock', folder: 'Folder A' },
                { title: 'Second' },
            ],
        });
        const route = '/items/details';
        const revision = (await api.playlist(playlist.id))!.revision;
        const part = (selection: object) => ({ playlists: [{ playlistId: playlist.id, ...selection }] });
        const details = await api.post<ItemDetailsResponse>(route, part({ indexes: [0] }));
        expect(details.status).toBe(200);
        expect(details.body!.items).toHaveLength(1);
        expect(details.body!.items[0]).toMatchObject({
            playlistId: playlist.id,
            revision,
            index: 0,
            artist: 'Artist A',
            album: 'Album A',
            genre: 'Rock',
            folder: 'Folder A',
            fileUri: playlist.files[0],
        });

        const all = await api.post<ItemDetailsResponse>(route, part({ ranges: [[0, 1]] }));
        expect(all.body!.items).toHaveLength(2);
        expect((await api.post(route, part({ indexes: [5] }))).error?.code).toBe('itemNotFound');
        expect((await api.post(route, part({ indexes: [0], revision: revision + 100 }))).error?.code).toBe(
            'playlistChanged',
        );
    });

    test('describes a track by its file: tags, stream, statistics', async ({ api, events, playlists }) => {
        const { id3InWav } = events.abilities;
        const playlist = await playlists.create({
            tracks: [
                {
                    title: 'Described',
                    artist: 'An Artist',
                    albumArtist: 'The Band',
                    year: '1999',
                    trackNumber: '3',
                    lyricist: 'A Poet',
                    seconds: 2,
                },
            ],
        });
        const route = (uri: string) => `/playlists/${encode(playlist.id)}/items/info?uri=${encode(uri)}`;
        const described = await api.get<TrackInfo>(route(playlist.files[0]));
        expect(described.status).toBe(200);
        expect(described.body).toMatchObject({
            playlistId: playlist.id,
            index: 0,
            fileUri: playlist.files[0],
            fileName: path.basename(playlist.files[0]),
            isUrl: false,
            inContainer: false,
            title: 'Described',
            artist: 'An Artist',
            album: 'Test Album',
            genre: 'Test Genre',
            // These are in the ID3 tag alone.
            albumArtist: id3InWav ? 'The Band' : '',
            year: id3InWav ? '1999' : '',
            trackNumber: id3InWav ? '3' : '',
            lyricist: id3InWav ? 'A Poet' : '',
            format: 'WAVE (PCM)',
            sampleRate: 22050,
            bitDepth: 16,
            channels: 1,
            playCount: 0,
            lastPlayed: null,
        });
        expect(described.body!.duration).toBeCloseTo(2, 1);
        expect(described.body!.size).toBeGreaterThan(0);
        expect(described.body!.revision).toBe((await api.playlist(playlist.id))!.revision);

        expect((await api.get(route('C:\\no\\such\\file.wav'))).error?.code).toBe('itemNotFound');
        expect((await api.get(`/playlists/${encode(playlist.id)}/items/info`)).error?.code).toBe('invalidQuery');
        expect((await api.get(`/playlists/${encode(unknownId)}/items/info?uri=x`)).error?.code).toBe(
            'playlistNotFound',
        );
    });

    test('gives the lyrics of a file beside the track, or none', async ({ api, playlists }) => {
        const playlist = await playlists.create({ tracks: [{ title: 'Synced', lrc }, { title: 'Silent' }] });
        const route = (uri: string) => `/playlists/${encode(playlist.id)}/items/lyrics?uri=${encode(uri)}`;
        const synced = await api.get<Lyrics>(route(playlist.files[0]));
        expect(synced.status).toBe(200);
        expect(synced.body).toEqual({
            type: 'synced',
            lines: [
                { time: 1.5, text: 'First line' },
                { time: 3, text: 'Second line' },
            ],
        });
        expect((await api.get<Lyrics>(route(playlist.files[1]))).body).toEqual({ type: 'none', lines: [] });

        expect((await api.get(route('C:\\no\\such\\file.wav'))).error?.code).toBe('itemNotFound');
        expect((await api.get(`/playlists/${encode(playlist.id)}/items/lyrics`)).error?.code).toBe('invalidQuery');
        expect((await api.get(`/playlists/${encode(unknownId)}/items/lyrics?uri=x`)).error?.code).toBe(
            'playlistNotFound',
        );
    });

    test('gives the lyrics of the tag, synced or plain, before a file beside the track, and the comment last', async ({
        api,
        events,
        playlists,
    }) => {
        test.skip(!events.abilities.id3InWav, 'the player reads no ID3 tag in a WAV file');
        const playlist = await playlists.create({
            tracks: [
                { title: 'Plain', lyrics: 'One\nTwo\n\n' },
                // What AIMP's tag editor writes for pasted LRC: plain and synced frames.
                {
                    title: 'Synced tag',
                    lyrics: 'Tag one\nTag two',
                    syncedLyrics: [
                        [2, 'Tag one'],
                        [4.25, 'Tag two'],
                    ],
                },
                { title: 'Tag and file', lyrics: 'From the tag', lrc },
                // The comment stands in for lyrics only where there are none at all.
                { title: 'Comment only', comment: 'Just a comment' },
                { title: 'Comment and file', comment: 'Just a comment', lrc },
            ],
        });
        const route = (uri: string) => `/playlists/${encode(playlist.id)}/items/lyrics?uri=${encode(uri)}`;
        expect((await api.get<Lyrics>(route(playlist.files[0]))).body).toEqual({
            type: 'unsynced',
            lines: [{ text: 'One' }, { text: 'Two' }],
        });
        expect((await api.get<Lyrics>(route(playlist.files[1]))).body).toEqual(
            events.abilities.syncedLyricsTag
                ? {
                      type: 'synced',
                      lines: [
                          { time: 2, text: 'Tag one' },
                          { time: 4.25, text: 'Tag two' },
                      ],
                  }
                : { type: 'unsynced', lines: [{ text: 'Tag one' }, { text: 'Tag two' }] },
        );
        // The tag outweighs the file beside the track, as in the player.
        expect((await api.get<Lyrics>(route(playlist.files[2]))).body).toEqual({
            type: 'unsynced',
            lines: [{ text: 'From the tag' }],
        });
        expect((await api.get<Lyrics>(route(playlist.files[3]))).body).toEqual({
            type: 'unsynced',
            lines: [{ text: 'Just a comment' }],
        });
        expect((await api.get<Lyrics>(route(playlist.files[4]))).body).toMatchObject({ type: 'synced' });
    });

    test('sends the file of a track, the audio a CUE part is cut from, and no file for a stream', async ({
        api,
        media,
        playlists,
    }) => {
        const sheet = media.cue(['Part one', 'Part two']);
        const name = 'Трек один.wav';
        const playlist = await playlists.create({
            tracks: [{ title: 'One', name }, { title: 'Gone' }],
            files: [sheet],
            expectItems: 4,
        });
        const items = `/playlists/${encode(playlist.id)}/items`;
        await api.post(items, { urls: [unreachableStreamUrl] });
        await expect.poll(() => api.playlistItemCount(playlist.id)).toBe(5);
        const route = (uri: string) => `${items}/file?uri=${encode(uri)}`;
        const download = (uri: string, headers?: Record<string, string>) =>
            api.context.get(`/api/v1${route(uri)}`, { headers });

        const file = await download(playlist.files[0]);
        expect(file.status()).toBe(200);
        expect(file.headers()['content-type']).toBe('audio/wav');
        expect(file.headers()['content-disposition']).toBe(
            `attachment; filename="____ ____.wav"; filename*=UTF-8''${encode(name)}`,
        );
        expect((await file.body()).equals(fs.readFileSync(playlist.files[0]))).toBe(true);
        // A download the browser resumes asks for the rest.
        const rest = await download(playlist.files[0], { Range: 'bytes=100-' });
        expect(rest.status()).toBe(206);
        expect((await rest.body()).equals(fs.readFileSync(playlist.files[0]).subarray(100))).toBe(true);
        // It names the version it has, and gets the whole file of another: one written over with as many bytes
        // and its time of writing set back is another.
        const track = playlist.files[0];
        const writtenAt = new Date(Math.floor(fs.statSync(track).mtimeMs / 1000) * 1000);
        fs.utimesSync(track, writtenAt, writtenAt);
        const version = (await download(track)).headers()['etag'];
        expect(version).toMatch(/^"[0-9a-f]+-[0-9a-f]+-[0-9a-f]+"$/);
        const same = await download(track, { Range: 'bytes=100-', 'If-Range': version });
        expect(same.status()).toBe(206);
        expect(same.headers()['etag']).toBe(version);
        const bytes = fs.readFileSync(track);
        bytes[bytes.length - 1] ^= 1;
        fs.writeFileSync(track, bytes);
        fs.utimesSync(track, writtenAt, writtenAt);
        const changed = await download(track, { Range: 'bytes=100-', 'If-Range': version });
        expect(changed.status()).toBe(200);
        expect(changed.headers()['etag']).not.toBe(version);
        expect((await changed.body()).equals(bytes)).toBe(true);
        expect((await download(track, { Range: 'bytes=100-', 'If-Range': '"0-0-0"' })).status()).toBe(200);
        // The app asks for the rest of a file it has all of: a range past the end is refused under the tag of the file
        // as it is, and a file that is another by now is sent whole.
        const current = changed.headers()['etag'];
        const past = (named: string) => download(track, { Range: `bytes=${bytes.length}-`, 'If-Range': named });
        const unchanged = await past(current);
        expect(unchanged.status()).toBe(416);
        expect(unchanged.headers()['etag']).toBe(current);
        const other = await past(version);
        expect(other.status()).toBe(200);
        expect(other.headers()['etag']).toBe(current);
        expect((await other.body()).equals(bytes)).toBe(true);

        const listed = (await api.items(playlist.id)).items;
        const part = listed.find(item => item.inContainer)!;
        const album = await download(part.fileUri);
        expect(album.status()).toBe(200);
        expect(album.headers()['content-disposition']).toContain('filename="album.wav"');
        expect((await album.body()).equals(fs.readFileSync(path.join(path.dirname(sheet), 'album.wav')))).toBe(true);

        const stream = listed.find(item => item.isUrl)!;
        expect((await api.get(route(stream.fileUri))).error?.code).toBe('fileNotFound');
        fs.rmSync(playlist.files[1]);
        expect((await api.get(route(playlist.files[1]))).error?.code).toBe('fileNotFound');

        expect((await api.get(route('C:\\no\\such\\file.wav'))).error?.code).toBe('itemNotFound');
        expect((await api.get(`${items}/file`)).error?.code).toBe('invalidQuery');
        expect((await api.get(`/playlists/${encode(unknownId)}/items/file?uri=x`)).error?.code).toBe(
            'playlistNotFound',
        );
    });

    test('locates remembered files in their own playlists only', async ({ api, playlists }) => {
        const first = await playlists.create({ name: 'rc-e2e locate one', tracks: 3 });
        const second = await playlists.create({ name: 'rc-e2e locate two', tracks: 1 });
        const located = await api.post<LocateResponse>('/playlists/locate', {
            items: [
                { fileUri: first.files[2], playlistId: first.id },
                { fileUri: first.files[0], playlistId: second.id },
                { fileUri: 'C:\\no\\such\\file.wav', playlistId: first.id },
            ],
        });
        expect(located.status).toBe(200);
        expect(located.body!.found).toHaveLength(1);
        expect(located.body!.found[0]).toMatchObject({ fileUri: first.files[2], playlistId: first.id, index: 2 });
        expect((await api.post('/playlists/locate', { items: 'x' })).error?.code).toBe('invalidBody');
    });
});

test.describe('order', () => {
    // The player's own sort by title leaves generated WAV files as they are, so the
    // orders by a field are checked by duration, file name and template.
    test('sorts by a field, descending, by a template and back', async ({ api, playlists }) => {
        const playlist = await playlists.create({
            tracks: [
                { title: 'Bravo', seconds: 3 },
                { title: 'Charlie', seconds: 4 },
                { title: 'Alpha', seconds: 2 },
            ],
        });
        const route = `/playlists/${encode(playlist.id)}/sort`;
        const titles = async () =>
            (await api.items(playlist.id)).items.map(item => item.displayText.replace(/^.* - /, ''));

        expect((await api.post(route, { by: 'duration' })).status).toBe(200);
        await expect.poll(titles).toEqual(['Alpha', 'Bravo', 'Charlie']);
        expect((await api.post(route, { by: 'fileName', descending: true })).status).toBe(200);
        await expect.poll(titles).toEqual(['Alpha', 'Charlie', 'Bravo']);
        expect((await api.post(route, { by: 'inverse' })).status).toBe(200);
        await expect.poll(titles).toEqual(['Bravo', 'Charlie', 'Alpha']);
        expect((await api.post(route, { by: 'template', template: '%Title', descending: true })).status).toBe(200);
        await expect.poll(titles).toEqual(['Charlie', 'Bravo', 'Alpha']);

        expect((await api.post(route, { by: 'nonsense' })).error?.code).toBe('invalidBody');
        expect((await api.post(route, { by: 'template' })).error?.code).toBe('invalidBody');
        const revision = (await api.playlist(playlist.id))!.revision;
        expect((await api.post(route, { by: 'title', revision: revision + 100 })).error?.code).toBe('playlistChanged');
    });

    test('shuffles the items, and the groups where the player can', async ({ api, events, playlists }) => {
        const playlist = await playlists.create({
            tracks: [{ folder: 'Album A' }, { folder: 'Album A' }, { folder: 'Album B' }],
        });
        const route = `/playlists/${encode(playlist.id)}/sort`;
        expect((await api.post(route, { by: 'random' })).status).toBe(200);
        for (const by of ['randomGroups', 'randomGroupItems', 'randomAll']) {
            const response = await api.post(route, { by });
            if (events.abilities.features.groupShuffle) expect(response.status, by).toBe(200);
            else expect(response.error?.code, by).toBe('playlistUpdateFailed');
        }
        const files = (await api.items(playlist.id)).items.map(item => item.fileUri);
        expect(files.sort()).toEqual([...playlist.files].sort());
    });

    test('moves items to a target in the resulting playlist', async ({ api, playlists }) => {
        const playlist = await playlists.create({ tracks: 5 });
        const route = `/playlists/${encode(playlist.id)}/items/move`;
        const order = async () =>
            (await api.items(playlist.id)).items.map(item => playlist.files.indexOf(item.fileUri));

        expect((await api.post(route, { indexes: [3, 0], target: 2 })).status).toBe(200);
        await expect.poll(order).toEqual([1, 2, 0, 3, 4]);
        expect((await api.post(route, { indexes: [4], target: 0 })).status).toBe(200);
        await expect.poll(order).toEqual([4, 1, 2, 0, 3]);

        expect((await api.post(route, { indexes: [9], target: 0 })).error?.code).toBe('itemNotFound');
        expect((await api.post(route, { indexes: [0] })).error?.code).toBe('invalidBody');
    });
});

test.describe('groups', () => {
    test('lists the folders as groups and collapses them', async ({ api, playlists }) => {
        const playlist = await playlists.create({
            tracks: [
                { folder: 'Album A', seconds: 2 },
                { folder: 'Album A', seconds: 2 },
                { folder: 'Album B', seconds: 3 },
            ],
        });
        const groups = await api.groups(playlist.id);
        expect(groups.groups.map(group => [group.name, group.count, group.firstPosition])).toEqual([
            ['Album A', 2, 0],
            ['Album B', 1, 2],
        ]);
        expect(groups.groups[0].duration).toBeCloseTo(4, 0);

        const route = `/playlists/${encode(playlist.id)}/groups`;
        expect((await api.patch(`${route}/1`, { expanded: false })).status).toBe(200);
        await expect
            .poll(async () => (await api.groups(playlist.id)).groups.map(g => g.expanded))
            .toEqual([true, false]);
        expect((await api.patch(route, { expanded: false })).status).toBe(200);
        await expect
            .poll(async () => (await api.groups(playlist.id)).groups.map(g => g.expanded))
            .toEqual([false, false]);
        expect((await api.patch(route, { expanded: true })).status).toBe(200);
        await expect
            .poll(async () => (await api.groups(playlist.id)).groups.map(g => g.expanded))
            .toEqual([true, true]);

        expect((await api.patch(`${route}/7`, { expanded: false })).error?.code).toBe('groupNotFound');
        expect((await api.patch(`${route}/0`, {})).error?.code).toBe('invalidBody');
        const revision = (await api.playlist(playlist.id))!.revision;
        expect((await api.patch(`${route}/0`, { expanded: false, revision: revision + 100 })).error?.code).toBe(
            'playlistChanged',
        );
    });

    test('describes the matches of a search only', async ({ api, playlists }) => {
        const playlist = await playlists.create({
            tracks: [
                { title: 'Keep one', folder: 'Album A' },
                { title: 'Skip', folder: 'Album A' },
                { title: 'Skip too', folder: 'Album B' },
                { title: 'Keep two', folder: 'Album C' },
            ],
        });
        const groups = await api.groups(playlist.id, '?search=keep');
        expect(groups.groups.map(group => [group.index, group.name, group.count, group.firstPosition])).toEqual([
            [0, 'Album A', 1, 0],
            [2, 'Album C', 1, 1],
        ]);
    });
});

test.describe('settings', () => {
    const tracks = [
        { title: 'One', artist: 'Xavier', folder: 'Album A' },
        { title: 'Two', artist: 'Yvonne', folder: 'Album A' },
        { title: 'Three', artist: 'Xavier', folder: 'Album B' },
    ];

    test("makes the view the playlist's own, whole, and hands it back", async ({ api, playlists }) => {
        const playlist = await playlists.create({ tracks: 2 });
        const route = `/playlists/${encode(playlist.id)}`;
        const general = (await api.playlist(playlist.id))!.view;
        const own = {
            ...general,
            own: true,
            showDuration: !general.showDuration,
            showMarks: !general.showMarks,
            showExpandButtons: !general.showExpandButtons,
        };
        expect((await api.patch(route, { view: own })).status).toBe(200);
        await expect.poll(async () => (await api.playlist(playlist.id))!.view).toEqual(own);

        expect((await api.patch(route, { view: { own: false } })).status).toBe(200);
        await expect.poll(async () => (await api.playlist(playlist.id))!.view).toEqual(general);

        // The player keeps what the playlist was given and would bring it back: a
        // group that is to be the playlist's own comes whole.
        expect((await api.patch(route, { view: { own: true, showDuration: false } })).error?.code).toBe('invalidBody');
        expect((await api.patch(route, { view: 5 })).error?.code).toBe('invalidBody');
        expect((await api.patch(route, {})).error?.code).toBe('invalidBody');
        expect((await api.patch(`/playlists/${encode(unknownId)}`, { view: { own: false } })).error?.code).toBe(
            'playlistNotFound',
        );
    });

    test('keeps the thumbnails apart from the second line, or refuses to where the player has no setting', async ({
        api,
        events,
        playlists,
    }) => {
        const playlist = await playlists.create({ tracks: 1 });
        const route = `/playlists/${encode(playlist.id)}`;
        const general = (await api.playlist(playlist.id))!.view;
        const viewNow = async () => (await api.playlist(playlist.id))!.view;
        for (const showSecondLine of [false, true]) {
            for (const showThumbnails of [true, false]) {
                const own = { ...general, own: true, showSecondLine, showThumbnails };
                const before = await viewNow();
                const response = await api.patch(route, { view: own });
                if (events.abilities.features.thumbnailsSetting || showThumbnails === showSecondLine) {
                    expect(response.status).toBe(200);
                    await expect.poll(viewNow).toEqual(own);
                } else {
                    expect(response.error?.code).toBe('playlistUpdateFailed');
                    expect(await viewNow()).toEqual(before);
                }
            }
        }
    });

    test('groups by a template of its own, not at all, and by the general one again', async ({ api, playlists }) => {
        const playlist = await playlists.create({ tracks });
        const route = `/playlists/${encode(playlist.id)}`;
        const groupNames = async () => (await api.groups(playlist.id)).groups.map(group => group.name);
        expect(await groupNames()).toEqual(['Album A', 'Album B']);

        const own = { own: true, enabled: true, template: '%Artist', autoMerge: false, autoCollapse: false };
        expect((await api.patch(route, { grouping: own })).status).toBe(200);
        await expect.poll(groupNames).toEqual(['Xavier', 'Yvonne', 'Xavier']);
        expect((await api.playlist(playlist.id))!.grouping).toEqual(own);

        expect((await api.patch(route, { grouping: { ...own, enabled: false } })).status).toBe(200);
        await expect.poll(groupNames).toEqual([]);

        expect((await api.patch(route, { grouping: { own: false } })).status).toBe(200);
        await expect.poll(groupNames).toEqual(['Album A', 'Album B']);
        expect((await api.playlist(playlist.id))!.grouping.own).toBe(false);
        expect((await api.patch(route, { grouping: { own: true, enabled: true } })).error?.code).toBe('invalidBody');
    });

    test('folds the groups not in use by a setting of the playlist, or refuses to where the player has none', async ({
        api,
        events,
        playlists,
    }) => {
        const playlist = await playlists.create({ tracks });
        const route = `/playlists/${encode(playlist.id)}`;
        const general = (await api.playlist(playlist.id))!.grouping;
        const own = { ...general, own: true, autoCollapse: true };
        if (!events.abilities.features.groupAutoCollapse) {
            const before = await api.playlist(playlist.id);
            const refused = await api.patch(route, { name: 'rc-e2e refused', grouping: own });
            expect(refused.error?.code).toBe('playlistUpdateFailed');
            expect(await api.playlist(playlist.id)).toEqual(before);
            return;
        }
        expect((await api.patch(route, { grouping: own })).status).toBe(200);
        await expect.poll(async () => (await api.playlist(playlist.id))!.grouping).toEqual(own);

        expect((await api.patch(route, { grouping: { ...own, autoCollapse: false } })).status).toBe(200);
        await expect.poll(async () => (await api.playlist(playlist.id))!.grouping.autoCollapse).toBe(false);
        expect((await api.patch(route, { grouping: { ...own, autoCollapse: undefined } })).error?.code).toBe(
            'invalidBody',
        );
        expect((await api.patch(route, { grouping: { own: false } })).status).toBe(200);
        await expect.poll(async () => (await api.playlist(playlist.id))!.grouping).toEqual(general);
    });

    test('gives a playlist a tempo of its own, which the one that plays takes at once', async ({
        api,
        events,
        playlists,
    }) => {
        test.skip(!events.abilities.features.playlistTempo, 'the player takes no tempo of a playlist');
        await api.resetEffects();
        const playlist = await playlists.create({ tracks });
        const other = await playlists.create({ name: 'rc-e2e other tempo', tracks: 1 });
        const route = `/playlists/${encode(playlist.id)}`;
        const tempoOf = async (id: string) => (await api.playlist(id))!.playback.tempo;
        const playerTempo = async () => (await api.effects()).tempo;
        expect(await tempoOf(playlist.id)).toBeNull();

        const before = (await api.playlist(playlist.id))!.revision;
        expect((await api.patch(route, { playback: { tempo: 1.5 } })).status).toBe(200);
        await expect.poll(() => tempoOf(playlist.id)).toBe(1.5);
        await expect.poll(async () => (await api.playlist(playlist.id))!.revision).toBeGreaterThan(before);
        expect(await tempoOf(other.id)).toBeNull();
        // Nothing plays, so the player's own tempo is as it was.
        expect(await playerTempo()).toBe(1);

        for (const playback of [{ tempo: 0.4 }, { tempo: 3.1 }, { tempo: '1' }, {}, { shuffle: 1 }])
            expect((await api.patch(route, { playback })).error?.code).toBe('invalidBody');

        // The player plays a playlist by its tempo, and one without at the recorded tempo. Slowly here,
        // so that the short tracks last.
        const play = async (id: string) => {
            await api.play(id, 0);
            await expect.poll(async () => (await api.player()).track?.playlistId).toBe(id);
        };
        try {
            expect((await api.patch(route, { playback: { tempo: 0.75 } })).status).toBe(200);
            await play(playlist.id);
            await expect.poll(playerTempo).toBe(0.75);
            expect((await api.patch(route, { playback: { tempo: 0.5 } })).status).toBe(200);
            await expect.poll(playerTempo).toBe(0.5);
            await expect.poll(() => tempoOf(playlist.id)).toBe(0.5);
            await play(other.id);
            await expect.poll(playerTempo).toBe(1);

            // Taken away from the playlist that plays, the tempo is the recorded one at once.
            await play(playlist.id);
            await expect.poll(playerTempo).toBe(0.5);
            expect((await api.patch(route, { playback: { tempo: null } })).status).toBe(200);
            await expect.poll(() => tempoOf(playlist.id)).toBeNull();
            await expect.poll(playerTempo).toBe(1);
        } finally {
            await api.resetEffects();
        }
    });

    test('writes the lines of the rows by templates of its own, with a new name in the same request', async ({
        api,
        playlists,
    }) => {
        const playlist = await playlists.create({ tracks });
        const route = `/playlists/${encode(playlist.id)}`;
        const general = (await api.playlist(playlist.id))!.formatting;
        const lines = async () => (await api.items(playlist.id)).items.map(item => [item.displayText, item.secondLine]);

        const own = { own: true, line1: '%Title!', line2: '%Artist' };
        expect((await api.patch(route, { name: 'rc-e2e formatted', formatting: own })).status).toBe(200);
        await expect.poll(lines).toEqual([
            ['One!', 'Xavier'],
            ['Two!', 'Yvonne'],
            ['Three!', 'Xavier'],
        ]);
        expect(await api.playlist(playlist.id)).toMatchObject({ name: 'rc-e2e formatted', formatting: own });

        expect((await api.patch(route, { formatting: { own: false } })).status).toBe(200);
        await expect.poll(async () => (await api.playlist(playlist.id))!.formatting).toEqual(general);
        await expect.poll(async () => (await lines())[0][0]).toBe('Xavier - One');
    });

    // The clients count the seconds of a length this way themselves.
    test('the player shows a length in seconds rounded up', async ({ api, playlists }) => {
        const lengths = [2, 2.02, 2.3, 2.5, 2.999, 3, 59.2, 60, 60.1];
        const { id } = await playlists.create({ tracks: lengths.map(seconds => ({ seconds })) });
        const shown = await api.post<PlaylistPreview>(`/playlists/${encode(id)}/preview`, {
            formatting: { line2: '%Duration' },
            limit: lengths.length,
        });
        expect(shown.body!.items.map(item => item.secondLine)).toEqual(
            lengths
                .map(Math.ceil)
                .map(seconds => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`),
        );
    });

    test('previews templates on the first items, with nothing changed', async ({ api, playlists }) => {
        const playlist = await playlists.create({ tracks });
        const route = `/playlists/${encode(playlist.id)}/preview`;
        const before = await api.playlist(playlist.id);

        const tried = await api.post<PlaylistPreview>(route, {
            grouping: { template: '%Artist' },
            formatting: { line1: '%Title?', line2: '%FileFormat' },
            limit: 2,
        });
        expect(tried.body!.items).toEqual([
            { group: 'Xavier', displayText: 'One?', secondLine: 'WAV', duration: expect.any(Number) },
            { group: 'Yvonne', displayText: 'Two?', secondLine: 'WAV', duration: expect.any(Number) },
        ]);
        expect(tried.body!.items[0].duration).toBeGreaterThan(0);
        // What is left out is as the playlist shows it: a folder group by the folder's name.
        const own = await api.post<PlaylistPreview>(route, { formatting: { line2: '%Title' }, limit: 3 });
        expect(own.body!.items.map(item => [item.group, item.displayText, item.secondLine])).toEqual([
            ['Album A', 'Xavier - One', 'One'],
            ['Album A', 'Yvonne - Two', 'Two'],
            ['Album B', 'Xavier - Three', 'Three'],
        ]);
        // The player has no error for a template: it comes back as written.
        const broken = await api.post<PlaylistPreview>(route, { formatting: { line1: '%IF(%Artist' }, limit: 1 });
        expect(broken.body!.items[0].displayText).toBe('%IF(%Artist');

        expect(await api.playlist(playlist.id)).toEqual(before);
        expect((await api.post(route, { formatting: 5 })).error?.code).toBe('invalidBody');
        expect((await api.post(`/playlists/${encode(unknownId)}/preview`, {})).error?.code).toBe('playlistNotFound');
    });

    test('fills the preview of a playlist that has too few tracks with ones made up for it', async ({
        api,
        playlists,
    }) => {
        const templates = {
            grouping: { template: '%Album' },
            formatting: { line1: '%Artist - %Title', line2: '%FileFormat' },
            limit: 2,
        };
        const empty = await playlists.create({ name: 'rc-e2e empty', tracks: 0 });
        const none = await api.post<PlaylistPreview>(`/playlists/${encode(empty.id)}/preview`, templates);
        expect(none.body!.items.map(item => [item.group, item.displayText, item.secondLine])).toEqual([
            ['Album', 'Artist - Title 1', 'MP3'],
            ['Album', 'Artist - Title 2', 'MP3'],
        ]);
        expect((await api.playlist(empty.id))!.itemCount).toBe(0);

        const single = await playlists.create({ name: 'rc-e2e single', tracks: [{ title: 'Only', artist: 'Xavier' }] });
        const one = await api.post<PlaylistPreview>(`/playlists/${encode(single.id)}/preview`, templates);
        expect(one.body!.items.map(item => item.displayText)).toEqual(['Xavier - Only', 'Artist - Title 2']);
    });

    test('has no shuffle of a playlist while the player has one for all, and no tempo the player takes none of', async ({
        api,
        events,
        playlists,
    }) => {
        const playlist = await playlists.create({ tracks: 1 });
        const refused = async (playback: object) =>
            (await api.patch(`/playlists/${encode(playlist.id)}`, { playback })).error?.code;
        expect((await api.playlist(playlist.id))!.playback).toEqual({ shuffle: null, tempo: null });
        expect(await refused({ shuffle: true })).toBe('playlistUpdateFailed');
        // A refused request leaves the name as well.
        const renamed = { name: 'rc-e2e refused', playback: { shuffle: true } };
        expect((await api.patch(`/playlists/${encode(playlist.id)}`, renamed)).error?.code).toBe(
            'playlistUpdateFailed',
        );
        expect((await api.playlist(playlist.id))!.name).toBe(playlist.name);
        if (!events.abilities.features.playlistTempo) {
            expect(await refused({ tempo: 1.5 })).toBe('playlistUpdateFailed');
            expect(await refused({ tempo: null })).toBe('playlistUpdateFailed');
        }
    });
});

test.describe('with a playback mode of its own in each playlist', () => {
    withPluginSettings({}, { ownPlaybackModes: true });

    test('sets the shuffle of a playlist that does not play, where the player tells one', async ({
        api,
        events,
        playlists,
    }) => {
        const first = await playlists.create({ name: 'rc-e2e shuffled', tracks: 2 });
        const shuffleOf = async (id: string) => (await api.playlist(id))!.playback.shuffle;
        if (!events.abilities.playlistShuffle) {
            // The player keeps one for each playlist and does not tell it.
            expect(await shuffleOf(first.id)).toBeNull();
            expect(
                (await api.patch(`/playlists/${encode(first.id)}`, { playback: { shuffle: true } })).error?.code,
            ).toBe('playlistUpdateFailed');
            return;
        }
        const second = await playlists.create({ name: 'rc-e2e straight', tracks: 2 });
        const playerShuffle = async () => (await api.player()).shuffle;
        const setShuffle = async (id: string, shuffle: boolean) =>
            expect((await api.patch(`/playlists/${encode(id)}`, { playback: { shuffle } })).status).toBe(200);

        const revision = async (id: string) => (await api.playlist(id))!.revision;
        const before = await revision(first.id);
        await setShuffle(first.id, true);
        // The player tells of the change, though the playlist does not play.
        await expect.poll(() => revision(first.id)).toBeGreaterThan(before);
        await expect.poll(() => shuffleOf(first.id)).toBe(true);
        expect(await shuffleOf(second.id)).toBe(false);

        // The player's own switch is that of the playlist it plays.
        await api.play(second.id, 0);
        await expect.poll(playerShuffle).toBe(false);
        await api.play(first.id, 0);
        await expect.poll(playerShuffle).toBe(true);
        // And the player's switch changes the shuffle of that playlist alone.
        await setShuffle(second.id, true);
        const playing = await revision(first.id);
        await api.setPlayer({ shuffle: false });
        await expect.poll(() => shuffleOf(first.id)).toBe(false);
        await expect.poll(() => revision(first.id)).toBeGreaterThan(playing);
        expect(await shuffleOf(second.id)).toBe(true);
    });
});
