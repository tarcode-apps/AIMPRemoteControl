import type { Page } from '@playwright/test';
import { allPermissions, noPermissions, type SeededSession } from '@plugin-tests/lib/aimp';
import type { Api } from '@plugin-tests/lib/api';
import fs from 'node:fs';
import os from 'node:os';
import { expect, test, withPluginSettings } from './fixtures';
import type { App } from './pages/app';
import type { ListScreen } from './pages/list-screen';
import type { PlayerPanel } from './pages/player-panel';
import { PlaylistScreen } from './pages/playlist-screen';
import { TrackInfoScreen } from './pages/track-info-screen';
import { t } from './strings';

// The Android app shows the client in a web view and gives the page a bridge,
// `window.aimpRemoteControlApp` (docs/android-bridge.md). Here a stand-in takes the
// app's place: it answers the client's greeting with what the app can do and keeps
// what it is told. A request for the API it makes as the app does, by itself, and
// marks as its own. A download it looks at as the app does and answers that it saves
// the file, or that the user did not let it where the test sets `appDenies`. Of
// events and of the connection it says what a test has it say; what the app tells
// right after the greeting, a test sets with `appTellsAtHello`, and where it sets
// `appGreetsWhenAsked` the greeting is answered only as it calls `appGreets`. With
// `appToken` it asks as the device of that session, as the app does once let in.
// `player` is what the app's list of players shows the player by, which an older
// app does not tell.
async function standInForApp(page: Page, features: string[], player?: { icon: string }) {
    const greeting = { type: 'hello', features, player };
    await page.addInitScript(greeting => {
        const told: string[] = [];
        const tell = (message: object) => window.aimpRemoteControlApp?.onmessage?.({ data: JSON.stringify(message) });
        // As the app does, not within the client's own call.
        const answer = (message: object) => setTimeout(() => tell(message));

        const token = (window as unknown as { appToken?: string }).appToken;
        const byApp = { 'X-By-App': '1', ...(token && { Authorization: `Bearer ${token}` }) };

        async function ask(request: { id: number; method: string; path: string; body?: string; file?: boolean }) {
            const response = await fetch(request.path, {
                method: request.method,
                body: request.body,
                headers: { ...byApp, ...(request.body !== undefined && { 'Content-Type': 'application/json' }) },
            });
            const { pathname, search } = new URL(response.url);
            const answered = {
                type: 'response',
                id: request.id,
                status: response.status,
                contentType: response.headers.get('Content-Type'),
                url: pathname + search,
            };
            if (!request.file) return { ...answered, body: await response.text() };
            let binary = '';
            for (const byte of new Uint8Array(await response.arrayBuffer())) binary += String.fromCharCode(byte);
            return { ...answered, base64: btoa(binary) };
        }

        // The player is asked as the app asks it, and its answer left once it begins well.
        async function download(message: { id: number; path: string }) {
            if ((window as unknown as { appDenies?: boolean }).appDenies)
                return { type: 'download', id: message.id, error: 'denied' };
            const controller = new AbortController();
            const response = await fetch(message.path, { headers: byApp, signal: controller.signal });
            if (response.ok) {
                controller.abort();
                return { type: 'download', id: message.id, status: 200 };
            }
            const answered = { status: response.status, contentType: response.headers.get('Content-Type') };
            return { type: 'download', id: message.id, ...answered, body: await response.text() };
        }

        Object.assign(window, { toldToApp: told, appTells: tell });
        window.aimpRemoteControlApp = {
            onmessage: null,
            postMessage(text) {
                told.push(text);
                const message = JSON.parse(text);
                if (message.type === 'hello') {
                    const greet = () => {
                        answer(greeting);
                        const then = (window as unknown as { appTellsAtHello?: object[] }).appTellsAtHello ?? [];
                        for (const told of then) answer(told);
                    };
                    if ((window as unknown as { appGreetsWhenAsked?: boolean }).appGreetsWhenAsked)
                        Object.assign(window, { appGreets: greet });
                    else greet();
                }
                // The app's stream is open: a page that listens is told so at once, as PlayerConnection.signals does.
                if (message.type === 'events' && message.listen) answer({ type: 'open' });
                if (message.type === 'request')
                    ask(message).then(answer, () => answer({ type: 'response', id: message.id, error: 'network' }));
                if (message.type === 'download')
                    download(message).then(answer, () =>
                        answer({ type: 'download', id: message.id, error: 'network' }),
                    );
                // The app ends the session itself, unless the test has it find no player.
                if (message.type === 'leave') {
                    const left = { type: 'leave', id: message.id };
                    if ((window as unknown as { appLeaveFails?: boolean }).appLeaveFails)
                        answer({ ...left, error: 'network' });
                    else
                        fetch('/api/v1/access/session', { method: 'DELETE', headers: byApp }).then(
                            ({ ok, status }) =>
                                answer(ok || status === 401 || status === 404 ? left : { ...left, status }),
                            () => answer({ ...left, error: 'network' }),
                        );
                }
                // The user picks two files, unless the test has the app answer otherwise.
                if (message.type === 'upload') {
                    const answered = (window as unknown as { appUploads?: object }).appUploads ?? { files: 2 };
                    answer({ type: 'upload', id: message.id, ...answered });
                }
            },
        };
    }, greeting);
}

type AppWindow = { toldToApp: string[]; appTells(message: object): void };

const toldToApp = (page: Page) => page.evaluate(() => (window as unknown as AppWindow).toldToApp);
const appTells = (page: Page, message: object) =>
    page.evaluate(message => (window as unknown as AppWindow).appTells(message), message);
// What the app tells right after its answer to the greeting, of every page from now on.
const appTellsAtHello = (page: Page, messages: object[]) =>
    page.addInitScript(messages => Object.assign(window, { appTellsAtHello: messages }), messages);

// What the page told the app of the settings and the favorites, which the app keeps.
const toldToKeep = async (page: Page) =>
    (await toldToApp(page))
        .map(text => JSON.parse(text))
        .filter(message => message.type === 'setting' || message.type === 'favorites');

// The keys of what the page keeps by itself, in the web view's storage.
const keptInWebView = (page: Page) => page.evaluate(() => Object.keys(localStorage).filter(key => key !== 'language'));

// A favorite of a playlist that is gone: no track of the player is found for it.
const goneFavorite = (fileUri: string, displayText: string, more: object = {}) => ({
    fileUri,
    playlistId: '{00000000-0000-0000-0000-000000000000}',
    playlistName: 'Gone',
    displayText,
    ...more,
});

async function groupFavoritesBy(favorites: ListScreen, grouping: 'playlist' | 'artist') {
    await favorites.more(t('favorites.groupBy'));
    await favorites.app.dialog.getByRole('radio', { name: t(`favorites.groupings.${grouping}`) }).check();
    await favorites.app.dialogButton(t('actions.ok')).click();
}

// The requests for the API that the page made by itself, which in the app has no
// login for them.
function ownRequests(page: Page): string[] {
    const own: string[] = [];
    page.on('request', request => {
        const { pathname } = new URL(request.url());
        // Where the player redirects a request, the mark is that of the request.
        let asked = request;
        for (let from = asked.redirectedFrom(); from; from = asked.redirectedFrom()) asked = from;
        if (pathname.startsWith('/api/') && !asked.headers()['x-by-app']) own.push(`${request.method()} ${pathname}`);
    });
    return own;
}

test.describe('in the Android app', () => {
    test('disconnect from the player', async ({ app, player }) => {
        await standInForApp(app.page, ['disconnect']);
        // A mobile opens on the expanded player.
        await app.goto('/');
        await player.collapse();
        await app.openDrawer();

        // The button stands in the card of the player, to the right of what still opens what is known of it.
        const card = app.navigation.getByRole('button').filter({ hasText: os.hostname() });
        const button = app.navigation.getByRole('button', { name: t('nav.disconnect'), exact: true });
        const [cardBox, buttonBox] = [await card.boundingBox(), await button.boundingBox()];
        expect(buttonBox!.x).toBeGreaterThanOrEqual(cardBox!.x + cardBox!.width);
        expect(buttonBox!.y).toBeGreaterThan(cardBox!.y);
        expect(buttonBox!.y + buttonBox!.height).toBeLessThan(cardBox!.y + cardBox!.height);

        await button.click();
        await expect.poll(() => toldToApp(app.page)).toEqual(['{"type":"hello"}', '{"type":"disconnect"}']);
        await expect(app.dialog).toBeHidden();

        await card.click();
        await expect(app.dialog.getByRole('heading')).toHaveText(os.hostname());
    });

    test('ask an older app for nothing it does not name', async ({ app, player }) => {
        await standInForApp(app.page, []);
        await app.goto('/');
        // The greeting waits for nothing on the screen: the app tells the client by it.
        await expect.poll(() => toldToApp(app.page)).toEqual(['{"type":"hello"}']);

        // The player is reached as a browser reaches it.
        await player.collapse();
        await app.openDrawer();
        await expect(app.navigation.getByRole('button').filter({ hasText: os.hostname() })).toBeVisible();
        await expect(app.navigation.getByRole('button', { name: t('nav.disconnect'), exact: true })).toBeHidden();
        expect(await toldToApp(app.page)).toEqual(['{"type":"hello"}']);
    });

    // The client's logo is a disc with its sign cut out by a mask; an icon has none.
    test('show the player by the icon it has in the app', async ({ app, player }) => {
        await standInForApp(app.page, [], { icon: 'livingRoom' });
        await app.goto('/');
        await player.collapse();
        await app.openDrawer();

        const card = app.navigation.getByRole('button').filter({ hasText: os.hostname() });
        await expect(card.locator('svg')).toHaveCount(1);
        await expect(card.locator('mask')).toHaveCount(0);
    });

    test('show its logo where the app names an icon it does not have', async ({ app, player }) => {
        await standInForApp(app.page, [], { icon: 'spaceship' });
        await app.goto('/');
        await player.collapse();
        await app.openDrawer();

        const card = app.navigation.getByRole('button').filter({ hasText: os.hostname() });
        await expect(card.locator('mask')).toHaveCount(1);
    });

    test('offer no disconnecting in a browser', async ({ app, player }) => {
        await app.goto('/');
        await player.collapse();
        await app.openDrawer();

        await expect(app.navigation.getByRole('button').filter({ hasText: os.hostname() })).toBeVisible();
        await expect(app.navigation.getByRole('button', { name: t('nav.disconnect'), exact: true })).toBeHidden();
    });

    test('reach the player through the app, images and commands too', async ({ api, app, media, page, playlists }) => {
        const own = ownRequests(page);
        // The folder's image, which the player takes as the tracks' cover.
        media.cover();
        const playlist = await playlists.create({ tracks: [{ title: 'Through', seconds: 60 }, { title: 'Next' }] });
        await standInForApp(page, ['api']);
        const screen = new PlaylistScreen(app, playlist.name);
        await screen.open();
        await expect(screen.row('Through')).toBeVisible();

        await screen.play('Through');
        await expect.poll(async () => (await api.player()).track?.title).toBe('Through');

        // The page has no login to save a file with, and this app saves none.
        await screen
            .row('Next')
            .getByRole('button', { name: t('playlist.itemActions') })
            .click();
        await expect(page.getByRole('menuitem').last()).toHaveAccessibleName(t('playlist.deleteFromDisk'));
        await page.keyboard.press('Escape');

        // The image as it is in the file comes through the app as well.
        const info = new TrackInfoScreen(app);
        await screen.rowAction('Next', t('trackInfo.open'));
        await info.viewCover();
        const image = info.viewer.getByRole('img');
        expect(await image.evaluate((image: HTMLImageElement) => image.currentSrc)).toMatch(/^blob:/);
        expect(await image.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(300);

        expect(await toldToApp(page)).toContain('{"type":"events","listen":true}');
        expect(own).toEqual([]);
    });

    test('save a track through the app', async ({ api, app, page, playlists }) => {
        const own = ownRequests(page);
        const playlist = await playlists.create({ tracks: [{ title: 'Saved' }, { title: 'Missing' }] });
        await standInForApp(page, ['api', 'download']);
        const screen = new PlaylistScreen(app, playlist.name);
        await screen.open();

        await screen.rowAction('Saved', t('playlist.download'));
        const download = async () =>
            (await toldToApp(page)).map(text => JSON.parse(text)).filter(message => message.type === 'download');
        await expect.poll(async () => (await download()).length).toBe(1);
        const [asked] = await download();
        const file = (track: number) =>
            `/playlists/${encodeURIComponent(playlist.id)}/items/file?uri=${encodeURIComponent(playlist.files[track])}`;
        expect(asked.path).toBe(`/api/v1${file(0)}`);
        // The app shows the progress of a file it saves: the page tells of nothing.
        await expect(app.dialog).toBeHidden();

        // The player's refusal, in its words.
        fs.rmSync(playlist.files[1]);
        const reason = (await api.get(file(1))).error!.message;
        await screen.rowAction('Missing', t('playlist.download'));
        await expect(app.dialog).toContainText(reason);
        await app.dialogButton(t('actions.ok')).click();

        await page.evaluate(() => Object.assign(window, { appDenies: true }));
        await screen.rowAction('Saved', t('playlist.download'));
        await expect(app.dialog.getByText(t('errors.appSave.denied'))).toBeVisible();
        expect(own).toEqual([]);
    });

    test('upload files through the app, and follow them there', async ({ app, page, playlists }) => {
        const own = ownRequests(page);
        const playlist = await playlists.create({ tracks: [{ title: 'There' }] });
        await standInForApp(page, ['api', 'upload']);
        const screen = new PlaylistScreen(app, playlist.name);
        await screen.open();

        // The app has the user pick the files, and sends them where the page says.
        await app.chooseFromMenu(screen.toolbarButton(t('playlist.add')), t('playlist.upload'));
        const told = async () => (await toldToApp(page)).map(text => JSON.parse(text));
        await expect.poll(async () => (await told()).filter(message => message.type === 'upload').length).toBe(1);
        const asked = (await told()).find(message => message.type === 'upload');
        expect(asked.path).toBe(`/api/v1/playlists/${encodeURIComponent(playlist.id)}/upload?placement=end`);
        expect(asked.playlistId).toBe(playlist.id);
        expect(asked.formats).toContain('wav');
        expect(asked.source).toBe('files');
        await expect(app.dialog).toBeHidden();

        // Its queue is the app's: the page shows what the app tells of it, and asks it to cancel.
        const upload = { id: 1000001, playlistId: playlist.id, name: 'One.wav', total: 2, current: 1 };
        const line = page.getByTestId('upload-job');
        await appTells(page, {
            type: 'uploads',
            uploads: [{ ...upload, state: 'waiting', fileName: 'One.wav', fraction: 0 }],
        });
        await expect(line).toContainText(t('upload.waiting'));
        await expect(line).toContainText(t('upload.more', { name: 'One.wav', count: 1 }));
        const sending = { ...upload, state: 'sending', current: 2, fileName: 'Two.wav', fraction: 0.5 };
        await appTells(page, { type: 'uploads', uploads: [sending] });
        await expect(line).toContainText(t('upload.progress', { current: 2, total: 2 }));
        await expect(line).toContainText('Two.wav');
        await expect(line).toContainText('50%');
        await line.getByRole('button', { name: t('actions.cancel') }).click();
        await expect.poll(() => toldToApp(page)).toContain('{"type":"cancel","id":1000001}');
        await appTells(page, { type: 'uploads', uploads: [] });
        await expect(line).toBeHidden();

        // The player's refusal in its own words, and the app's reason in the device's.
        const refusal = { status: 403, contentType: 'application/json', body: '{"error":{"code":"x","message":"No"}}' };
        const failed = { ...upload, state: 'failed', fileName: 'One.wav', fraction: 0 };
        await appTells(page, { type: 'uploads', uploads: [{ ...failed, error: refusal }] });
        const name = t('upload.more', { name: 'One.wav', count: 1 });
        await expect(line).toContainText(t('upload.failed', { name, message: 'No' }));
        await appTells(page, { type: 'uploads', uploads: [{ ...failed, error: { reason: 'Gone' } }] });
        await expect(line).toContainText(t('upload.failed', { name, message: 'Gone' }));
        await line.getByRole('button', { name: t('actions.ok') }).click();
        await expect.poll(async () => (await told()).filter(message => message.type === 'cancel').length).toBe(2);

        // More files than the app sends at once.
        await page.evaluate(() => Object.assign(window, { appUploads: { error: 'too many', files: 150, limit: 100 } }));
        await app.chooseFromMenu(screen.toolbarButton(t('playlist.add')), t('playlist.upload'));
        await expect(app.toast).toContainText(t('upload.tooManyInApp', { files: 150, limit: 100 }));
        expect(own).toEqual([]);
    });

    test('upload a folder through the app', async ({ app, page, playlists }) => {
        const own = ownRequests(page);
        const playlist = await playlists.create({ tracks: [{ title: 'There' }] });
        await standInForApp(page, ['api', 'upload', 'uploadFolder']);
        const screen = new PlaylistScreen(app, playlist.name);
        await screen.open();

        await app.chooseFromMenu(screen.toolbarButton(t('playlist.add')), t('playlist.uploadFolder'));
        const told = async () => (await toldToApp(page)).map(text => JSON.parse(text));
        await expect.poll(async () => (await told()).filter(message => message.type === 'upload').length).toBe(1);
        const asked = (await told()).find(message => message.type === 'upload');
        expect(asked.path).toBe(`/api/v1/playlists/${encodeURIComponent(playlist.id)}/upload?placement=end`);
        expect(asked.source).toBe('folder');

        // Named by itself in the queue, and not as the first of its files.
        const upload = { id: 1000001, playlistId: playlist.id, name: 'Album', folder: true, total: 12, current: 1 };
        await appTells(page, {
            type: 'uploads',
            uploads: [{ ...upload, state: 'waiting', fileName: 'Album', fraction: 0 }],
        });
        const line = page.getByTestId('upload-job');
        await expect(line).toContainText('Album');
        await expect(line).not.toContainText(t('upload.more', { name: 'Album', count: 11 }));
        await appTells(page, { type: 'uploads', uploads: [] });

        // A folder with nothing to send.
        await page.evaluate(() => Object.assign(window, { appUploads: { error: 'empty' } }));
        await app.chooseFromMenu(screen.toolbarButton(t('playlist.add')), t('playlist.uploadFolder'));
        await expect(app.toast).toContainText(t('upload.nothing'));
        expect(own).toEqual([]);
    });

    test('ask where the files another app shared go', async ({ app, page, playlists }) => {
        const own = ownRequests(page);
        const playlist = await playlists.create({ tracks: [{ title: 'There' }] });
        await standInForApp(page, ['api', 'upload', 'share']);
        const screen = new PlaylistScreen(app, playlist.name);
        await screen.open();
        const told = async () => (await toldToApp(page)).map(text => JSON.parse(text));
        const uploads = async () => (await told()).filter(message => message.type === 'upload');

        // To the playlist on the screen, at its end; the dialog goes as the app sends the files.
        await appTells(page, { type: 'shared', files: 2, name: 'One.wav' });
        await expect(app.dialog).toContainText(t('upload.sharedTitle'));
        await expect(app.dialog).toContainText('One.wav');
        await expect(app.dialog).toContainText(t('upload.sharedMore', { count: 1 }));
        await expect(app.dialog.getByRole('radio', { name: playlist.name })).toBeChecked();
        await app.dialogButton(t('upload.sharedSubmit')).click();
        await expect.poll(async () => (await uploads()).length).toBe(1);
        const [toPlaylist] = await uploads();
        expect(toPlaylist.path).toBe(`/api/v1/playlists/${encodeURIComponent(playlist.id)}/upload?placement=end`);
        expect(toPlaylist.source).toBe('shared');
        await appTells(page, { type: 'shared', files: 0 });
        await expect(app.dialog).toBeHidden();

        // To a new playlist.
        await appTells(page, { type: 'shared', files: 1, name: 'Solo.wav' });
        await expect(app.dialog).toContainText('Solo.wav');
        await app.dialog.getByRole('radio', { name: t('upload.newPlaylist') }).check();
        await app.dialogButton(t('upload.sharedSubmit')).click();
        await expect.poll(async () => (await uploads()).length).toBe(2);
        const toNew = (await uploads())[1];
        expect(toNew.path).toBe('/api/v1/playlists/upload');
        expect(toNew.playlistId).toBeNull();
        await appTells(page, { type: 'shared', files: 0 });
        await expect(app.dialog).toBeHidden();

        // Nowhere.
        await appTells(page, { type: 'shared', files: 1, name: 'Solo.wav' });
        await app.dialogButton(t('actions.cancel')).click();
        await expect.poll(() => toldToApp(page)).toContain('{"type":"dropShared"}');
        expect(await uploads()).toHaveLength(2);
        expect(own).toEqual([]);
    });

    test('show the playlist an upload went to, as the app asks', async ({ app, page, playlists }) => {
        const own = ownRequests(page);
        const project = test.info().project.name;
        const first = await playlists.create({ name: `rc-e2e First ${project}`, tracks: [{ title: 'First' }] });
        const target = await playlists.create({ name: `rc-e2e Target ${project}`, tracks: [{ title: 'Target' }] });
        await standInForApp(page, ['api', 'upload']);
        // As the app connects the player for the notification of the upload: told once the page greets it.
        await appTellsAtHello(page, [{ type: 'showPlaylist', playlistId: target.id }]);
        await app.goto('/');
        const shown = new PlaylistScreen(app, target.name);
        await expect(shown.list).toBeInViewport();

        // And while the page is there, from another playlist.
        await new PlaylistScreen(app, first.name).show();
        await appTells(page, { type: 'shared', files: 1, name: 'Solo.wav' });
        await appTells(page, { type: 'showPlaylist', playlistId: target.id });
        await expect(shown.list).toBeInViewport();
        // The app named no `share`: the files another app shared are not asked about.
        await expect(app.dialog).toBeHidden();
        expect(await toldToApp(page)).not.toContain('{"type":"dropShared"}');
        expect(own).toEqual([]);
    });

    test('hear of the player and of the connection from the app', async ({ app, page, player }) => {
        const own = ownRequests(page);
        await standInForApp(page, ['api']);
        await app.goto('/');
        await expect.poll(() => toldToApp(page)).toContain('{"type":"events","listen":true}');
        const connection = { type: 'connection', online: true, checking: false, closed: false, retryAt: null };
        await appTells(page, connection);

        // The loss, and the wait for the next attempt, are the app's to tell.
        const banner = page.getByTestId('connection-banner');
        await expect(banner).toBeHidden();
        await appTells(page, { ...connection, online: false, retryAt: Date.now() + 30_000 });
        await expect(banner.getByRole('status')).toHaveText(t('connection.lost'));
        await banner.getByRole('button', { name: t('connection.retry') }).click();
        await expect.poll(() => toldToApp(page)).toContain('{"type":"retry"}');
        await appTells(page, connection);
        await appTells(page, { type: 'open' });
        await expect(banner).toBeHidden();

        // An event of the player's stream, which the app keeps.
        const about = { name: 'Told by the app', aimpVersion: 'v1', pluginVersion: '1', features: {} };
        await appTells(page, { type: 'event', name: 'hello', data: JSON.stringify(about) });
        await player.collapse();
        await app.openDrawer();
        await expect(app.navigation.getByRole('button').filter({ hasText: about.name })).toBeVisible();
        expect(own).toEqual([]);
    });

    test('ask a player told to play where it is, and take the word for one that stands', async ({
        api,
        app,
        page,
        player,
        playlists,
    }) => {
        const playlist = await playlists.create({ tracks: [{ title: 'Alpha', seconds: 60 }] });
        await api.play(playlist.id, 0);
        await expect.poll(async () => (await api.player()).state).toBe('playing');
        await api.setPlayer({ position: 30 });
        await standInForApp(page, ['api']);
        await app.goto('/');
        await appTells(page, { type: 'connection', online: true, checking: false, closed: false, retryAt: null });
        await appTells(page, { type: 'open' });
        await expect(player.title).toHaveText('Alpha');

        const asks = async () =>
            (await toldToApp(page)).filter(message => message.includes('"path":"/api/v1/player"')).length;
        const tell = (state: object) => appTells(page, { type: 'event', name: 'player', data: JSON.stringify(state) });
        // The start of the track, heard half a minute late.
        const asked = await asks();
        await tell({ ...(await api.player()), position: 0 });
        await expect.poll(asks).toBe(asked + 1);
        await expect(player.time).toHaveText(/^0:3\d$/);

        // What stands does not move on, so whenever it is heard it is as the player said.
        await tell({ ...(await api.player()), state: 'paused', position: 5 });
        await expect(player.time).toHaveText('0:05');
        expect(await asks()).toBe(asked + 1);

        // An answer still on its way when the player tells that it stands is the older of the two.
        let answer = () => {};
        await page.route('**/api/v1/player', async route => {
            const response = await route.fetch();
            await new Promise<void>(resolve => (answer = resolve));
            await route.fulfill({ response });
        });
        await tell({ ...(await api.player()), position: 0 });
        await expect.poll(asks).toBe(asked + 2);
        await tell({ ...(await api.player()), state: 'paused', position: 7 });
        await expect(player.time).toHaveText('0:07');
        answer();
        await page.waitForTimeout(1500);
        await expect(player.time).toHaveText('0:07');
    });

    test('keep the settings and the favorites in the app', async ({ app, page, player }) => {
        const record = {
            fileUri: 'C:\\Music\\Told.mp3',
            playlistId: '{00000000-0000-0000-0000-000000000000}',
            playlistName: 'Gone',
            displayText: 'Told by the app',
            artist: 'Artist T',
            newerField: 'kept for a newer client',
        };
        await standInForApp(page, ['api', 'settings', 'favorites']);
        await appTellsAtHello(page, [
            { type: 'settings', values: { 'favorites.grouping': '"artist"', language: 'en' } },
            { type: 'favorites', revision: 4, records: [record] },
        ]);
        await app.goto('/');
        await player.collapse();
        const favorites = await app.openListScreen(t('screens.favorites'));
        await expect(favorites.row('Told by the app')).toBeVisible();
        await expect(favorites.groupButton('Artist T')).toBeVisible();

        const told = () => toldToKeep(page);
        await groupFavoritesBy(favorites, 'playlist');
        await expect(favorites.groupButton('Gone')).toBeVisible();
        await favorites.rowAction('Told by the app', t('favorites.remove'));
        await expect(favorites.rows).toHaveCount(0);
        await expect.poll(told).toEqual([
            { type: 'setting', key: 'favorites.grouping', value: '"playlist"' },
            { type: 'favorites', revision: 4, change: 'remove', fileUris: [record.fileUri] },
        ]);

        // The app had changed them meanwhile: the page takes its list, and says so.
        await appTells(page, { type: 'favorites', revision: 6, records: [record], error: 'changed' });
        await expect(favorites.row('Told by the app')).toBeVisible();
        await expect(app.toast).toHaveText(t('favorites.notChanged'));
        // The next change is made on the list the app told.
        await favorites.rowAction('Told by the app', t('favorites.remove'));
        await expect.poll(async () => (await told()).at(-1)).toMatchObject({ revision: 6, change: 'remove' });

        // The page kept none of it in the web view's storage.
        expect(await keptInWebView(page)).toEqual([]);
    });

    test('make every change of the favorites in the app', async ({ app, page, playlists }) => {
        const playlist = await playlists.create({
            tracks: [{ title: 'Alpha' }, { title: 'Bravo' }, { title: 'Quokka' }],
        });
        const lost = goneFavorite('C:\\Gone\\Quokka.mp3', 'Quokka');
        await standInForApp(page, ['api', 'settings', 'favorites']);
        await appTellsAtHello(page, [
            { type: 'settings', values: { language: 'en' } },
            { type: 'favorites', revision: 10, records: [lost] },
        ]);
        const screen = new PlaylistScreen(app, playlist.name);
        await screen.open();
        const change = (revision: number, change: object) => ({ type: 'favorites', revision, ...change });
        const lastTold = async () => (await toldToKeep(page)).at(-1);

        // Each on the list the one before it left, which the page counts by itself.
        await screen.rowAction('Bravo', t('favorites.add'));
        await screen.rowAction('Alpha', t('favorites.add'));
        const ofPlaylist = (track: number) => ({
            fileUri: playlist.files[track],
            playlistId: playlist.id,
            playlistName: playlist.name,
        });
        await expect
            .poll(() => toldToKeep(page))
            .toMatchObject([
                change(10, { change: 'add', records: [ofPlaylist(1)] }),
                change(11, { change: 'add', records: [ofPlaylist(0)] }),
            ]);

        const favorites = await app.openListScreen(t('screens.favorites'));
        await expect(favorites.rows).toHaveCount(3);
        await favorites.toolbarButton(t('playlist.sort')).click();
        await favorites.toolbarButton(t('playlist.sortBy')).click();
        await app.dialog.getByRole('radio', { name: t('playlist.sortModes.inverse'), exact: true }).check();
        await app.dialogButton(t('actions.ok')).click();
        await favorites.toolbarButton(t('playlist.closeSort')).click();
        await expect.poll(lastTold).toEqual(change(12, { change: 'order', from: [2, 1, 0] }));

        // The track found for the favorite that lost its own takes its place.
        await favorites.rowAction('Quokka', t('favorites.find'));
        const found = app.listScreen(t('search.title')).row('Quokka');
        if (app.touch) await found.tap();
        else await found.click();
        await expect(favorites.list).toBeVisible();
        await expect
            .poll(lastTold)
            .toMatchObject(change(13, { change: 'replace', fileUri: lost.fileUri, record: ofPlaylist(2) }));
        await expect(favorites.groupButton('Gone')).toBeHidden();

        await favorites.rowAction('Bravo', t('favorites.remove'));
        await expect.poll(lastTold).toEqual(change(14, { change: 'remove', fileUris: [playlist.files[1]] }));
        await favorites.more(t('favorites.clear'));
        await app.dialogButton(t('actions.clear')).click();
        await expect(favorites.list.getByText(t('favorites.empty'))).toBeVisible();
        await expect.poll(lastTold).toEqual(change(15, { change: 'clear' }));
    });

    test('say that the app did not make a change of the favorites', async ({ app, page, playlists }) => {
        const playlist = await playlists.create({ tracks: [{ title: 'Alpha' }] });
        const kept = goneFavorite('C:\\Music\\Kept.mp3', 'Kept by the app');
        await standInForApp(page, ['api', 'settings', 'favorites']);
        await appTellsAtHello(page, [
            { type: 'settings', values: { language: 'en' } },
            { type: 'favorites', revision: 4, records: [kept] },
        ]);
        const screen = new PlaylistScreen(app, playlist.name);
        await screen.open();
        const lastTold = async () => (await toldToKeep(page)).at(-1);

        // The app keeps no more: the track is no favorite after all, and its menu offers to add it again.
        await screen.rowAction('Alpha', t('favorites.add'));
        await expect.poll(lastTold).toMatchObject({ revision: 4, change: 'add' });
        await appTells(page, { type: 'favorites', revision: 6, records: [kept], error: 'too many' });
        await expect(app.toast).toHaveText(t('favorites.tooMany'));
        await screen
            .row('Alpha')
            .getByRole('button', { name: t('playlist.itemActions') })
            .click();
        await expect(app.menuItem(t('favorites.add'))).toBeVisible();
        await page.keyboard.press('Escape');

        // A change the app makes nothing of: the favorite it kept is back.
        const favorites = await app.openListScreen(t('screens.favorites'));
        await favorites.rowAction('Kept by the app', t('favorites.remove'));
        await expect(favorites.rows).toHaveCount(0);
        await expect.poll(lastTold).toMatchObject({ revision: 6, change: 'remove' });
        await appTells(page, { type: 'favorites', revision: 8, records: [kept], error: 'refused' });
        await expect(favorites.row('Kept by the app')).toBeVisible();
        await expect(app.toast).toHaveText(t('favorites.changeFailed'));
    });

    test('send a change of the favorites too long for a message in parts', async ({ app, page, player }) => {
        // Long paths, and many of them: all of them named at once are more than the app reads in a message.
        const many = Array.from({ length: 3000 }, (_, i) =>
            goneFavorite(`C:\\Music\\${'d'.repeat(380)}\\${i}.mp3`, `Track ${i}`),
        );
        await standInForApp(page, ['api', 'settings', 'favorites']);
        await appTellsAtHello(page, [
            { type: 'settings', values: { language: 'en' } },
            { type: 'favorites', revision: 20, records: many },
        ]);
        await app.goto('/');
        await player.collapse();
        const favorites = await app.openListScreen(t('screens.favorites'));
        const removals = async () => (await toldToKeep(page)).filter(message => message.change === 'remove');
        // By the selection: on a narrow screen the thumb of so long a list lies over the menu of its first row.
        const removeAll = async () => {
            await favorites.toolbarButton(t('playlist.selectAll')).click();
            await favorites.selectedAction(t('favorites.remove'));
        };

        await favorites.startSelecting();
        await removeAll();
        await expect(favorites.list.getByText(t('favorites.empty'))).toBeVisible();
        const halves = await removals();
        expect(halves.map(half => [half.revision, half.fileUris.length])).toEqual([
            [20, 1500],
            [21, 1500],
        ]);
        expect(halves.flatMap(half => half.fileUris)).toEqual(many.map(record => record.fileUri));

        // One file's name alone is too long: what could be sent of the change was, and the rest is told.
        const short = goneFavorite('C:\\Music\\Short.mp3', 'Short');
        const long = goneFavorite(`C:\\Music\\${'d'.repeat(1024 * 1024)}.mp3`, 'Long');
        await appTells(page, { type: 'favorites', revision: 30, records: [short, long] });
        await removeAll();
        await expect(app.toast).toHaveText(t('favorites.changeFailed'));
        await expect(favorites.rows).toHaveCount(1);
        await expect(favorites.row('Long')).toBeVisible();
        expect((await removals()).slice(2)).toEqual([
            { type: 'favorites', revision: 30, change: 'remove', fileUris: [short.fileUri] },
        ]);
    });

    test('keep what was set before the app said what it keeps', async ({ app, page, player }) => {
        const record = goneFavorite('C:\\Music\\Told.mp3', 'Told by the app', { artist: 'Artist T', album: 'Album T' });
        await standInForApp(page, ['settings', 'favorites']);
        await page.addInitScript(() => Object.assign(window, { appGreetsWhenAsked: true }));
        await appTellsAtHello(page, [
            { type: 'settings', values: { 'favorites.grouping': '"album"', language: 'en' } },
            { type: 'favorites', revision: 4, records: [record] },
        ]);
        await app.goto('/');
        await player.collapse();
        const favorites = await app.openListScreen(t('screens.favorites'));
        await groupFavoritesBy(favorites, 'artist');
        expect(await toldToApp(page)).toEqual(['{"type":"hello"}']);

        // The choice made meanwhile is the later one: the app is told of it, and it stays.
        await page.evaluate(() => (window as unknown as { appGreets(): void }).appGreets());
        await expect(favorites.groupButton('Artist T')).toBeVisible();
        expect(await toldToKeep(page)).toEqual([{ type: 'setting', key: 'favorites.grouping', value: '"artist"' }]);
        expect(await keptInWebView(page)).toEqual([]);
    });

    test('keep the favorites in the web view where the app keeps the settings alone', async ({
        app,
        page,
        playlists,
    }) => {
        const playlist = await playlists.create({ tracks: [{ title: 'Alpha' }] });
        await standInForApp(page, ['api', 'settings']);
        await appTellsAtHello(page, [{ type: 'settings', values: { language: 'en' } }]);
        const screen = new PlaylistScreen(app, playlist.name);
        await screen.open();

        await screen.rowAction('Alpha', t('favorites.add'));
        const favorites = await app.openListScreen(t('screens.favorites'));
        await expect(favorites.row('Alpha')).toBeVisible();
        await groupFavoritesBy(favorites, 'artist');
        await expect(favorites.groupButton('Test Artist')).toBeVisible();

        expect(await toldToKeep(page)).toEqual([{ type: 'setting', key: 'favorites.grouping', value: '"artist"' }]);
        expect(await keptInWebView(page)).toEqual(['favorites.v1']);
    });

    test('keep the settings in the web view where the app keeps the favorites alone', async ({
        app,
        page,
        playlists,
    }) => {
        const playlist = await playlists.create({ tracks: [{ title: 'Alpha' }] });
        await standInForApp(page, ['api', 'favorites']);
        await appTellsAtHello(page, [{ type: 'favorites', revision: 0, records: [] }]);
        const screen = new PlaylistScreen(app, playlist.name);
        await screen.open();

        await screen.rowAction('Alpha', t('favorites.add'));
        const favorites = await app.openListScreen(t('screens.favorites'));
        await expect(favorites.row('Alpha')).toBeVisible();
        await groupFavoritesBy(favorites, 'artist');
        await expect(favorites.groupButton('Test Artist')).toBeVisible();

        expect(await toldToKeep(page)).toMatchObject([{ type: 'favorites', revision: 0, change: 'add' }]);
        expect(await keptInWebView(page)).toEqual(['favorites.grouping']);
    });
});

// What is known of the player, as the app tells it from its stream of events.
const toldAbout = { name: 'Told by the app', aimpVersion: 'v1', pluginVersion: '1', features: {} };

// Opens what is known of the player, once the app has told of it.
async function openAbout(app: App, page: Page, player: PlayerPanel) {
    await app.goto('/');
    await expect.poll(() => toldToApp(page)).toContain('{"type":"events","listen":true}');
    await appTells(page, { type: 'connection', online: true, checking: false, closed: false, retryAt: null });
    await appTells(page, { type: 'event', name: 'hello', data: JSON.stringify(toldAbout) });
    await player.collapse();
    await app.openDrawer();
    await app.navigation.getByRole('button').filter({ hasText: toldAbout.name }).click();
}

test.describe('in the Android app of a device that manages connections', () => {
    // Let in before the player starts, as the app holds the token of its session.
    const manager: SeededSession = {
        id: 'b000000000000011',
        token: 'e2e-ui-app-manager-token',
        name: 'rc-e2e app manager',
        kind: 'app',
        permissions: allPermissions,
    };
    const leaver: SeededSession = {
        id: 'b000000000000012',
        token: 'e2e-ui-app-leaver-token',
        name: 'rc-e2e app leaver',
        kind: 'app',
        permissions: noPermissions,
    };
    withPluginSettings({ sessions: [manager, leaver], notifyRequests: false });

    test('show the connections the app asks for', async ({ app, page }) => {
        await page.addInitScript(token => Object.assign(window, { appToken: token }), manager.token);
        await standInForApp(page, ['api']);
        // As the app opens the player from the notification of a device that waits: told once the page greets it.
        await appTellsAtHello(page, [{ type: 'showConnections' }]);
        await app.goto('/');
        const connections = page.getByRole('dialog', { name: t('connections.title') });
        await expect(connections).toBeVisible();
        await expect(connections.getByText(manager.name)).toBeVisible();

        // And while the page is there.
        await app.dialogButton(t('actions.close')).click();
        await expect(connections).toBeHidden();
        await appTells(page, { type: 'showConnections' });
        await expect(connections).toBeVisible();
    });

    // A device that asks to be let in, and what takes its request back.
    async function askForAccess(api: Api, name: string) {
        const asked = await api.post<{ id: string; secret: string }>('/access/requests', { name, kind: 'app' });
        expect(asked.status).toBe(200);
        const { id, secret } = asked.body!;
        return { id, withdraw: () => api.post('/access/requests/withdraw', { secret }) };
    }

    test('show the request the app asks for, in place of another device', async ({ api, app, page }) => {
        const names = ['first', 'second'].map(name => `rc-e2e ${name} ${test.info().project.name}`);
        const first = await askForAccess(api, names[0]);
        await page.addInitScript(token => Object.assign(window, { appToken: token }), manager.token);
        await standInForApp(page, ['api']);
        await appTellsAtHello(page, [{ type: 'showConnections', requestId: first.id }]);
        await app.goto('/');
        const connections = page.getByRole('dialog', { name: t('connections.title') });
        const [firstDialog, secondDialog] = names.map(name => page.getByRole('dialog', { name }));
        const leaverDialog = page.getByRole('dialog', { name: leaver.name });
        const nameOf = (dialog: typeof firstDialog) => dialog.getByRole('textbox', { name: t('access.deviceName') });
        await expect(firstDialog).toBeVisible();
        await expect(firstDialog).toContainText(t('connections.waitsSince', { time: t('connections.justNow') }));

        // Asked for once more, it keeps what was typed.
        await nameOf(firstDialog).fill('Typed before');
        await appTells(page, { type: 'showConnections', requestId: first.id });
        await page.waitForResponse('**/api/v1/connections');
        await expect(nameOf(firstDialog)).toHaveValue('Typed before');
        // Back closes it alone.
        await page.goBack();
        await expect(firstDialog).toBeHidden();
        await expect(connections).toBeVisible();

        // Over the question about another device, whose dialog goes with it.
        await connections.getByTestId('session').filter({ hasText: leaver.name }).click();
        await leaverDialog.getByRole('button', { name: t('connections.revoke') }).click();
        const question = page.getByRole('dialog', { name: t('connections.revoke') });
        await expect(question).toBeVisible();
        const second = await askForAccess(api, names[1]);
        await appTells(page, { type: 'showConnections', requestId: second.id });
        await expect(secondDialog).toBeVisible();
        await expect(question).toBeHidden();
        await expect(leaverDialog).toBeHidden();
        await page.goBack();
        await expect(secondDialog).toBeHidden();
        await expect(connections).toBeVisible();

        // Over an open menu, whose own step back goes with it: the next one closes the list.
        await connections.getByRole('button', { name: t('connections.more') }).click();
        await expect(page.getByRole('menuitem', { name: t('connections.endAll') })).toBeVisible();
        await appTells(page, { type: 'showConnections', requestId: second.id });
        await expect(secondDialog).toBeVisible();
        await expect(page.getByRole('menuitem', { name: t('connections.endAll') })).toBeHidden();
        await page.goBack();
        await expect(secondDialog).toBeHidden();
        await expect(connections).toBeVisible();
        await page.goBack();
        await expect(connections).toBeHidden();

        // Declined there, it is gone from the list, and the other one waits on.
        await appTells(page, { type: 'showConnections', requestId: second.id });
        await secondDialog.getByRole('button', { name: t('connections.decline') }).click();
        await expect(secondDialog).toBeHidden();
        await expect(connections.getByTestId('access-request')).toHaveText([new RegExp(names[0])]);

        // An app that names no request brings the list back.
        await connections.getByTestId('session').filter({ hasText: leaver.name }).click();
        await expect(leaverDialog).toBeVisible();
        await appTells(page, { type: 'showConnections' });
        await expect(leaverDialog).toBeHidden();
        await expect(connections).toBeVisible();

        // One taken back meanwhile is told of.
        await first.withdraw();
        await appTells(page, { type: 'showConnections', requestId: first.id });
        await expect(app.toast).toHaveText(t('connections.requestGone'));
        await expect(firstDialog).toBeHidden();
        await expect(connections).toBeVisible();
    });

    test('show no connections to a page that may not manage them', async ({ app, page }) => {
        // Without the token the page asks as anybody, whose permissions are the default ones.
        await standInForApp(page, ['api']);
        await app.goto('/');
        await expect.poll(() => toldToApp(page)).toContain('{"type":"hello"}');
        await appTells(page, { type: 'showConnections' });
        await expect(page.getByRole('dialog', { name: t('connections.title') })).toBeHidden();
    });

    // The app, which holds the token, has the player end the session itself; the page only asks it to.
    test('leave the player through the app', async ({ app, page, player, playerUrl, playwright }) => {
        await page.addInitScript(
            token => Object.assign(window, { appToken: token, appLeaveFails: true }),
            leaver.token,
        );
        await standInForApp(page, ['api', 'leave']);
        await openAbout(app, page, player);
        const about = page.getByRole('dialog', { name: toldAbout.name });
        await app.chooseFromMenu(about.getByRole('button', { name: t('about.more') }), t('about.leave'));
        const confirm = page.getByRole('dialog', { name: t('about.leave') });
        const asLeaver = await playwright.request.newContext({
            baseURL: playerUrl,
            extraHTTPHeaders: { Authorization: `Bearer ${leaver.token}` },
        });
        const session = async () =>
            ((await (await asLeaver.get('/api/v1/access')).json()) as { session: unknown }).session;

        // Where the app does not reach the player, the page says so and stays.
        await confirm.getByRole('button', { name: t('about.leave') }).click();
        await expect(confirm.getByText(t('errors.network'))).toBeVisible();
        expect(await session()).toMatchObject({ name: leaver.name });

        await page.evaluate(() => Object.assign(window, { appLeaveFails: false }));
        await confirm.getByRole('button', { name: t('about.leave') }).click();
        await expect.poll(session).toBeNull();
        const told = (await toldToApp(page)).map(text => JSON.parse(text) as { type: string; path?: string });
        expect(told.filter(message => message.type === 'leave')).toHaveLength(2);
        expect(told.filter(message => message.path === '/api/v1/access/session')).toEqual([]);
        await asLeaver.dispose();
    });

    test('ask the app for access where the player answers the device as anyone', async ({ app, page, player }) => {
        // Without a token the stand-in asks as anybody, whom the open player answers with the default permissions.
        await standInForApp(page, ['api', 'requestAccess']);
        await openAbout(app, page, player);
        const about = page.getByRole('dialog', { name: toldAbout.name });
        await app.chooseFromMenu(about.getByRole('button', { name: t('about.more') }), t('about.askForAccess'));
        await expect.poll(() => toldToApp(page)).toContain('{"type":"requestAccess"}');
        // The app shows the request itself: the page asks the player nothing.
        const told = (await toldToApp(page)).map(text => JSON.parse(text) as { path?: string });
        expect(told.filter(message => message.path?.startsWith('/api/v1/access/requests'))).toEqual([]);
    });

    test('offer no request for access to a device with a session', async ({ app, page, player }) => {
        await page.addInitScript(token => Object.assign(window, { appToken: token }), manager.token);
        await standInForApp(page, ['api', 'requestAccess']);
        await openAbout(app, page, player);
        const about = page.getByRole('dialog', { name: toldAbout.name });
        // Asked once the page knows the device's session, which the app's own requests show.
        await expect.poll(() => toldToApp(page)).toContainEqual(expect.stringContaining('"path":"/api/v1/access"'));
        await expect(about.getByRole('button', { name: t('about.more') })).toHaveCount(0);
    });

    test('offer no leaving where the app does not name it', async ({ app, page, player }) => {
        await page.addInitScript(token => Object.assign(window, { appToken: token }), manager.token);
        await standInForApp(page, ['api']);
        await openAbout(app, page, player);
        const about = page.getByRole('dialog', { name: toldAbout.name });
        await expect(about.getByRole('heading')).toHaveText(toldAbout.name);
        await expect(about.getByRole('button', { name: t('about.more') })).toHaveCount(0);
    });
});
