import type { Locator } from '@playwright/test';
import { expect, test } from './fixtures';
import { textBaseline } from './pages/app';
import { PlayerPanel } from './pages/player-panel';
import { PlaylistScreen } from './pages/playlist-screen';
import { t, textPattern } from './strings';

test.describe('playlists', () => {
    test('a mouse scrolls the drawer as it does a playlist, a finger by the scrollbar of its own', async ({
        app,
        page,
        playlists,
    }) => {
        const names = Array.from({ length: 20 }, (_, i) => `rc-e2e Drawer ${String(i + 1).padStart(2, '0')}`);
        for (const name of names) await playlists.create({ name });
        await new PlaylistScreen(app, names[0]).open();
        await app.openDrawer();
        const last = app.playlistLink(names[names.length - 1]);
        await expect(last).toBeAttached();
        const thumb = app.drawer.getByTestId('scroll-thumb');
        if (!app.drawerDocked) return expect(thumb).toBeHidden();

        await expect(thumb).toBeVisible();
        await expect(last).not.toBeInViewport();
        const bar = (await app.drawer.getByTestId('scroll-bar').boundingBox())!;
        // The rows stand clear of it.
        const row = (await app.playlistLink(names[0]).boundingBox())!;
        expect(bar.x - (row.x + row.width)).toBeGreaterThanOrEqual(2);
        // The thumb is as much of the bar as is seen of the list, and so moves no faster than the list does.
        const seen = await app.navigation.evaluate(nav => nav.parentElement!.clientHeight / nav.clientHeight);
        expect(seen).toBeGreaterThan(0.5);
        expect((await thumb.boundingBox())!.height / bar.height).toBeCloseTo(seen, 2);
        const colour = () => thumb.evaluate(element => getComputedStyle(element, '::before').backgroundColor);
        const atRest = await colour();
        await page.mouse.move(bar.x - 100, bar.y + 300);
        await page.mouse.wheel(0, 20);
        await expect.poll(colour).not.toBe(atRest);
        await expect.poll(colour).toBe(atRest);

        // Pressed just past its end, a long thumb is taken as near to it, with no leap: 5px from its stroke, which
        // ends 3px before the thumb does, it moves by twice that.
        await app.navigation.evaluate(nav => nav.parentElement!.scrollTo({ top: 0 }));
        await expect.poll(async () => (await thumb.boundingBox())!.y).toBe(bar.y);
        await page.mouse.click(bar.x + bar.width / 2, bar.y + (await thumb.boundingBox())!.height + 2);
        const moved = (await thumb.boundingBox())!.y - bar.y;
        expect(Math.abs(moved - 10)).toBeLessThan(1.5);

        await page.mouse.move(bar.x + bar.width / 2, bar.y + bar.height - 5);
        await page.mouse.down();
        await expect(last).toBeInViewport();
        await page.mouse.move(bar.x + bar.width / 2, bar.y, { steps: 5 });
        await expect(last).not.toBeInViewport();
        await page.mouse.up();

        // The thumb goes with what makes the list long.
        await app.drawer.getByPlaceholder(t('playlists.searchPlaceholder')).fill(names[0]);
        await expect(last).toHaveCount(0);
        await expect(thumb).toHaveCount(0);
    });

    test('the search of playlists leads on to the tracks', async ({ app, page, playlists }) => {
        const playlist = await playlists.create({ name: 'rc-e2e Heron', tracks: [{ title: 'Quokka heron' }] });
        await new PlaylistScreen(app, playlist.name).open();
        await app.openDrawer();
        const field = app.drawer.getByPlaceholder(t('playlists.searchPlaceholder'));
        const tracks = (text: string) =>
            app.navigation.getByRole('link', { name: t('playlists.searchTracks', { text }), exact: true });
        const results = app.listScreen(t('search.title'));

        await expect(app.navigation.getByRole('link', { name: textPattern('playlists.searchTracks') })).toHaveCount(0);
        await field.fill(' heron ');
        await expect(app.playlistLink(playlist.name)).toBeVisible();
        await tracks('heron').click();
        await expect(results.row('Quokka heron')).toBeVisible();
        if (!app.drawerDocked) await expect(app.navigation).not.toBeInViewport();
        // The screen of the search has a field of its own.
        await expect(tracks('heron')).toHaveCount(0);

        // Back comes to the playlist, and Enter without a playlist found goes on too.
        await page.goBack();
        await expect(new PlaylistScreen(app, playlist.name).row('Quokka heron')).toBeVisible();
        await app.openDrawer();
        await field.fill('quokka');
        await expect(app.navigation.getByText(t('playlists.notFound'))).toBeVisible();
        await expect(tracks('quokka')).toBeVisible();
        await field.press('Enter');
        await expect(results.row('Quokka heron')).toBeVisible();
    });

    test('text in the search puts the clear button where the create button was', async ({ app, playlists }) => {
        const playlist = await playlists.create();
        await new PlaylistScreen(app, playlist.name).open();
        await app.openDrawer();
        const create = app.navigation.getByRole('button', { name: t('playlists.create') });
        const clear = app.navigation.getByRole('button', { name: t('playlist.closeSearch') });
        const search = app.drawer.getByPlaceholder(t('playlists.searchPlaceholder'));
        await expect(create).toBeVisible();
        await expect(clear).toHaveCount(0);
        await search.fill(playlist.name);
        await expect(create).toHaveCount(0);
        // The one takes the other's place exactly, measured once the drawer's slide is over.
        await app.drawer.evaluate(drawer => Promise.all(drawer.getAnimations().map(animation => animation.finished)));
        const box = await clear.boundingBox();
        await search.fill('');
        expect(await create.boundingBox()).toEqual(box);
        await search.fill(playlist.name);
        await clear.click();
        await expect(search).toHaveValue('');
        await expect(create).toBeVisible();
    });

    test('a new playlist is created, renamed and deleted', async ({ api, app, playlists }, testInfo) => {
        const name = `rc-e2e new ${testInfo.project.name}`;
        const renamed = `${name} renamed`;
        playlists.adopt(name);
        playlists.adopt(renamed);
        const existing = await playlists.create();
        await new PlaylistScreen(app, existing.name).open();

        await app.openDrawer();
        await app.navigation.getByRole('button', { name: t('playlists.create') }).click();
        await expect(app.dialog).toContainText(t('playlists.name'));
        await app.dialog.getByRole('textbox').fill(name);
        await app.dialogButton(t('actions.ok')).click();
        await expect(app.dialog).toBeHidden();
        await expect.poll(async () => (await api.playlists()).some(p => p.name === name)).toBe(true);
        const created = new PlaylistScreen(app, name);
        await expect(app.drawerDocked ? app.heading : created.tab).toHaveText(name);

        await app.openDrawer();
        await app.chooseFromMenu(app.playlistMenuButton(name), t('playlists.rename'));
        await expect(app.dialogButton(t('actions.ok'))).toBeDisabled();
        await app.dialog.getByRole('textbox').fill(renamed);
        await app.dialogButton(t('actions.ok')).click();
        await expect.poll(async () => (await api.playlists()).some(p => p.name === renamed)).toBe(true);

        await app.openDrawer();
        await app.chooseFromMenu(app.playlistMenuButton(renamed), t('playlists.remove'));
        await expect(app.dialog).toContainText(t('playlists.removeConfirm', { name: renamed }));
        await app.dialogButton(t('actions.delete')).click();
        await expect.poll(async () => (await api.playlists()).some(p => p.name === renamed)).toBe(false);
        await expect(app.playlistLink(renamed)).toHaveCount(0);
    });

    test('the More menu renames the playlist on screen', async ({ api, app, playlists }) => {
        const playlist = await playlists.create();
        const screen = new PlaylistScreen(app, playlist.name);
        await screen.open();
        const renamed = `${playlist.name} 2`;
        await screen.more(t('playlists.rename'));
        await app.dialog.getByRole('textbox').fill(renamed);
        await app.dialogButton(t('actions.ok')).click();
        await expect.poll(async () => (await api.playlist(playlist.id))?.name).toBe(renamed);
    });

    test('the rename dialog outlives a turn of the phone and stays whole over its keyboard', async ({
        app,
        page,
        playlists,
    }) => {
        test.skip(app.drawerDocked, 'a phone is what is turned');
        const playlist = await playlists.create();
        const screen = new PlaylistScreen(app, playlist.name);
        await screen.open();
        await screen.more(t('playlists.rename'));
        const field = app.dialog.getByRole('textbox');
        await field.fill('Typed before the turn');
        const whole = [app.dialog.getByRole('heading'), field, app.dialogButton(t('actions.ok'))];

        await page.setViewportSize({ width: 850, height: 390 });
        await expect(field).toHaveValue('Typed before the turn');
        for (const part of whole) await expect(part).toBeInViewport({ ratio: 1 });
        const bottom = async (of: Locator) => (await of.boundingBox())!.y + (await of.boundingBox())!.height;
        expect((await bottom(app.dialog)) - (await bottom(field))).toBeGreaterThanOrEqual(16);
        const heading = (await app.dialog.getByRole('heading').boundingBox())!;
        expect(heading.y - (await app.dialog.boundingBox())!.y).toBeGreaterThanOrEqual(18);
        expect(await textBaseline(app.dialogButton(t('actions.ok')))).toBeCloseTo(
            await textBaseline(app.dialog.getByRole('heading')),
            0,
        );

        // What the keyboard leaves of a phone held sideways, the status bar's room with it.
        await page.setViewportSize({ width: 850, height: 144 });
        for (const part of whole) await expect(part).toBeInViewport({ ratio: 1 });

        // With less than the dialog needs, the field is what stays in view. The dialog keeps its height: the
        // window scrolls the rest of it into view.
        await page.setViewportSize({ width: 850, height: 100 });
        await expect(field).toBeInViewport({ ratio: 1 });
        await app.dialog.evaluate(dialog => dialog.scrollTo({ top: 0 }));
        await expect(app.dialog.getByRole('heading')).toBeInViewport({ ratio: 1 });
        // The page under it, taller than what is left of the window, has nothing to scroll by.
        const pageHeight = () => page.evaluate(() => document.documentElement.scrollHeight);
        expect(await pageHeight()).toBe(100);
        await field.press('Escape');
        await expect(app.dialog).toBeHidden();
        expect(await pageHeight()).toBeGreaterThan(100);
        await screen.more(t('playlists.rename'));
        await field.fill('Typed before the turn');

        await page.setViewportSize({ width: 400, height: 800 });
        await expect(field).toHaveValue('Typed before the turn');
    });

    test('a click beside a dialog closes it, and one that began in it does not', async ({ app, page, playlists }) => {
        const playlist = await playlists.create();
        const screen = new PlaylistScreen(app, playlist.name);
        await screen.open();
        await screen.more(t('playlists.rename'));
        const field = app.dialog.getByRole('textbox');
        await field.fill('Typed before the click');

        // Text selected with the mouse, let go beside the dialog.
        await field.hover();
        await page.mouse.down();
        await page.mouse.move(5, 5);
        await page.mouse.up();
        await app.dialog.getByRole('heading').click();
        await expect(field).toHaveValue('Typed before the click');
        await page.mouse.click(5, 5);
        await expect(app.dialog).toBeHidden();

        // Over the keyboard of a phone held sideways the dialog fills the window, its form a card in it.
        await screen.more(t('playlists.rename'));
        await page.setViewportSize({ width: 850, height: 144 });
        await expect(field).toBeInViewport({ ratio: 1 });
        await page.mouse.click(20, 72);
        await expect(app.dialog).toBeHidden();
    });

    test('the drawer finds a playlist by name and opens it', async ({ app, playlists }) => {
        const first = await playlists.create({ name: 'rc-e2e Kestrel', tracks: [{ title: 'Kestrel song' }] });
        const second = await playlists.create({ name: 'rc-e2e Osprey', tracks: [{ title: 'Osprey song' }] });
        await new PlaylistScreen(app, first.name).open();

        await app.openDrawer();
        const filter = app.navigation.getByRole('searchbox');
        await filter.fill('ospr');
        await expect(app.playlistLink(second.name)).toBeVisible();
        await expect(app.playlistLink(first.name)).toBeHidden();
        await filter.press('Enter');
        const screen = new PlaylistScreen(app, second.name);
        await expect(screen.row('Osprey song')).toBeInViewport();

        await app.openDrawer();
        await filter.fill('no such playlist');
        await expect(app.navigation.getByText(t('playlists.notFound'))).toBeVisible();
    });

    test('switching playlists shows their tracks', async ({ app, playlists }) => {
        const first = await playlists.create({ name: 'rc-e2e Heron', tracks: [{ title: 'Heron song' }] });
        const second = await playlists.create({ name: 'rc-e2e Egret', tracks: [{ title: 'Egret song' }] });
        const one = new PlaylistScreen(app, first.name);
        await one.open();
        await expect(one.row('Heron song')).toBeInViewport();
        const two = new PlaylistScreen(app, second.name);
        await two.show();
        await expect(two.row('Egret song')).toBeInViewport();
        await one.show();
        await expect(one.row('Heron song')).toBeInViewport();
    });

    test('a swipe that ends before the page redraws leaves the playlists in place', async ({ app, playlists }) => {
        test.skip(app.drawerDocked, 'a docked drawer has no pager');
        // The last playlist: a swipe on towards the next one stays where it is.
        const last = await playlists.create({ name: 'rc-e2e Plover', tracks: 3 });
        const screen = new PlaylistScreen(app, last.name);
        await screen.open();
        await screen.list.hover();
        // A busy page, such as one drawing a list that still scrolls by inertia,
        // gets the move that starts the drag and the release in one go.
        await screen.list.evaluate(async list => {
            const box = list.getBoundingClientRect();
            const pointer = (x: number, buttons: number) => ({
                bubbles: true,
                pointerId: 7,
                pointerType: 'touch',
                isPrimary: true,
                clientX: x,
                clientY: box.y + box.height / 2,
                buttons,
            });
            list.dispatchEvent(new PointerEvent('pointerdown', pointer(300, 1)));
            await new Promise(resolve => setTimeout(resolve, 50));
            window.dispatchEvent(new PointerEvent('pointermove', pointer(260, 1)));
            window.dispatchEvent(new PointerEvent('pointerup', pointer(260, 0)));
        });
        await expect.poll(async () => Math.round((await screen.list.boundingBox())!.x)).toBe(0);
    });

    test('a lone playlist shows its name and totals for tabs, and no swipe moves it', async ({
        app,
        page,
        playlists,
    }) => {
        test.skip(app.drawerDocked, 'a docked drawer has neither tabs nor a pager');
        const only = await playlists.create({ name: 'rc-e2e Dunlin', tracks: 3 });
        await page.route('**/api/v1/playlists', async route => {
            const response = await route.fetch();
            const all: { id: string }[] = await response.json();
            await route.fulfill({ response, json: all.filter(playlist => playlist.id === only.id) });
        });
        await app.goto('/');
        await new PlayerPanel(app).collapse();
        const screen = new PlaylistScreen(app, only.name);
        await expect(app.heading).toHaveText(only.name);
        await expect(app.subtitle).toBeVisible();
        await expect(app.main.getByRole('tablist')).toHaveCount(0);

        // The page slides in as the screen opens.
        await expect.poll(async () => (await screen.list.boundingBox())!.x).toBe(0);
        const x = await screen.list.evaluate(async list => {
            const box = list.getBoundingClientRect();
            const pointer = (x: number, buttons: number) => ({
                bubbles: true,
                pointerId: 7,
                pointerType: 'touch',
                isPrimary: true,
                clientX: x,
                clientY: box.y + box.height / 2,
                buttons,
            });
            list.dispatchEvent(new PointerEvent('pointerdown', pointer(300, 1)));
            for (const at of [280, 240, 200]) {
                await new Promise(resolve => setTimeout(resolve, 30));
                window.dispatchEvent(new PointerEvent('pointermove', pointer(at, 1)));
            }
            await new Promise(resolve => requestAnimationFrame(resolve));
            const held = list.getBoundingClientRect().x;
            window.dispatchEvent(new PointerEvent('pointerup', pointer(200, 0)));
            return held;
        });
        expect(Math.round(x)).toBe(0);
    });
});
