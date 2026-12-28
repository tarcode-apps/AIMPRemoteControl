import type { Locator } from '@playwright/test';
import type { TestPlaylist } from '@plugin-tests/fixtures';
import { expect, test, withPluginSettings } from './fixtures';
import { textBaseline, type App } from './pages/app';
import { PlaylistScreen } from './pages/playlist-screen';
import { t } from './strings';

// The categories of the macros by the names of the player's English, which the tests run it in.
const categories = { file: 'File', metadata: 'Meta' };

const previewOf = (app: App) => app.dialog.getByRole('group', { name: t('playlistSettings.preview') });
// The checkbox that makes a group of settings the playlist's own.
const own = (app: App, group: 'grouping' | 'formatting' | 'view') =>
    app.dialog.getByRole('checkbox', { name: t(`playlistSettings.${group}`), exact: true });
const save = async (app: App) => {
    await app.dialogButton(t('actions.ok')).click();
    await expect(app.dialog).toBeHidden();
};

// The player's own "personal settings" of a playlist: its grouping, the
// templates of its lines and its view, each the playlist's own or the player's.
test.describe('personal settings of a playlist', () => {
    let playlist: TestPlaylist;
    let screen: PlaylistScreen;

    test.beforeEach(async ({ app, playlists }) => {
        playlist = await playlists.create({
            tracks: [
                { title: 'One', artist: 'Xavier', folder: 'Album A' },
                { title: 'Two', artist: 'Yvonne', folder: 'Album A' },
            ],
        });
        screen = new PlaylistScreen(app, playlist.name);
        await screen.open();
        await screen.more(t('playlistSettings.title'));
        await expect(app.dialog).toBeVisible();
    });

    test('groups by a template of the list and writes a line by a macro of the menu, shown before it is saved', async ({
        api,
        app,
        page,
    }) => {
        const preview = previewOf(app);
        await expect(preview).toContainText('Album A');

        await own(app, 'grouping').check();
        await app.dialog.getByRole('button', { name: t('templates.groupingTemplates') }).click();
        await app.menuItem('%Artist').click();
        await expect(app.dialog.getByRole('textbox', { name: t('playlistSettings.groupTemplate') })).toHaveValue(
            '%Artist',
        );
        await expect(preview).toContainText('Xavier');
        await expect(preview).not.toContainText('Album A');

        await own(app, 'formatting').check();
        const secondLine = app.dialog.getByRole('textbox', { name: t('playlistSettings.line2') });
        await secondLine.fill('');
        // Each template has its own button of macros; the third is the second line's.
        await app.dialog
            .getByRole('button', { name: t('templates.macros') })
            .nth(2)
            .click();
        await app.menuItem(categories.file).click();
        await page.getByRole('menuitem', { name: /^%FileFormat/ }).click();
        await expect(secondLine).toHaveValue('%FileFormat');
        await expect(preview).toContainText('WAV');

        // Nothing reaches the player before OK.
        expect((await api.playlist(playlist.id))!.grouping.own).toBe(false);
        await save(app);
        await expect
            .poll(async () => (await api.playlist(playlist.id))!.grouping)
            .toEqual({ own: true, enabled: true, template: '%Artist', autoMerge: false, autoCollapse: false });
        expect((await api.playlist(playlist.id))!.formatting.line2).toBe('%FileFormat');
        await expect(screen.list.getByTestId('group-row').first()).toContainText('Xavier');
        await expect(screen.row('One')).toContainText('WAV');
    });

    test('takes the fold buttons off the groups, which still fold by their headings', async ({ api, app }) => {
        await own(app, 'view').check();
        await app.dialog.getByRole('checkbox', { name: t('playlistSettings.showExpandButtons') }).uncheck();
        await save(app);
        await expect.poll(async () => (await api.playlist(playlist.id))!.view.showExpandButtons).toBe(false);

        const heading = screen.list.getByTestId('group-row').first().getByRole('button', { expanded: true });
        await expect(heading).toBeVisible();
        await expect(heading.locator('svg')).toHaveCount(0);
        await heading.click();
        await expect(screen.row('One')).toBeHidden();
    });

    test('shows the general settings again for a group that is handed back', async ({ api, app }) => {
        const view = own(app, 'view');
        const duration = app.dialog.getByRole('checkbox', { name: t('playlistSettings.showDuration') });
        await view.check();
        await duration.uncheck();
        await save(app);
        await expect.poll(async () => (await api.playlist(playlist.id))!.view.showDuration).toBe(false);

        await screen.more(t('playlistSettings.title'));
        await expect(duration).not.toBeChecked();
        await view.uncheck();
        await expect(duration).toBeChecked();
        await expect(duration).toBeDisabled();
        await save(app);
        await expect
            .poll(async () => (await api.playlist(playlist.id))!.view)
            .toMatchObject({ own: false, showDuration: true });
    });

    test('keeps the thumbnails set while the second line they stand under is off', async ({ api, app, events }) => {
        test.skip(!events.abilities.features.thumbnailsSetting, 'the player has no setting for the thumbnails');
        const secondLine = app.dialog.getByRole('checkbox', { name: t('playlistSettings.showSecondLine') });
        const thumbnails = app.dialog.getByRole('checkbox', { name: t('playlistSettings.showThumbnails') });
        await own(app, 'view').check();
        await secondLine.check();
        await thumbnails.check();
        await secondLine.uncheck();
        await expect(thumbnails).toBeChecked();
        await expect(thumbnails).toBeDisabled();
        await save(app);
        await expect
            .poll(async () => (await api.playlist(playlist.id))!.view)
            .toMatchObject({ own: true, showSecondLine: false, showThumbnails: true });

        await screen.more(t('playlistSettings.title'));
        await expect(thumbnails).toBeChecked();
        await expect(thumbnails).toBeDisabled();
        await secondLine.check();
        await expect(thumbnails).toBeChecked();
        await expect(thumbnails).toBeEnabled();
    });

    test('shows the thumbnails with the second line where the player has no setting for them', async ({
        api,
        app,
        events,
    }) => {
        test.skip(events.abilities.features.thumbnailsSetting, 'the player has a setting for the thumbnails');
        const secondLine = app.dialog.getByRole('checkbox', { name: t('playlistSettings.showSecondLine') });
        await expect(app.dialog.getByRole('checkbox', { name: t('playlistSettings.showThumbnails') })).toHaveCount(0);
        await own(app, 'view').check();
        for (const shown of [false, true]) {
            await secondLine.setChecked(shown);
            await save(app);
            await expect
                .poll(async () => (await api.playlist(playlist.id))!.view)
                .toMatchObject({ own: true, showSecondLine: shown, showThumbnails: shown });
            await screen.more(t('playlistSettings.title'));
        }
    });

    test('draws a line at each edge its settings go on under', async ({ app }) => {
        test.skip(app.drawerDocked, 'a wide screen shows all of the settings at once');
        await expect(app.dialog.locator('[data-more-below]')).toBeVisible();
        await expect(app.dialog.locator('[data-more-above]')).toHaveCount(0);
        await app.dialog.getByRole('checkbox', { name: t('playlistSettings.showThumbnails') }).scrollIntoViewIfNeeded();
        await expect(app.dialog.locator('[data-more-above]')).toBeVisible();
    });

    test('keeps the preview as high whatever it shows, with made-up tracks where the playlist has too few', async ({
        app,
    }) => {
        const preview = previewOf(app);
        await expect(preview).toContainText('Two');
        const height = (await preview.boundingBox())!.height;
        await expect(preview).toHaveCSS('padding-top', '0px');
        await own(app, 'grouping').check();
        await app.dialog.getByRole('checkbox', { name: t('playlistSettings.groupMode') }).uncheck();
        // The room of the heading goes to a third row, which the playlist of two does not have.
        await expect(preview).toContainText('Title 3');
        await expect(preview).not.toContainText('Album A');
        expect((await preview.boundingBox())!.height).toBe(height);
        // Rows without a heading over them keep off the edge.
        await expect(preview).toHaveCSS('padding-top', '8px');
    });

    test('keeps the rest of a row in place when the template of a line is emptied', async ({ app }) => {
        const preview = previewOf(app);
        const duration = preview.getByText(/^\d+:\d\d$/).first();
        const number = preview.getByTestId('item-number').first();
        const places = async () => [
            (await duration.boundingBox())!.y,
            app.drawerDocked ? (await number.boundingBox())!.y : 0,
        ];
        await expect(preview).toContainText('Xavier - One');
        const before = await places();

        await own(app, 'formatting').check();
        await app.dialog.getByRole('textbox', { name: t('playlistSettings.line1') }).fill('');
        await expect(preview).not.toContainText('Xavier - One');
        expect(await places()).toEqual(before);
        await app.dialog.getByRole('textbox', { name: t('playlistSettings.line2') }).fill('');
        await expect(preview).not.toContainText('WAV');
        expect(await places()).toEqual(before);
    });

    test('fills a phone with the macros of a category, which the back gesture leaves one level at a time', async ({
        app,
        page,
    }) => {
        test.skip(app.drawerDocked, 'a wide screen opens a category beside the menu');
        await own(app, 'formatting').check();
        await app.dialog
            .getByRole('button', { name: t('templates.macros') })
            .nth(1)
            .click();
        await app.menuItem(categories.metadata).click();
        const macro = page.getByRole('menuitem', { name: /^%Artist/ });
        await expect(macro).toBeVisible();
        const menu = page.locator('[role=menu]:popover-open').first();
        expect(await menu.boundingBox()).toEqual({ x: 0, y: 0, ...page.viewportSize()! });

        await page.goBack();
        await expect(macro).toBeHidden();
        await expect(app.menuItem(categories.metadata)).toBeVisible();
        await page.goBack();
        await expect(app.menuItem(categories.metadata)).toBeHidden();
        await expect(app.dialog).toBeVisible();
    });

    test('stands the preview beside the settings on a phone held sideways, the buttons at the end of the title', async ({
        app,
        page,
    }) => {
        test.skip(app.drawerDocked, 'a phone is what is held sideways');
        // What is typed outlives the turn, as the dialog does.
        await own(app, 'formatting').check();
        const line = app.dialog.getByRole('textbox', { name: t('playlistSettings.line1') });
        await line.fill('%Title');
        await page.setViewportSize({ width: 850, height: 390 });
        await expect(line).toHaveValue('%Title');
        const preview = previewOf(app);
        const grouping = own(app, 'grouping');
        const box = async (of: Locator) => (await of.boundingBox())!;
        await expect.poll(async () => (await box(preview)).x + (await box(preview)).width).toBeLessThan(425 + 1);
        expect((await box(grouping)).x).toBeGreaterThan(425);
        // Level with the first checkbox of the settings, before they are scrolled: the field typed in was brought
        // into view by the turn.
        await grouping.evaluate(box => {
            for (let above = box.parentElement; above; above = above.parentElement) above.scrollTop = 0;
        });
        expect(Math.abs((await box(preview)).y - (await box(grouping)).y)).toBeLessThanOrEqual(1);
        // The buttons and the name of the playlist stand on the line of the title.
        const titleLine = await textBaseline(app.dialog.getByRole('heading'));
        expect(await textBaseline(app.dialogButton(t('actions.ok')))).toBeCloseTo(titleLine, 0);
        expect(await textBaseline(app.dialog.getByText(playlist.name))).toBeCloseTo(titleLine, 0);

        // The settings scroll beside the preview, which stays.
        const last = app.dialog.getByRole('checkbox', { name: t('playlistSettings.showSecondLine') });
        await expect(last).not.toBeInViewport();
        await last.scrollIntoViewIfNeeded();
        await expect(last).toBeInViewport();
        await expect(preview).toBeInViewport({ ratio: 1 });
        // They go on to the edge of the screen, with a line only where they come from.
        const settings = app.dialog.locator('[data-more-above]');
        expect((await box(settings)).y + (await box(settings)).height).toBe(390);
        await expect(settings).toHaveCSS('border-bottom-color', 'rgba(0, 0, 0, 0)');
        await expect(settings).not.toHaveCSS('border-top-color', 'rgba(0, 0, 0, 0)');
        // The line goes on over the preview, from the edge of the screen.
        const beside = preview.locator('..');
        await expect(beside).not.toHaveCSS('border-top-color', 'rgba(0, 0, 0, 0)');
        expect((await box(beside)).x).toBe(0);
        expect((await box(beside)).x + (await box(beside)).width).toBe((await box(settings)).x);
        expect((await box(beside)).y).toBe((await box(settings)).y);

        // The toolbar opens it from the mini player's bar as well, and a turn back leaves it open.
        await app.dialogButton(t('actions.cancel')).click();
        await screen.more(t('playlistSettings.title'));
        await expect(preview).toBeVisible();
        await page.setViewportSize({ width: 400, height: 800 });
        await expect(preview).toBeInViewport({ ratio: 1 });
        await expect(app.dialogButton(t('actions.ok'))).toBeInViewport({ ratio: 1 });
    });

    test('scrolls the preview away with the settings where the keyboard leaves no room for both', async ({
        app,
        page,
    }) => {
        test.skip(app.drawerDocked, 'a phone is what shows a keyboard');
        const preview = previewOf(app);
        await own(app, 'formatting').check();
        const field = app.dialog.getByRole('textbox', { name: t('playlistSettings.line2') });
        await field.focus();

        // The phone upright: the title and the buttons stay, the preview goes.
        await page.setViewportSize({ width: 400, height: 340 });
        await expect(field).toBeInViewport({ ratio: 1 });
        await expect(preview).not.toBeInViewport();
        await expect(app.dialogButton(t('actions.ok'))).toBeInViewport({ ratio: 1 });

        // Held sideways, the keyboard leaves room for the field alone.
        await page.setViewportSize({ width: 850, height: 140 });
        await expect(field).toBeInViewport({ ratio: 1 });
        await expect(preview).not.toBeInViewport();

        await page.setViewportSize({ width: 850, height: 390 });
        await expect(preview).toBeInViewport({ ratio: 1 });
    });

    test('folds the groups not in use and plays at a tempo of its own, with a player that has the two', async ({
        api,
        app,
        events,
    }) => {
        const { groupAutoCollapse, playlistTempo } = events.abilities.features;
        test.skip(!groupAutoCollapse || !playlistTempo, 'the player lacks one of the two settings of a playlist');
        const ownTempo = app.dialog.getByRole('checkbox', { name: t('playlistSettings.ownTempo') });
        const tempo = app.dialog.getByRole('slider', { name: t('effects.names.tempo') });
        await expect(tempo).toHaveCount(0);
        await own(app, 'grouping').check();
        await app.dialog.getByRole('checkbox', { name: t('playlistSettings.collapseGroups') }).check();
        await ownTempo.check();
        await expect(tempo).toHaveValue('1');
        // It comes up under the last checkbox of the dialog, and into view.
        await expect(tempo).toBeInViewport({ ratio: 1 });
        await tempo.fill('1.25');
        await expect(app.dialog.getByText(t('effects.percent', { value: 125 }))).toBeVisible();
        await save(app);
        await expect.poll(async () => (await api.playlist(playlist.id))!.playback.tempo).toBe(1.25);
        expect((await api.playlist(playlist.id))!.grouping).toMatchObject({ own: true, autoCollapse: true });

        await screen.more(t('playlistSettings.title'));
        await expect(tempo).toHaveValue('1.25');
        await ownTempo.uncheck();
        await save(app);
        await expect.poll(async () => (await api.playlist(playlist.id))!.playback.tempo).toBeNull();
    });

    test('leaves the playlist as it was on Cancel', async ({ api, app }) => {
        const before = await api.playlist(playlist.id);
        await own(app, 'view').check();
        await app.dialog.getByRole('checkbox', { name: t('playlistSettings.showDuration') }).uncheck();
        await app.dialogButton(t('actions.cancel')).click();
        await expect(app.dialog).toBeHidden();
        expect(await api.playlist(playlist.id)).toEqual(before);
    });
});

test.describe('with a playback mode of its own in each playlist', () => {
    withPluginSettings({}, { ownPlaybackModes: true });

    test('sets the shuffle of the playlist in its settings', async ({ api, app, events, playlists }) => {
        test.skip(!events.abilities.playlistShuffle, 'the player tells no shuffle of a playlist');
        const playlist = await playlists.create({ tracks: 1 });
        const before = (await api.playlist(playlist.id))!.playback.shuffle;
        expect(before).toBe(false);
        const screen = new PlaylistScreen(app, playlist.name);
        await screen.open();
        await screen.more(t('playlistSettings.title'));
        await app.dialog.getByRole('checkbox', { name: t('playlistSettings.shuffle') }).setChecked(!before);
        await save(app);
        await expect.poll(async () => (await api.playlist(playlist.id))!.playback.shuffle).toBe(!before);
    });
});
