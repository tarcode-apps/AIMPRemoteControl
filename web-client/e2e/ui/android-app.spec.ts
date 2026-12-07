import type { Page } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import { expect, test } from './fixtures';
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
// right after the greeting, a test sets as `appTellsAtHello`. `player` is what
// the app's list of players shows the player by, which an older app does not tell.
async function standInForApp(page: Page, features: string[], player?: { icon: string }) {
    const greeting = { type: 'hello', features, player };
    await page.addInitScript(greeting => {
        const told: string[] = [];
        const tell = (message: object) => window.aimpRemoteControlApp?.onmessage?.({ data: JSON.stringify(message) });
        // As the app does, not within the client's own call.
        const answer = (message: object) => setTimeout(() => tell(message));

        async function ask(request: { id: number; method: string; path: string; body?: string; file?: boolean }) {
            const response = await fetch(request.path, {
                method: request.method,
                body: request.body,
                headers: { 'X-By-App': '1', ...(request.body !== undefined && { 'Content-Type': 'application/json' }) },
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
            const response = await fetch(message.path, { headers: { 'X-By-App': '1' }, signal: controller.signal });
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
                    answer(greeting);
                    const then = (window as unknown as { appTellsAtHello?: object[] }).appTellsAtHello ?? [];
                    for (const told of then) answer(told);
                }
                if (message.type === 'request')
                    ask(message).then(answer, () => answer({ type: 'response', id: message.id, error: 'network' }));
                if (message.type === 'download')
                    download(message).then(answer, () =>
                        answer({ type: 'download', id: message.id, error: 'network' }),
                    );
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

        // The button is inside the card of the player, which still opens what is known of it.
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

        // A command.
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
        await page.addInitScript(
            playlistId => Object.assign(window, { appTellsAtHello: [{ type: 'showPlaylist', playlistId }] }),
            target.id,
        );
        await app.goto('/');
        const shown = new PlaylistScreen(app, target.name);
        await expect(shown.list).toBeInViewport();

        // And while the page is there, from another playlist.
        await new PlaylistScreen(app, first.name).show();
        await appTells(page, { type: 'showPlaylist', playlistId: target.id });
        await expect(shown.list).toBeInViewport();
        expect(own).toEqual([]);
    });

    test('hear of the player and of the connection from the app', async ({ app, page, player }) => {
        const own = ownRequests(page);
        await standInForApp(page, ['api']);
        await app.goto('/');
        await expect.poll(() => toldToApp(page)).toContain('{"type":"events","listen":true}');
        const connection = { type: 'connection', online: true, checking: false, closed: false, retryAt: null };
        await appTells(page, connection);
        await appTells(page, { type: 'open' });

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
});
