import type { Browser, Page } from '@playwright/test';
import os from 'node:os';
import {
    allPermissions,
    defaultPluginSettings,
    noPermissions,
    restartThrowawayPlayer,
    type SeededSession,
    type SessionPermissions,
} from '../lib/aimp';
import { Api } from '../lib/api';
import { test as base, expect, withPluginSettings } from './fixtures';
import { App, textBaseline } from './pages/app';
import { PlayerPanel } from './pages/player-panel';
import { PlaylistScreen } from './pages/playlist-screen';
import { t, textPattern } from './strings';

// Let in before the player starts: the first device is allowed at the player's computer, which the tests cannot do.
const owner: SeededSession = {
    id: 'b000000000000001',
    token: 'e2e-ui-owner-token',
    name: 'rc-e2e owner',
    kind: 'browser',
    permissions: allPermissions,
};
// A device that leaves by itself.
const leaver: SeededSession = {
    id: 'b000000000000002',
    token: 'e2e-ui-leaver-token',
    name: 'rc-e2e leaver',
    kind: 'browser',
    permissions: { ...noPermissions, downloadTracks: true },
};
// May do nothing beyond controlling the player.
const limited: SeededSession = {
    id: 'b000000000000003',
    token: 'e2e-ui-limited-token',
    name: 'rc-e2e limited',
    kind: 'browser',
    permissions: noPermissions,
};

type SessionRow = { id: string; name: string; permissions: SessionPermissions };
type Connections = { requests: { name: string }[]; sessions: SessionRow[] };

// `api`, which the other fixtures work through, is the owner's here.
const test = base.extend({
    api: async ({ playerUrl, playwright }, use) => {
        const context = await playwright.request.newContext({
            baseURL: playerUrl,
            extraHTTPHeaders: { Authorization: `Bearer ${owner.token}` },
        });
        await use(new Api(context));
        await context.dispose();
    },
});

const connections = async (api: Api) => (await api.get<Connections>('/connections')).body!;

// Gives the page the token of a session before its first load, as the client keeps one; once, so that a page
// that has left stays out.
async function enter(page: Page, { token }: SeededSession) {
    await page.addInitScript(kept => {
        if (sessionStorage.getItem('e2e-entered')) return;
        sessionStorage.setItem('e2e-entered', '1');
        localStorage.setItem('access.token', kept);
    }, token);
}

// The client on another device, in a session of its own.
async function anotherDevice(browser: Browser, session: SeededSession, touch: boolean) {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.addInitScript(() => localStorage.setItem('language', 'en'));
    await enter(page, session);
    return { app: new App(page, touch), close: () => context.close() };
}

// The screen of a page the player refused.
const accessScreen = (page: Page) => ({
    screen: page.getByTestId('access-screen'),
    heading: page.getByRole('heading', { name: t('access.title') }),
    name: page.getByRole('textbox', { name: t('access.deviceName') }),
    ask: page.getByRole('button', { name: t('access.ask') }),
    status: page.getByRole('status'),
    facts: page.getByRole('definition'),
});

// The card of the player in the drawer.
async function playerCard(app: App) {
    await app.openDrawer();
    return app.navigation.getByRole('button').filter({ hasText: os.hostname() });
}

const aboutDialog = (app: App) => app.page.getByRole('dialog', { name: os.hostname() });
// The menu of what the device does with its own access, at the top of that dialog.
const aboutMenu = (app: App) => aboutDialog(app).getByRole('button', { name: t('about.more') });

// Ends the session of the page from that menu; asked first.
async function leave(app: App) {
    await app.chooseFromMenu(aboutMenu(app), t('about.leave'));
    await app.page
        .getByRole('dialog', { name: t('about.leave') })
        .getByRole('button', { name: t('about.leave') })
        .click();
}
const keptToken = (page: Page) => page.evaluate(() => localStorage.getItem('access.token'));
const connectionsDialog = (app: App) => app.page.getByRole('dialog', { name: t('connections.title') });

test.describe('a player that answers the devices it let in', () => {
    withPluginSettings({ access: 'approval', sessions: [owner, leaver, limited] });

    test('a new device asks, and a connected one lets it in and puts it out again', async ({
        api,
        app,
        browser,
        hasTouch,
    }) => {
        const name = `rc-e2e guest ${test.info().project.name}`;
        const guest = accessScreen(app.page);
        await app.goto('/');
        await expect(guest.heading).toBeVisible();
        // Nothing is asked of the player until the user says so.
        await expect(guest.ask).toBeVisible();
        expect((await connections(api)).requests).toEqual([]);

        await guest.name.fill(name);
        await guest.ask.click();
        await expect(guest.status).toHaveText(t('access.allowAtPlayerOrDevice'));
        await expect(guest.facts).toHaveText([name, t('access.browserAt', { address: '127.0.0.1' })]);

        const manager = await anotherDevice(browser, owner, hasTouch);
        await manager.app.goto('/');
        // A mobile opens on the expanded player.
        await new PlayerPanel(manager.app).collapse();
        const card = await playerCard(manager.app);
        await expect(card.getByRole('img', { name: t('about.waitingRequests', { count: 1 }) })).toBeVisible();
        await card.click();
        const devices = aboutDialog(manager.app).getByRole('button', { name: t('about.connections') });
        await expect(devices).toContainText(t('about.waitingBadge', { count: 1 }));
        await devices.click();

        const dialog = connectionsDialog(manager.app);
        const request = dialog.getByTestId('access-request').filter({ hasText: name });
        await expect(request).toContainText('127.0.0.1');
        // Its permissions are chosen in a dialog of its own, which the whole block opens, the room beside its
        // buttons too.
        const device = manager.app.page.getByRole('dialog', { name });
        const block = (await request.boundingBox())!;
        await request.click({ position: { x: 12, y: block.height - 12 } });
        await device.getByRole('button', { name: t('actions.cancel') }).click();
        await expect(device).toBeHidden();
        await request.getByRole('button', { name: t('connections.allow') }).click();
        // Offered what the options page gives a new device, which is not the managing of connections.
        const permission = (key: keyof SessionPermissions) =>
            device.getByRole('switch', { name: t(`connections.permission.${key}`) });
        await expect(permission('downloadTracks')).toBeChecked();
        await expect(permission('manageConnections')).not.toBeChecked();
        await permission('physicalDeletion').uncheck();
        // Named there, as the list of the player will show it.
        const deviceName = device.getByRole('textbox', { name: t('access.deviceName') });
        await expect(deviceName).toHaveValue(name);
        await expect(deviceName).not.toBeFocused();
        await deviceName.fill(`${name} laptop`);
        // The guest comes for its session when it next asks; held back here, so that what the row shows till then
        // is seen: the name it was given, and nothing to answer.
        let release = () => {};
        const released = new Promise<void>(resolve => (release = resolve));
        await app.page.route('**/api/v1/access/requests/state', async route => {
            await released;
            await route.continue();
        });
        await device.getByRole('button', { name: t('connections.allow') }).click();
        await expect(device).toBeHidden();
        await expect(request).toContainText(t('connections.connecting'));
        await expect(request).toContainText(`${name} laptop`);
        await expect(request.getByRole('button')).toHaveCount(0);
        release();
        await expect(request).toHaveCount(0);

        // The guest is in, with the permissions it was given.
        await expect(guest.screen).toBeHidden();
        await expect(app.main).toBeVisible();
        const session = dialog.getByTestId('session').filter({ hasText: name });
        await expect(session).toBeVisible();
        expect((await connections(api)).sessions.find(row => row.name === `${name} laptop`)?.permissions).toEqual({
            ...allPermissions,
            physicalDeletion: false,
            manageConnections: false,
        });

        // Changed in the dialog of the session when saved, and not when cancelled.
        const sessionDialog = manager.app.page.getByRole('dialog', { name });
        const renamed = sessionDialog.getByRole('textbox', { name: t('access.deviceName') });
        await session.click();
        await renamed.fill(`${name} phone`);
        await sessionDialog.getByRole('switch', { name: t('connections.permission.scheduler') }).uncheck();
        await sessionDialog.getByRole('button', { name: t('actions.cancel') }).click();
        await expect(sessionDialog).toBeHidden();
        await session.click();
        await expect(renamed).toHaveValue(`${name} laptop`);
        await renamed.fill(`${name} tablet`);
        await sessionDialog.getByRole('switch', { name: t('connections.permission.scheduler') }).uncheck();
        await sessionDialog.getByRole('button', { name: t('actions.save') }).click();
        await expect(sessionDialog).toBeHidden();
        await expect(session).toContainText(`${name} tablet`);
        expect((await connections(api)).sessions.find(row => row.name === `${name} tablet`)?.permissions).toEqual({
            ...allPermissions,
            physicalDeletion: false,
            scheduler: false,
            manageConnections: false,
        });

        // The manager's own device leaves instead, and says it is this one.
        const own = dialog.getByTestId('session').filter({ hasText: owner.name });
        const ownDialog = manager.app.page.getByRole('dialog', { name: owner.name });
        await own.click();
        // Opened to be looked at: the name is one Tab away.
        const ownHeading = ownDialog.getByRole('heading', { level: 2 });
        const ownName = ownDialog.getByRole('textbox', { name: t('access.deviceName') });
        await expect(ownHeading).toBeFocused();
        await manager.app.page.keyboard.press('Tab');
        await expect(ownName).toBeFocused();
        await expect(ownDialog).toContainText(t('connections.thisDeviceHint.approval'));
        await expect(ownDialog.getByRole('button', { name: t('about.leave') })).toBeVisible();
        await expect(ownDialog.getByRole('button', { name: t('connections.revoke') })).toHaveCount(0);
        await ownDialog.getByRole('button', { name: t('actions.cancel') }).click();

        // On a phone held sideways the dialog is too low for what it holds: the focus goes the same way, the
        // buttons stand on the line of the title, and the lines under it go whole under both.
        if (hasTouch) {
            const upright = manager.app.page.viewportSize()!;
            await manager.app.page.setViewportSize({ width: 850, height: 390 });
            await own.click();
            await expect(ownHeading).toBeFocused();
            await manager.app.page.keyboard.press('Tab');
            await expect(ownName).toBeFocused();
            const save = ownDialog.getByRole('button', { name: t('actions.save') });
            expect(await textBaseline(save)).toBeCloseTo(await textBaseline(ownHeading), 0);
            const lastUsed = ownDialog.getByText(textPattern('connections.lastUsed'));
            const under = Math.max(
                ...[(await ownHeading.boundingBox())!, (await save.boundingBox())!].map(box => box.y + box.height),
            );
            expect((await lastUsed.boundingBox())!.y).toBeGreaterThanOrEqual(under);
            expect(await lastUsed.evaluate(line => line.scrollWidth <= line.clientWidth)).toBe(true);
            await ownDialog.getByRole('button', { name: t('actions.cancel') }).click();
            await manager.app.page.setViewportSize(upright);
        }

        // Its access is revoked apart from what the dialog saves.
        await session.click();
        await expect(sessionDialog).not.toContainText(t('connections.thisDeviceHint.approval'));
        await sessionDialog.getByRole('button', { name: t('connections.revoke') }).click();
        // Asked first.
        await manager.app.page
            .getByRole('dialog', { name: t('connections.revoke') })
            .getByRole('button', { name: t('connections.revoke') })
            .click();
        await expect(session).toHaveCount(0);
        await expect(guest.screen).toBeVisible();
        await expect(guest.heading).toBeVisible();
        await manager.close();
    });

    test('a declined request is made again, and one taken back is gone', async ({ api, app }) => {
        const name = `rc-e2e declined ${test.info().project.name}`;
        const guest = accessScreen(app.page);
        await app.goto('/');
        await guest.name.fill(name);
        await guest.ask.click();
        await expect(guest.facts).toHaveText([name, t('access.browserAt', { address: '127.0.0.1' })]);

        const id = (await api.get<{ requests: { id: string; name: string }[] }>('/connections')).body!.requests.find(
            row => row.name === name,
        )!.id;
        expect((await api.post(`/connections/requests/${id}/decline`)).status).toBe(200);
        await expect(guest.status).toHaveText(t('access.declined'));

        await app.page.getByRole('button', { name: t('actions.retry') }).click();
        await expect(guest.facts).toHaveText([name, t('access.browserAt', { address: '127.0.0.1' })]);
        await expect.poll(async () => (await connections(api)).requests.map(row => row.name)).toEqual([name]);

        // A reloaded page goes on with the request it made.
        await app.page.reload();
        await expect(guest.facts).toHaveText([name, t('access.browserAt', { address: '127.0.0.1' })]);
        await app.page.getByRole('button', { name: t('access.cancelRequest') }).click();
        // The name the user gave the device is kept.
        await expect(guest.name).toHaveValue(name);
        await expect.poll(async () => (await connections(api)).requests).toEqual([]);
    });

    test('a session hears the events and saves a file, and leaves by itself', async ({ api, app, playlists }) => {
        const playlist = await playlists.create({ tracks: [{ title: 'Saved', name: 'saved.wav' }] });
        await enter(app.page, leaver);
        const screen = new PlaylistScreen(app, playlist.name);
        await screen.open();

        // The stream of events, which carries no token of the page.
        const later = await playlists.create({ name: `${playlist.name} later` });
        await app.openDrawer();
        await expect(app.playlistLink(later.name)).toBeVisible();
        if (!app.drawerDocked) await app.page.keyboard.press('Escape');

        // A link to a file carries none either.
        const saved = app.page.waitForEvent('download');
        await screen.rowAction('Saved', t('playlist.download'));
        expect((await saved).suggestedFilename()).toBe('saved.wav');

        const card = await playerCard(app);
        await card.click();
        const about = aboutDialog(app);
        const fact = (term: string) =>
            about.getByRole('term').filter({ hasText: term }).locator('xpath=following-sibling::dd[1]');
        await expect(fact(t('about.access'))).toHaveText(t('about.accessMode.approval'));
        // Not for a device that does not manage them.
        await expect(about.getByRole('button', { name: t('about.connections') })).toHaveCount(0);

        await leave(app);
        await expect(accessScreen(app.page).heading).toBeVisible();
        expect((await connections(api)).sessions.map(row => row.name)).not.toContain(leaver.name);
        // Out for good: the token is forgotten.
        await app.page.reload();
        await expect(accessScreen(app.page).ask).toBeVisible();
    });

    test('what a session may do is what the client offers', async ({ api, app, playlists }) => {
        const playlist = await playlists.create({ tracks: [{ title: 'Kept' }] });
        await enter(app.page, limited);
        const screen = new PlaylistScreen(app, playlist.name);
        await screen.open();

        const menuButton = screen.row('Kept').getByRole('button', { name: t('playlist.itemActions') });
        const download = app.menuItem(t('playlist.download'));
        await menuButton.click();
        await expect(app.page.getByRole('menuitem').first()).toBeVisible();
        await expect(download).toHaveCount(0);
        await app.page.keyboard.press('Escape');

        // Given while the page is open: the stream tells the session of its permissions.
        const permissions = { ...noPermissions, downloadTracks: true };
        expect((await api.patch(`/connections/sessions/${limited.id}`, { permissions })).status).toBe(200);
        await expect(async () => {
            await menuButton.click();
            await expect(download).toBeVisible({ timeout: 1000 });
        }).toPass();
        await app.closeMenu();

        // Taken away while its screen is open: what was read with it goes too.
        const scheduler = { ...permissions, scheduler: true };
        expect((await api.patch(`/connections/sessions/${limited.id}`, { permissions: scheduler })).status).toBe(200);
        await app.goto('/timer/');
        const start = app.main.getByRole('button', { name: t('timer.start') });
        await expect(start).toBeVisible();
        expect((await api.patch(`/connections/sessions/${limited.id}`, { permissions })).status).toBe(200);
        await expect(app.main.getByText(t('timer.disabled'))).toBeVisible();
        await expect(start).toHaveCount(0);
    });
});

test.describe('a player open to everyone, with a device that manages connections', () => {
    withPluginSettings({ sessions: [owner], notifyRequests: false });

    test('a device asks for a session of its own, gets it and gives it up', async ({ api, app }) => {
        const name = `rc-e2e open ${test.info().project.name}`;
        await app.goto('/');
        await new PlayerPanel(app).collapse();
        const card = await playerCard(app);
        await card.click();
        const about = aboutDialog(app);
        const fact = (term: string) =>
            about.getByRole('term').filter({ hasText: term }).locator('xpath=following-sibling::dd[1]');
        await expect(fact(t('about.access'))).toHaveText(t('about.accessMode.open'));
        await aboutMenu(app).click();
        await expect(app.menuItem(t('about.leave'))).toHaveCount(0);
        await app.menuItem(t('about.askForAccess')).click();
        const dialog = app.page.getByRole('dialog', { name: t('access.title') });
        await dialog.getByRole('textbox', { name: t('access.deviceName') }).fill(name);
        await dialog.getByRole('button', { name: t('access.ask') }).click();
        await expect(dialog.getByRole('definition')).toHaveText([
            name,
            t('access.browserAt', { address: '127.0.0.1' }),
        ]);

        const id = (await api.get<{ requests: { id: string; name: string }[] }>('/connections')).body!.requests.find(
            row => row.name === name,
        )!.id;
        const permissions = { ...noPermissions, downloadTracks: true };
        expect((await api.post(`/connections/requests/${id}/allow`, { permissions })).status).toBe(200);
        await expect(dialog).toBeHidden();
        await expect(app.toast).toHaveText(t('access.allowed'));

        // What is known of the player stayed open under the request.
        await expect(about).toBeVisible();
        await leave(app);
        await expect(about).toBeHidden();
        expect((await connections(api)).sessions.map(row => row.name)).not.toContain(name);

        // The player answers the page as it answers everyone.
        await app.openDrawer();
        await card.click();
        await aboutMenu(app).click();
        await expect(app.menuItem(t('about.askForAccess'))).toBeVisible();
        await expect(app.menuItem(t('about.leave'))).toHaveCount(0);
        await app.page.keyboard.press('Escape');
        await expect(fact('AIMP')).toHaveText(/v?[0-9]/);
    });

    test('a page with a token the player does not know is answered as anyone, and keeps it', async ({ app }) => {
        await enter(app.page, leaver);
        await app.goto('/');
        await new PlayerPanel(app).collapse();
        await (await playerCard(app)).click();
        await aboutMenu(app).click();
        await expect(app.menuItem(t('about.askForAccess'))).toBeVisible();
        await expect(app.menuItem(t('about.leave'))).toHaveCount(0);
        expect(await keptToken(app.page)).toBe(leaver.token);
    });
});

// Another player may have the address for a while, as the throwaway one of these tests has the address of the
// developer's own.
test.describe('a player that does not know the token of a page', () => {
    withPluginSettings({ access: 'approval', sessions: [owner] });

    test('the page keeps its token, and is back once the player knows it', async ({ app, playerUrl }) => {
        test.setTimeout(120_000);
        await enter(app.page, leaver);
        await app.goto('/');
        const guest = accessScreen(app.page);
        await expect(guest.heading).toBeVisible();
        expect(await keptToken(app.page)).toBe(leaver.token);

        await restartThrowawayPlayer(playerUrl, {
            ...defaultPluginSettings,
            access: 'approval',
            sessions: [owner, leaver],
        });
        // The user comes back to the page.
        await app.page.evaluate(() => window.dispatchEvent(new Event('focus')));
        await expect(guest.screen).toBeHidden();
        await expect(app.main).toBeVisible();
        expect(await keptToken(app.page)).toBe(leaver.token);
    });
});
