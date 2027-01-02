import type { Locator } from '@playwright/test';
import type { TestPlaylist } from '@plugin-tests/fixtures';
import fs from 'node:fs';
import { expect, test } from './fixtures';
import { PlaylistScreen } from './pages/playlist-screen';
import { t, textPattern } from './strings';

const tracks = [{ title: 'Alpha' }, { title: 'Bravo' }, { title: 'Charlie' }];

test.describe('the keys of a list', () => {
    let playlist: TestPlaylist;
    let screen: PlaylistScreen;

    test.beforeEach(async ({ app, playlists }) => {
        test.skip(app.touch, 'a touch screen has no keyboard');
        playlist = await playlists.create({ tracks });
        screen = new PlaylistScreen(app, playlist.name);
        await screen.open();
    });

    test('Delete takes the row under the cursor, or the selection, out of the playlist', async ({ api, page }) => {
        await screen.row('Alpha').click();
        await page.keyboard.press('Delete');
        await expect(screen.row('Alpha')).toBeHidden();
        await expect.poll(() => api.playlistItemCount(playlist.id)).toBe(2);

        // With the checkboxes shown it is the selection's, as the toolbar's item: with
        // nothing selected the row under the cursor is left alone.
        await screen.startSelecting();
        await screen.row('Bravo').click();
        await screen.row('Bravo').click();
        await page.keyboard.press('Delete');
        await expect(screen.row('Bravo')).toBeVisible();
        await screen.checkbox('Charlie').click();
        await page.keyboard.press('Delete');
        await expect(screen.row('Charlie')).toBeHidden();
        await expect(screen.row('Bravo')).toBeVisible();
        await expect.poll(() => api.playlistItemCount(playlist.id)).toBe(1);
    });

    test('Delete takes a favorite out of the favorites, leaving the playlist alone', async ({ api, app, page }) => {
        await screen.rowAction('Alpha', t('favorites.add'));
        await screen.rowAction('Bravo', t('favorites.add'));
        const favorites = await app.openListScreen(t('screens.favorites'));
        await favorites.row('Alpha').click();
        await page.keyboard.press('Delete');
        await expect(favorites.row('Alpha')).toBeHidden();
        await expect(favorites.row('Bravo')).toBeVisible();
        expect(await api.playlistItemCount(playlist.id)).toBe(3);
    });

    test('Delete takes the row under the cursor out of the playlist from the extended search', async ({
        api,
        app,
        page,
    }) => {
        await screen.more(t('search.title'));
        const search = app.listScreen(t('search.title'));
        await search.search('alpha');
        await search.row('Alpha').click();
        await page.keyboard.press('Delete');
        await expect.poll(() => api.playlistItemCount(playlist.id)).toBe(2);
        await expect(search.row('Alpha')).toBeHidden();
    });

    test('Delete asks to remove the playlist focused in the drawer', async ({ api, app, page }) => {
        await app.openDrawer();
        await app.playlistLink(playlist.name).focus();
        await page.keyboard.press('Delete');
        await expect(app.dialog).toContainText(t('playlists.removeConfirm', { name: playlist.name }));
        await app.dialogButton(t('actions.delete')).click();
        await expect.poll(async () => (await api.playlists()).some(p => p.id === playlist.id)).toBe(false);
    });

    for (const key of ['Delete', 'Alt+q'])
        test(`${key} takes the row under the cursor out of the queue`, async ({ api, app, page }) => {
            await api.enqueue(playlist.id, [0, 1, 2]);
            await app.goto('/queue/');
            const queue = app.listScreen(t('screens.queue'));
            await queue.row('Bravo').click();
            await page.keyboard.press(key);
            await expect.poll(async () => (await api.queue()).items.map(item => item.index)).toEqual([0, 2]);
            await expect(queue.row('Bravo')).toBeHidden();
        });

    test('Q queues the row under the cursor, a group or the selection, and Alt+Q takes them out', async ({
        api,
        page,
    }) => {
        const queued = async () => (await api.queue()).items.map(item => item.index);
        await screen.row('Bravo').click();
        await page.keyboard.press('q');
        await expect.poll(queued).toEqual([1]);
        // A track may stand in the queue twice, by a key pressed twice: a held one
        // acts once. Alt+Q takes every entry of the track.
        let sent = 0;
        page.on('request', request => {
            if (request.url().endsWith('/queue/items')) sent++;
        });
        await page.keyboard.down('q');
        await page.keyboard.down('q');
        await page.keyboard.up('q');
        await expect.poll(queued).toEqual([1, 1]);
        expect(sent).toBe(1);
        await expect(screen.row('Bravo').getByTitle(t('playlist.inQueue'))).toHaveText('[1+]');
        await page.keyboard.press('Alt+q');
        await expect.poll(queued).toEqual([]);
        await expect(screen.row('Bravo').getByTitle(t('playlist.inQueue'))).toHaveCount(0);

        // With the checkboxes shown the keys are the selection's.
        await screen.startSelecting();
        await screen.checkbox('Alpha').click();
        await screen.checkbox('Charlie').click();
        await page.keyboard.press('q');
        await expect.poll(queued).toEqual([0, 2]);
        await screen.checkbox('Alpha').click();
        await page.keyboard.press('Alt+q');
        await expect.poll(queued).toEqual([0]);
    });

    test('the Menu key and Shift+F10 open the menu of the row under the cursor, or of the selection', async ({
        app,
        page,
    }) => {
        // The browser has a menu of its own for the keys, which must not show.
        await page.evaluate(() =>
            window.addEventListener('contextmenu', event => {
                if (!event.defaultPrevented) document.body.dataset.browserMenu = 'shown';
            }),
        );
        const ofRow = app.menuItem(t('trackInfo.open'));
        await expect(screen.rowMenuButton('Bravo')).toHaveAttribute(
            'title',
            `${t('playlist.itemActions')} (Shift+F10)`,
        );
        await screen.row('Bravo').click();
        for (const key of ['ContextMenu', 'Shift+F10']) {
            await page.keyboard.press(key);
            await expect(ofRow).toBeFocused();
            // The keys are the menu's while it is open, not the list's under it.
            await page.keyboard.press('ArrowDown');
            await expect(ofRow).not.toBeFocused();
            await page.keyboard.press('Delete');
            await expect(screen.row('Bravo')).toHaveAttribute('aria-selected', 'true');
            await app.closeMenu();
            await expect(screen.list).toBeFocused();
        }
        await page.keyboard.press('ArrowDown');
        await page.keyboard.press('Shift+F10');
        await app.menuItem(t('playlist.removeFromPlaylist')).click();
        await expect(screen.row('Charlie')).toBeHidden();
        await expect(screen.row('Bravo')).toBeVisible();

        // With the checkboxes shown the rows have no menus: the key opens the one of the selection.
        await screen.list.press('Control+a');
        await expect(screen.checkbox('Alpha')).toBeChecked();
        await page.keyboard.press('ContextMenu');
        await expect(app.menuItem(t('rating.title'))).toBeVisible();
        await expect(ofRow).toBeHidden();
        await app.closeMenu();

        // A playlist in the drawer has its menu by the key too.
        await app.playlistLink(playlist.name).focus();
        await page.keyboard.press('Shift+F10');
        await expect(page.locator('[role=menu]:popover-open [role=menuitem]:focus')).toHaveCount(1);
        await app.closeMenu();
        expect(await page.evaluate(() => document.body.dataset.browserMenu)).toBeUndefined();
    });

    test('Shift+Delete asks before it deletes the file of the row under the cursor', async ({ api, app, page }) => {
        await screen.row('Bravo').click();
        await page.keyboard.press('Shift+Delete');
        await expect(app.dialog).toContainText(t('playlist.deleteFromDiskConfirm', { name: 'Test Artist - Bravo' }));
        await app.dialogButton(t('actions.cancel')).click();
        await expect(app.dialog).toBeHidden();
        expect(fs.existsSync(playlist.files[1])).toBe(true);
        expect(await api.playlistItemCount(playlist.id)).toBe(3);

        await screen.row('Bravo').click();
        await page.keyboard.press('Shift+Delete');
        await app.dialogButton(t('actions.delete')).click();
        await expect(screen.row('Bravo')).toBeHidden();
        await expect.poll(() => fs.existsSync(playlist.files[1])).toBe(false);
    });

    test('Shift+E takes the tracks without files out of the playlist', async ({ api, app, page }) => {
        fs.rmSync(playlist.files[1]);
        await screen.row('Alpha').click();
        await page.keyboard.press('Shift+E');
        await expect(app.toast).toHaveText(t('playlist.nonExistentRemoved', { number: 1 }));
        // The message takes no keys from the page.
        await page.keyboard.press('/');
        await expect(screen.searchField).toBeFocused();
        await expect(app.toast).toBeVisible();
        await expect(screen.row('Bravo')).toBeHidden();
        expect(await api.playlistItemCount(playlist.id)).toBe(2);
    });

    test('the keys of a screen are not heard under the player', async ({ app, page, player }) => {
        await app.playlistLink(playlist.name).focus();
        // A window too narrow for the panel has the player over the screen.
        await page.setViewportSize({ width: 1000, height: 800 });
        await expect(player.full).toBeInViewport({ ratio: 0.9 });
        await page.keyboard.press('Control+a');
        await player.collapse();
        await expect(screen.checkbox('Alpha')).toBeHidden();
        await page.keyboard.press('Control+a');
        await expect(screen.checkbox('Alpha')).toBeChecked();
    });

    test('a list under the player is out of reach, and has the focus back when the player goes down', async ({
        api,
        page,
        player,
    }) => {
        const main = page.locator('main');
        await screen.row('Alpha').click();
        await page.setViewportSize({ width: 1000, height: 800 });
        await expect(main).toHaveAttribute('inert');
        await page.keyboard.press('Delete');
        await player.collapse();
        await expect(main).not.toHaveAttribute('inert');
        await expect(screen.row('Alpha')).toBeVisible();
        expect(await api.playlistItemCount(playlist.id)).toBe(3);
        await page.keyboard.press('Delete');
        await expect(screen.row('Alpha')).toBeHidden();
    });

    test('the field of the extended search has the focus on a page opened from under the player', async ({
        app,
        page,
    }) => {
        // A page opened on a second screen comes to it by way of the player.
        await page.setViewportSize({ width: 1000, height: 800 });
        await app.goto('/search/');
        await expect(app.listScreen(t('search.title')).searchField).toBeFocused();
    });

    test('Insert and Ctrl+Insert open the pickers of files and of a folder', async ({ page }) => {
        await screen.row('Alpha').click();
        let chooser = page.waitForEvent('filechooser');
        await page.keyboard.press('Insert');
        expect(await (await chooser).element().getAttribute('webkitdirectory')).toBeNull();
        chooser = page.waitForEvent('filechooser');
        await page.keyboard.press('Control+Insert');
        expect(await (await chooser).element().getAttribute('webkitdirectory')).not.toBeNull();

        // With a text selected Ctrl+Insert copies it, and is left to the browser.
        let choosers = 0;
        page.on('filechooser', () => choosers++);
        await page.evaluate(() => getSelection()!.selectAllChildren(document.querySelector('[role=option]')!));
        await page.keyboard.press('Control+Insert');
        chooser = page.waitForEvent('filechooser');
        await page.keyboard.press('Insert');
        await chooser;
        expect(choosers).toBe(1);
    });

    test('Ctrl+F opens the extended search with the text typed, and there selects it', async ({ app, page }) => {
        await screen.search('bravo');
        await page.keyboard.press('Control+f');
        const search = app.listScreen(t('search.title'));
        await expect(search.searchField).toBeFocused();
        await expect(search.searchField).toHaveValue('bravo');
        await expect(search.row('Bravo')).toBeVisible();

        // In the field the key selects the text, and from the list it comes back to the field.
        await page.keyboard.press('Control+f');
        await page.keyboard.type('alpha');
        await expect(search.searchField).toHaveValue('alpha');
        await search.row('Alpha').click();
        await page.keyboard.press('Control+f');
        await expect(search.searchField).toBeFocused();
        await page.keyboard.type('charlie');
        await expect(search.searchField).toHaveValue('charlie');
    });

    test('in a narrow window the slash and Ctrl+F reach the field in the app bar', async ({ app, page, player }) => {
        await page.setViewportSize({ width: 700, height: 800 });
        await expect(player.full).toBeInViewport({ ratio: 0.9 });
        await player.collapse();
        await screen.row('Alpha').click();
        await page.keyboard.press('/');
        await expect(screen.searchField).toBeFocused();
        await page.keyboard.press('ArrowDown');
        await expect(screen.list).toBeFocused();
        await page.keyboard.press('/');
        await expect(screen.searchField).toBeFocused();

        await page.keyboard.type('alpha');
        await page.keyboard.press('Control+f');
        const search = app.listScreen(t('search.title'));
        await expect(search.searchField).toHaveValue('alpha');
        for (const key of ['/', 'Control+f']) {
            await search.row('Alpha').click();
            await expect(search.list).toBeFocused();
            await page.keyboard.press(key);
            await expect(search.searchField).toBeFocused();
        }
    });

    test('the slash is the one the layout types, with Shift where it takes one', async ({ page }) => {
        await screen.row('Alpha').click();
        // A German keyboard has the slash on Shift+7.
        await page.evaluate(() =>
            document.activeElement!.dispatchEvent(
                new KeyboardEvent('keydown', { key: '/', code: 'Digit7', shiftKey: true, bubbles: true }),
            ),
        );
        await expect(screen.searchField).toBeFocused();
    });

    test('Escape closes what was opened last, one thing at a press', async ({ app, page, player }) => {
        await page.setViewportSize({ width: 700, height: 800 });
        await expect(player.full).toBeInViewport({ ratio: 0.9 });
        await player.collapse();
        await screen.startSelecting();
        await screen.checkbox('Alpha').click();

        // The drawer over the selection, with a text in its field.
        const filter = app.drawer.getByPlaceholder(t('playlists.searchPlaceholder'));
        await page.keyboard.press('Control+k');
        await expect(filter).toBeFocused();
        await page.keyboard.type('zz');
        await page.keyboard.press('Escape');
        await expect(filter).toHaveValue('');
        await expect(filter).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(app.navigation).toBeHidden();
        await expect(screen.checkbox('Alpha')).toBeChecked();
        await page.keyboard.press('Escape');
        await expect(screen.checkbox('Alpha')).not.toBeChecked();
        await page.keyboard.press('Escape');
        await expect(screen.checkbox('Alpha')).toBeHidden();

        // The volume over the player's sheet.
        const main = page.locator('main');
        const volume = player.full.getByRole('slider', { name: t('player.volume'), exact: true });
        await player.expand();
        await player.full.getByRole('button', { name: textPattern('player.volumeLevel') }).click();
        await expect(volume).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(volume).toBeHidden();
        await expect(main).toHaveAttribute('inert');
        await page.keyboard.press('Escape');
        await expect(main).not.toHaveAttribute('inert');
    });

    test('the menus, the buttons and the search field tell the keys', async ({ app, page }) => {
        const key = (item: string) => app.menuItem(item).locator('kbd');
        await screen
            .row('Alpha')
            .getByRole('button', { name: t('playlist.itemActions') })
            .click();
        await expect(key(t('playlist.enqueue'))).toHaveText('Q');
        await expect(key(t('queue.remove'))).toHaveText('Alt+Q');
        await expect(key(t('playlist.removeFromPlaylist'))).toHaveText('Del');
        await expect(key(t('playlist.deleteFromDisk'))).toHaveText('Shift+Del');
        await expect(key(t('playlist.enqueueFirst'))).toHaveCount(0);
        // Nothing of the track is in the queue to take out.
        await expect(app.menuItem(t('queue.remove'))).toBeDisabled();
        await page.keyboard.press('Escape');

        await screen.toolbarButton(t('playlist.more')).click();
        await expect(key(t('search.title'))).toHaveText('Ctrl+F');
        await expect(key(t('playlist.removeNonExistent'))).toHaveText('Shift+E');
        await page.keyboard.press('Escape');

        await screen.toolbarButton(t('playlist.add')).click();
        await expect(key(t('playlist.upload'))).toHaveText('Ins');
        await expect(key(t('playlist.uploadFolder'))).toHaveText('Ctrl+Ins');
        await page.keyboard.press('Escape');

        // The items of the toolbar's menus are there while the menus are closed.
        await expect(screen.toolbar.locator('label kbd')).toHaveText('/');
        await screen.startSelecting();
        await expect(screen.toolbarButton(t('playlist.selectAll'))).toHaveAttribute(
            'title',
            `${t('playlist.selectAll')} (Ctrl+A)`,
        );
        await expect(screen.toolbarButton(t('playlist.closeSelection'))).toHaveAttribute(
            'title',
            `${t('playlist.closeSelection')} (Esc)`,
        );

        // The drawer shows the key of its field only when wide; the tooltip tells it always.
        const playlistSearch = app.drawer.locator('label');
        await expect(playlistSearch).toHaveAttribute('title', `${t('playlists.searchPlaceholder')} (Ctrl+K)`);
        await page.setViewportSize({ width: 1299, height: 800 });
        await expect(playlistSearch.locator('kbd')).toBeHidden();
        await page.setViewportSize({ width: 1300, height: 800 });
        await expect(playlistSearch.locator('kbd')).toHaveText('Ctrl+K');
    });
});

test.describe('the keys of the player', () => {
    let playlist: TestPlaylist;
    let screen: PlaylistScreen;
    // What the page asked of the player, by the last part of the address.
    let asked: string[];

    test.beforeEach(async ({ api, app, page, playlists }) => {
        test.skip(app.touch, 'a touch screen has no keyboard');
        // Long enough that no track ends during a test.
        playlist = await playlists.create({ tracks: tracks.map(track => ({ ...track, seconds: 60 })) });
        await api.setPlayer({ shuffle: false, repeat: 'off' });
        await api.play(playlist.id, 0);
        await expect.poll(async () => (await api.player()).state).toBe('playing');
        screen = new PlaylistScreen(app, playlist.name);
        await screen.open();
        asked = [];
        page.on('request', request => {
            const { pathname } = new URL(request.url());
            if (request.method() !== 'GET' && pathname.startsWith('/api/v1/player'))
                asked.push(pathname.split('/').at(-1)!);
        });
    });

    test.afterEach(async ({ api }) => {
        await api.setPlayer({ shuffle: false, repeat: 'off' });
    });

    test('S and R act with the focus in a list or in the player, while their buttons are in view', async ({
        api,
        app,
        page,
        player,
    }) => {
        const modes = async () => {
            const { shuffle, repeat } = await api.player();
            return { shuffle, repeat };
        };
        await expect(player.shuffleButton).toHaveAttribute('title', `${t('player.shuffle')} (S)`);
        await expect(player.repeatButton).toHaveAttribute('title', `${t('player.repeat')} (R)`);
        await screen.row('Bravo').click();
        await page.keyboard.press('s');
        await expect.poll(modes).toEqual({ shuffle: true, repeat: 'off' });
        // A letter typed elsewhere is no command: in the drawer, or with the focus nowhere.
        asked = [];
        await app.playlistLink(playlist.name).focus();
        await page.keyboard.press('r');
        await page.evaluate(() => (document.activeElement as HTMLElement).blur());
        await page.keyboard.press('s');
        await player.positionSlider.focus();
        await page.keyboard.press('r');
        await expect.poll(modes).toEqual({ shuffle: true, repeat: 'playlist' });
        expect(asked).toHaveLength(1);
        // The client sends the other state than the one it knows, which the player's
        // event may yet have to bring: the key is pressed until the player has it.
        await player.positionSlider.focus();
        await expect(async () => {
            await page.keyboard.press('s');
            await expect.poll(modes, { timeout: 2000 }).toEqual({ shuffle: false, repeat: 'playlist' });
        }).toPass();

        // A window too narrow for the panel has the buttons in the player: with it
        // down, they are out of view.
        await page.setViewportSize({ width: 1000, height: 800 });
        await player.collapse();
        asked = [];
        await page.keyboard.press('s');
        await page.keyboard.press('r');
        await player.expand();
        expect(asked).toEqual([]);
        // The sheet come to rest has the focus the mini player lost, and the keys with it.
        await expect(player.full.locator(':focus')).toHaveCount(1);
        await page.keyboard.press('s');
        await expect.poll(modes).toEqual({ shuffle: true, repeat: 'playlist' });
    });

    test('a letter is the one the layout types, and without Latin letters the one of its place', async ({
        api,
        page,
    }) => {
        const press = (key: string, code: string) =>
            page.evaluate(
                init => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { ...init, bubbles: true })),
                { key, code },
            );
        await screen.row('Bravo').click();
        await press('ы', 'KeyS');
        await expect.poll(async () => (await api.player()).shuffle).toBe(true);
        // Dvorak has O in the place of S, and R in the place of O.
        await press('o', 'KeyS');
        await press('r', 'KeyO');
        await expect.poll(async () => (await api.player()).repeat).toBe('playlist');
        expect(asked).toEqual(['player', 'player']);
    });

    test('Space pauses and resumes wherever nothing has a use of its own for it', async ({
        api,
        app,
        page,
        player,
    }) => {
        const state = async () => (await api.player()).state;
        // The button that does what the key would tells it.
        const tells = (button: Locator, name: string) => expect(button).toHaveAttribute('title', `${name} (Space)`);
        await tells(player.pauseButton(), t('player.pause'));
        await screen.row('Bravo').click();
        await page.keyboard.press('Space');
        await expect.poll(state).toBe('paused');
        await tells(player.playButton(), t('player.play'));
        await app.playlistLink(playlist.name).focus();
        await page.keyboard.press('Space');
        await expect.poll(state).toBe('playing');
        await tells(player.pauseButton(), t('player.pause'));

        // With the checkboxes shown it is the list's.
        asked = [];
        await screen.startSelecting();
        await screen.row('Bravo').click();
        await expect(screen.checkbox('Bravo')).toBeChecked();
        await page.keyboard.press('Space');
        await expect(screen.checkbox('Bravo')).not.toBeChecked();
        await page.keyboard.press('Escape');
        await expect(screen.checkbox('Bravo')).toBeHidden();
        expect(asked).toEqual([]);
        await page.keyboard.press('Space');
        await expect.poll(state).toBe('paused');
    });

    test('Space presses a button the keyboard came to, not one a click left the focus on', async ({
        api,
        page,
        player,
    }) => {
        const index = async () => (await api.player()).track?.index;
        await player.nextButton.click();
        await expect.poll(index).toBe(1);
        await page.keyboard.press('Space');
        await expect.poll(async () => (await api.player()).state).toBe('paused');
        expect(asked).toEqual(['next', 'pause']);

        await player.pauseButton().focus();
        await page.keyboard.press('Tab');
        await expect(player.nextButton).toBeFocused();
        await page.keyboard.press('Space');
        await expect.poll(index).toBe(2);
        expect(asked).toEqual(['next', 'pause', 'next']);
    });
});

test.describe('the keys on a touch screen', () => {
    test('are told only once a keyboard is used', async ({ app, page, playlists }) => {
        test.skip(!app.touch, 'a computer has a keyboard');
        const playlist = await playlists.create({ tracks });
        const screen = new PlaylistScreen(app, playlist.name);
        await screen.open();
        const actions = screen.row('Alpha').getByRole('button', { name: t('playlist.itemActions') });
        await actions.click();
        await expect(app.menuItem(t('playlist.enqueue'))).toBeVisible();
        await expect(page.locator('kbd')).toHaveCount(0);
        await page.keyboard.press('Escape');
        await actions.click();
        await expect(app.menuItem(t('playlist.enqueue')).locator('kbd')).toHaveText('Q');
    });
});
