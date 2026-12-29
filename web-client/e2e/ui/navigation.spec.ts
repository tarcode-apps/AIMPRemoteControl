import type { Page } from '@playwright/test';
import type { TestPlaylist } from '@plugin-tests/fixtures';
import os from 'node:os';
import { expect, test } from './fixtures';
import type { ListScreen } from './pages/list-screen';
import { PlaylistScreen } from './pages/playlist-screen';
import { t } from './strings';

// The browser's back, which a mobile's back gesture is: it closes what is open
// over a screen first, then walks second screen → main screen → player, as AIMP
// for Android does. Then the keyboard's way around: the drawer, the search and
// the screen they open.
test.describe('navigation', () => {
    let playlist: TestPlaylist;
    let screen: PlaylistScreen;
    const focusInDrawer = (page: Page) =>
        page.evaluate(() => document.activeElement?.closest('[data-testid="drawer"]') !== null);

    test.beforeEach(async ({ app, playlists }) => {
        // The first is long enough not to end during a test.
        playlist = await playlists.create({
            tracks: [{ title: 'Alpha', seconds: 60 }, { title: 'Bravo' }, { title: 'Charlie' }],
        });
        screen = new PlaylistScreen(app, playlist.name);
        await screen.open();
    });

    test('back leaves a second screen for the main one, then for the player', async ({ app, page, player }) => {
        await app.openScreen(t('screens.queue'), t('queue.title'));
        await page.goBack();
        await expect(screen.row('Alpha')).toBeInViewport();
        if (app.playerDocked) return;
        await page.goBack();
        await expect(player.full).toBeInViewport({ ratio: 0.9 });
    });

    test('back closes a search, then a selection, before leaving the screen', async ({ app, page }) => {
        await screen.search('brav');
        await expect(screen.row('Alpha')).toBeHidden();
        await page.goBack();
        await expect(screen.row('Alpha')).toBeVisible();

        await screen.startSelecting();
        await page.goBack();
        await expect(screen.toolbarButton(t('playlist.select'))).toBeVisible();
        await expect(screen.row('Alpha')).toBeInViewport();
        await expect(app.heading.or(screen.tab)).toBeVisible();
    });

    test('back closes the drawer', async ({ app, page }) => {
        test.skip(app.drawerDocked, 'a docked drawer does not close');
        await app.openDrawer();
        await page.goBack();
        await expect(app.navigation).toBeHidden();
        await expect(screen.row('Alpha')).toBeInViewport();
    });

    test('back closes a dialog, and one closed by its button leaves nothing for back', async ({ app, page }) => {
        // Where the drawer is docked it is there over a second screen, which back then leaves; a modal one is
        // opened over the main screen, and back then closes it.
        if (app.drawerDocked) await app.openScreen(t('screens.queue'), t('queue.title'));
        await app.openDrawer();
        const card = app.navigation.getByRole('button').filter({ hasText: os.hostname() });
        await card.click();
        await expect(app.dialog).toBeVisible();
        await page.goBack();
        await expect(app.dialog).toBeHidden();
        await expect(app.navigation).toBeInViewport();

        await card.click();
        await app.dialog.getByRole('button', { name: t('actions.close') }).click();
        await expect(app.dialog).toBeHidden();
        // The next back goes on as if the dialog had never been there.
        await page.goBack();
        if (app.drawerDocked) await expect(screen.row('Alpha')).toBeInViewport();
        else await expect(app.navigation).toBeHidden();
    });

    test('a dialog over the drawer keeps a swipe and Escape to itself', async ({ app, page }) => {
        test.skip(app.drawerDocked, 'a docked drawer is not dragged');
        await app.openDrawer();
        await app.navigation.getByRole('button').filter({ hasText: os.hostname() }).click();
        await expect(app.dialog).toBeVisible();
        const dragged = await app.dialog.evaluate(async dialog => {
            const box = dialog.getBoundingClientRect();
            const pointer = (x: number, buttons: number) => ({
                bubbles: true,
                pointerId: 7,
                pointerType: 'touch',
                isPrimary: true,
                clientX: x,
                clientY: box.y + box.height / 2,
                buttons,
            });
            const start = box.x + box.width / 2;
            dialog.dispatchEvent(new PointerEvent('pointerdown', pointer(start, 1)));
            await new Promise(resolve => setTimeout(resolve, 50));
            window.dispatchEvent(new PointerEvent('pointermove', pointer(start - 80, 1)));
            await new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 50)));
            const offset = document.querySelector('[style*="--drawer-offset"]') !== null;
            window.dispatchEvent(new PointerEvent('pointerup', pointer(start - 80, 0)));
            return offset;
        });
        expect(dragged).toBe(false);
        await page.keyboard.press('Escape');
        await expect(app.dialog).toBeHidden();
        // The drawer's class goes at once with the drawer, which is still in view as it slides away.
        await expect(page.locator('body')).toHaveClass(/\bdrawer-open\b/);
    });

    // As Android's web view ends a touch the system takes for its back gesture:
    // with a touchcancel and no pointercancel.
    test('a touch cancelled without its pointer ends the drag it began', async ({ app, page }) => {
        test.skip(app.drawerDocked, 'a docked drawer is not dragged');
        await app.openDrawer();
        const dragged = () => page.evaluate(() => document.querySelector('[style*="--drawer-offset"]') !== null);
        await app.drawer.evaluate(async drawer => {
            const box = drawer.getBoundingClientRect();
            const pointer = (x: number, buttons: number) => ({
                bubbles: true,
                pointerId: 7,
                pointerType: 'touch',
                isPrimary: true,
                clientX: x,
                clientY: box.y + box.height / 2,
                buttons,
            });
            drawer.dispatchEvent(new PointerEvent('pointerdown', pointer(box.right - 20, 1)));
            await new Promise(resolve => setTimeout(resolve, 50));
            window.dispatchEvent(new PointerEvent('pointermove', pointer(box.right - 80, 1)));
        });
        await expect.poll(dragged).toBe(true);
        await page.evaluate(() => window.dispatchEvent(new TouchEvent('touchcancel', { touches: [] })));
        await expect.poll(dragged).toBe(false);
        await expect(app.navigation).toBeInViewport();
    });

    test('a second screen opened by its address keeps its place on reload, and back leads home', async ({
        app,
        page,
    }) => {
        await app.goto('/timer/');
        // Opened by its address, the screen first gets the player put under it: the
        // history is settled once the address is back.
        await expect(app.heading).toHaveText(t('screens.timer'));
        await expect(page).toHaveURL(/\/timer\/$/);
        await page.reload();
        await expect(app.heading).toHaveText(t('screens.timer'));
        if (app.drawerDocked) await page.goBack();
        else await app.backButton.click();
        // Home is the main screen, on whichever playlist the player has selected.
        await expect(app.main.getByRole('listbox').first()).toBeVisible();
        await expect(page).toHaveURL(/\/$/);
    });

    test('the docked drawer opens a screen from the track information with no other shown between', async ({
        api,
        app,
        page,
        player,
    }) => {
        // On a mobile too: a tablet's window, where the player is still a sheet.
        if (!app.drawerDocked) await page.setViewportSize({ width: 1000, height: 800 });
        await api.enqueue(playlist.id, [0]);
        // What was on screen, frame by frame, while `open` led to a screen.
        const shownWhile = async (open: () => Promise<void>) => {
            const seen = await page.evaluateHandle(() => {
                const sheet = document.querySelector('[data-testid="now-playing"]')!.parentElement!;
                const seen = { screens: [] as string[], frame: 0 };
                const look = () => {
                    const { position, display, transform } = getComputedStyle(sheet);
                    const covers = position === 'fixed' && display !== 'none' && new DOMMatrix(transform).m42 < 1;
                    const screen = covers ? 'player' : (document.querySelector('main h1')?.textContent ?? '');
                    if (seen.screens.at(-1) !== screen) seen.screens.push(screen);
                    seen.frame = requestAnimationFrame(look);
                };
                look();
                return seen;
            });
            await open();
            return seen.evaluate(({ screens, frame }) => {
                cancelAnimationFrame(frame);
                return screens;
            });
        };
        const openPlaylist = async () => {
            await app.navigationLink(playlist.name).or(app.navigation.getByText(playlist.name)).first().click();
            await expect(screen.row('Alpha')).toBeInViewport();
        };
        const info = t('trackInfo.title');
        const timer = t('screens.timer');
        const favorites = t('screens.favorites');
        const openInfo = async (list: ListScreen = screen) => {
            await list.rowAction('Alpha', t('trackInfo.open'));
            await expect(app.heading).toHaveText(info);
        };
        const openInfoFromQueue = async () => openInfo(await app.openListScreen(t('screens.queue'), t('queue.title')));
        const openInfoFromPlayer = async () => {
            await player.chooseFromTrackMenu(t('trackInfo.open'));
            await expect(app.heading).toHaveText(info);
        };

        await openInfo();
        expect(await shownWhile(() => app.openScreen(timer))).toEqual([info, timer]);
        await page.goBack();
        await expect(screen.row('Alpha')).toBeInViewport();

        await openInfo();
        await page.reload();
        await expect(app.heading).toHaveText(info);
        expect(await shownWhile(() => app.openScreen(favorites))).toEqual([info, favorites]);

        await openInfoFromQueue();
        expect(await shownWhile(() => app.openScreen(timer))).toEqual([info, timer]);
        await page.goBack();
        await expect(app.heading).toHaveText(favorites);

        // To a main screen from there the queue is not even gone through: the browser
        // would show its address.
        const passed = await page.evaluateHandle(() => {
            const passed: string[] = [];
            window.addEventListener('popstate', () => passed.push(window.location.pathname), { capture: true });
            return passed;
        });
        await openInfoFromQueue();
        expect(await shownWhile(openPlaylist)).toEqual([info, playlist.name]);
        await openInfoFromQueue();
        expect(await shownWhile(() => app.openScreen(favorites))).toEqual([info, favorites]);
        // Once each time, as the menu closes before the information opens; the app
        // keeps the back that ends on the main screen to itself.
        expect(await passed.jsonValue()).toEqual(['/queue/', '/queue/']);

        await api.play(playlist.id, 0);
        if (!app.playerDocked) await player.expand();
        await openInfoFromPlayer();
        expect(await shownWhile(() => app.openScreen(timer))).toEqual([info, timer]);
        await page.goBack();
        await expect(app.heading).toHaveText(favorites);
        if (app.playerDocked) return;
        await expect(player.mini).toBeInViewport();
        await page.goBack();
        await expect(player.full).toBeInViewport({ ratio: 0.9 });

        await openInfoFromPlayer();
        expect(await shownWhile(openPlaylist)).toEqual([info, playlist.name]);
        await page.goBack();
        await expect(player.full).toBeInViewport({ ratio: 0.9 });
    });

    test('the playlists are one stop of the Tab key, which the arrows walk', async ({ app, page }) => {
        test.skip(app.touch, 'a mobile has no keyboard');
        // From the last control above the list, the selected playlist takes the stop;
        // the next Tab leaves the drawer.
        await app.drawer.getByRole('button', { name: t('playlists.create') }).focus();
        await page.keyboard.press('Tab');
        await expect(app.playlistLink(playlist.name)).toBeFocused();
        await page.keyboard.press('Tab');
        expect(await focusInDrawer(page)).toBe(false);
        // The row last walked to keeps the stop.
        await page.keyboard.press('Shift+Tab');
        await expect(app.playlistLink(playlist.name)).toBeFocused();
        await page.keyboard.press('ArrowUp');
        await expect(app.playlistLink('Default')).toBeFocused();
        await page.keyboard.press('Tab');
        expect(await focusInDrawer(page)).toBe(false);
        await page.keyboard.press('Shift+Tab');
        await expect(app.playlistLink('Default')).toBeFocused();
    });

    test('Enter in the drawer puts the focus into the screen it opens', async ({ app, page }) => {
        test.skip(app.touch, 'a mobile has no keyboard');
        // A playlist by its link, and by the search.
        await app.playlistLink('Default').focus();
        await page.keyboard.press('Enter');
        await expect(app.main.getByRole('listbox', { name: 'Default' })).toBeFocused();
        const search = app.drawer.getByPlaceholder(t('playlists.searchPlaceholder'));
        await search.fill(playlist.name);
        await search.press('Enter');
        await expect(screen.list).toBeFocused();
        // A screen of the tools.
        await app.navigationLink(t('screens.queue')).focus();
        await page.keyboard.press('Enter');
        await expect(app.listScreen(t('screens.queue')).list).toBeFocused();
        // One without a list takes the focus itself.
        await app.navigationLink(t('screens.timer')).focus();
        await page.keyboard.press('Enter');
        await expect(app.heading).toHaveText(t('screens.timer'));
        expect(await focusInDrawer(page)).toBe(false);
    });

    test('the slash puts the focus in the search, Ctrl+K in the playlists, and Escape brings it back', async ({
        api,
        app,
        page,
    }) => {
        test.skip(app.touch, 'a mobile has no keyboard');
        // The cursor on Bravo, whose position the search gives to Charlie, is no
        // cursor in the search: Enter plays the first match. The search looks at the
        // folder's name too, which is the test's, so the word is one it lacks.
        await screen.row('Bravo').click();
        await page.keyboard.press('/');
        await expect(screen.searchField).toBeFocused();
        await page.keyboard.type('ha');
        await expect(screen.row('Bravo')).toBeHidden();
        await expect(screen.row('Charlie')).toBeVisible();
        // Enter plays the first match and leaves the focus in the field; the arrows
        // walk into the list, past the group's header.
        await page.keyboard.press('Enter');
        await expect.poll(async () => (await api.player()).track?.index).toBe(0);
        await expect(screen.searchField).toBeFocused();
        await page.keyboard.press('ArrowDown');
        await expect(screen.list).toBeFocused();
        await page.keyboard.press('ArrowDown');
        await expect(screen.row('Alpha')).toHaveAttribute('aria-selected', 'true');
        await page.keyboard.press('/');
        await expect(screen.searchField).toBeFocused();
        // Ctrl+K works from a field too, and Escape leads back to that field.
        await page.keyboard.press('Control+k');
        await expect(app.drawer.getByPlaceholder(t('playlists.searchPlaceholder'))).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(screen.searchField).toBeFocused();
        // Escape clears the text first, then leaves the field for where the focus was.
        await page.keyboard.press('Escape');
        await expect(screen.row('Bravo')).toBeVisible();
        await expect(screen.searchField).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(screen.list).toBeFocused();

        await page.keyboard.press('Control+k');
        await expect(app.drawer.getByPlaceholder(t('playlists.searchPlaceholder'))).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(screen.list).toBeFocused();

        // A screen without a search leaves the slash alone.
        await app.goto('/timer/');
        await expect(app.heading).toHaveText(t('screens.timer'));
        await page.keyboard.press('/');
        await expect(page.locator('input:focus')).toHaveCount(0);
    });
});
