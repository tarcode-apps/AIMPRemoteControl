import type { TestPlaylist } from '@plugin-tests/fixtures';
import { expect, test } from './fixtures';
import { ListScreen } from './pages/list-screen';
import { PlaylistScreen } from './pages/playlist-screen';
import { t } from './strings';

test.describe('extended search', () => {
    let first: TestPlaylist;
    let second: TestPlaylist;
    let search: ListScreen;

    test.beforeEach(async ({ app, playlists }) => {
        first = await playlists.create({
            name: 'rc-e2e Gannet',
            tracks: [
                { title: 'Zephyr one', seconds: 60 },
                { title: 'Calm', artist: 'Zephyr Band', seconds: 60 },
            ],
        });
        second = await playlists.create({ name: 'rc-e2e Puffin', tracks: [{ title: 'Zephyr two', seconds: 60 }] });
        const screen = new PlaylistScreen(app, first.name);
        await screen.open();
        await screen.more(t('search.title'));
        search = new ListScreen(app, app.main.getByRole('listbox', { name: t('search.title') }));
        await expect(search.list).toBeVisible();
    });

    test('finds tracks in every playlist, grouped by playlist', async () => {
        await expect(search.list.getByText(t('search.prompt'))).toBeVisible();
        await search.search('zephyr');
        await expect(search.groupButton(first.name)).toBeVisible();
        await expect(search.groupButton(second.name)).toBeVisible();
        await expect(search.row('Zephyr one')).toBeVisible();
        await expect(search.row('Zephyr Band')).toBeVisible();
        await expect(search.row('Zephyr two')).toBeVisible();
    });

    test('the heading tells the totals of nothing before a search and without a match', async ({ app }) => {
        test.skip(!app.drawerDocked, 'a phone has the field in place of the heading');
        await expect(app.subtitle).toHaveText('0 / 0:00 / 0 MB');
        const { y } = (await app.heading.boundingBox())!;
        await search.search('zephyr');
        await expect(app.subtitle).toHaveText(/^3 \/ 3:00 \//);
        await search.search('no such track');
        await expect(search.list.getByText(t('playlist.noResults'))).toBeVisible();
        await expect(app.subtitle).toHaveText('0 / 0:00 / 0 MB');
        expect((await app.heading.boundingBox())!.y).toBe(y);
    });

    test('a search in a list goes on in every playlist', async ({ app, page }) => {
        await page.goBack();
        const screen = new PlaylistScreen(app, first.name);
        await screen.search('zephyr');
        await expect(screen.row('Zephyr one')).toBeVisible();
        await screen.toolbarButton(t('search.title')).click();
        await expect(search.searchField).toHaveValue('zephyr');
        await expect(search.row('Zephyr two')).toBeVisible();

        // Back finds the playlist out of its search; the queue has the button too.
        await page.goBack();
        await expect(screen.row('Zephyr one')).toBeVisible();
        await expect(screen.toolbarButton(t('search.title'))).toBeHidden();
        const queue = await app.openListScreen(t('screens.queue'), t('queue.title'));
        await queue.search('zephyr two');
        await queue.toolbarButton(t('search.title')).click();
        await expect(search.row('Zephyr two')).toBeVisible();
    });

    test("a group's menu acts on its matches and folds every group", async ({ api, app }) => {
        await search.search('zephyr');
        // The title and the artist both match in the first playlist.
        await search.groupAction(first.name, t('playlist.enqueue'));
        await expect.poll(async () => (await api.queue()).items.length).toBe(2);

        await search.groupAction(second.name, t('playlist.collapseAll'));
        await expect(search.rows).toHaveCount(0);
        await search.groupAction(first.name, t('playlist.expandAll'));
        await expect(search.rows).toHaveCount(3);

        // The mark of a group, and then that of one match, which goes whatever has become of its playlist.
        const marks = async () => (await api.items(first.id)).items.map(item => item.mark);
        await app.rateFromMenu(search.groupMenuButton(first.name), 3);
        await expect.poll(marks).toEqual([3, 3]);
        await app.rateFromMenu(search.rowMenuButton('Zephyr one'), 4);
        await expect.poll(marks).toEqual([4, 3]);
    });

    test('the menu of a selection marks its tracks in their playlists', async ({ api, app }) => {
        const marks = async (playlist: TestPlaylist) => (await api.items(playlist.id)).items.map(item => item.mark);
        await search.search('zephyr');
        await search.startSelecting();
        await search.row('Zephyr one').click();
        await search.row('Zephyr two').click();
        await app.rateFromMenu(search.toolbarButton(t('playlist.selectedActions')), 5);
        await expect.poll(() => marks(first)).toEqual([5, 0]);
        await expect.poll(() => marks(second)).toEqual([5]);
    });

    test('marks given to one track after another all count, though each changes the playlist', async ({ api, app }) => {
        const marks = async () => (await api.items(first.id)).items.map(item => item.mark);
        await search.search('zephyr');
        const revision = (await api.playlist(first.id))!.revision;
        await app.rateFromMenu(search.rowMenuButton('Zephyr one'), 4);
        // The menu of the next one is opened before the player has told of the change, and its mark is given after.
        await search.rowMenuButton('Zephyr Band').click();
        await app.menuItem(t('rating.title')).click();
        await expect.poll(async () => (await api.playlist(first.id))!.revision).toBeGreaterThan(revision);
        await app.markChoice(3).click();
        await expect.poll(marks).toEqual([4, 3]);
        await expect(app.toast).toBeHidden();
    });

    test('a found track plays, and Go to track shows it in its playlist', async ({ api, app }) => {
        await search.search('zephyr two');
        await search.play('Zephyr two');
        await expect.poll(async () => (await api.player()).track?.playlistId).toBe(second.id);
        await expect(search.row('Zephyr two')).toBeVisible();

        await search.rowAction('Zephyr two', t('playlist.goToTrack'));
        const screen = new PlaylistScreen(app, second.name);
        await expect(screen.row('Zephyr two')).toHaveAttribute('aria-selected', 'true');
    });

    test('the cursor follows the track that plays next', async ({ api }) => {
        await search.search('zephyr');
        await search.play('Zephyr one');
        await expect(search.row('Zephyr one')).toHaveAttribute('aria-selected', 'true');

        await api.command('next');
        await expect(search.row('Zephyr Band')).toHaveAttribute('aria-selected', 'true');
        await expect(search.row('Zephyr one')).toHaveAttribute('aria-selected', 'false');
    });

    test('the fields and the playlists searched can be narrowed', async ({ app }) => {
        await search.search('zephyr');
        await expect(search.row('Zephyr Band')).toBeVisible();

        await search.toolbarButton(t('search.fields')).click();
        await app.dialog.getByRole('checkbox', { name: t('search.field.artist') }).uncheck();
        await app.dialogButton(t('actions.ok')).click();
        await expect(search.row('Zephyr Band')).toBeHidden();
        await expect(search.row('Zephyr one')).toBeVisible();

        await search.more(t('search.playlists'));
        await app.dialog.getByRole('checkbox', { name: first.name, exact: true }).uncheck();
        await app.dialogButton(t('actions.ok')).click();
        await expect(search.row('Zephyr one')).toBeHidden();
        await expect(search.row('Zephyr two')).toBeVisible();
    });
});
