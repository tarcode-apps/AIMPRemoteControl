import type { TestPlaylist } from '@plugin-tests/fixtures';
import { expect, test } from './fixtures';
import { PlaylistScreen } from './pages/playlist-screen';
import { t } from './strings';

// Longer than two of the client's pages of 200 items, so that the last one is
// fetched only when the list comes near it. Short tracks keep the files small;
// the last one, which a test plays, lasts long enough to be seen playing.
const trackCount = 450;

// Titles of one width, so that none is the start of another: a row's text runs
// the title straight into the duration ("Track 0010:00").
const track = (number: number) => `Track ${String(number).padStart(3, '0')}`;

test('a finger takes a long thumb anywhere along it, and the buttons of the rows beside it', async ({
    app,
    page,
    playlists,
}) => {
    test.skip(app.drawerDocked, 'for a finger');
    const { name } = await playlists.create({
        tracks: Array.from({ length: 22 }, (_, i) => ({ title: track(i + 1), folder: i < 11 ? 'early' : 'late' })),
    });
    const screen = new PlaylistScreen(app, name);
    await screen.open();
    await screen.scrollThumb.hover();
    const thumb = (await screen.scrollThumb.boundingBox())!;
    expect(thumb.height).toBeGreaterThan(200);
    for (const from of [15, thumb.height - 15]) {
        await screen.scrollTo(0);
        await expect.poll(async () => (await screen.scrollThumb.boundingBox())!.y).toBe(thumb.y);
        await page.mouse.move(thumb.x + thumb.width - 14, thumb.y + from);
        await page.mouse.down();
        await page.mouse.move(thumb.x + thumb.width - 14, thumb.y + from + 60, { steps: 4 });
        // The group is named at the finger.
        const label = (await screen.scrollLabel.boundingBox())!;
        expect(Math.abs(label.y + label.height - (thumb.y + from + 60))).toBeLessThan(1.5);
        await page.mouse.up();
        expect(Math.abs((await screen.scrollThumb.boundingBox())!.y - thumb.y - 60)).toBeLessThan(1.5);
    }

    await screen.scrollTo(0);
    const button = screen.rows.nth(1).getByRole('button', { name: t('playlist.itemActions') });
    const box = (await button.boundingBox())!;
    // As far to the right as a finger may miss the dots of the button.
    await page.touchscreen.tap(box.x + box.width / 2 + 5, box.y + box.height / 2);
    await expect(page.getByRole('menu')).toBeVisible();
});

test.describe('a long playlist', () => {
    let playlist: TestPlaylist;
    let screen: PlaylistScreen;

    test.beforeEach(async ({ app, playlists }) => {
        playlist = await playlists.create({
            tracks: Array.from({ length: trackCount }, (_, i) => ({
                title: track(i + 1),
                seconds: i === trackCount - 1 ? 30 : 0.2,
                folder: i < trackCount / 2 ? 'early' : 'late',
            })),
        });
        screen = new PlaylistScreen(app, playlist.name);
    });

    test('loads its pages as the list scrolls to them', async ({ api, page }) => {
        const offsets = new Set<number>();
        page.on('request', request => {
            const url = new URL(request.url());
            if (url.pathname.endsWith('/items') && decodeURIComponent(url.pathname).includes(playlist.id))
                offsets.add(Number(url.searchParams.get('offset') ?? 0));
        });
        await screen.open();
        await expect(screen.row(track(1))).toBeVisible();
        expect([...offsets].sort((a, b) => a - b)).toEqual([0, 200]);

        await screen.scrollTo(1);
        await expect(screen.row(track(trackCount))).toBeInViewport();
        expect(offsets).toContain(400);

        await screen.play(track(trackCount));
        await expect.poll(async () => (await api.player()).track?.index).toBe(trackCount - 1);
    });

    test('the scroll thumb drags the list and names the group it passes', async ({ page }) => {
        await screen.open();
        // Measured once still: a mobile slides the tab's page in.
        await screen.scrollThumb.hover();
        const thumb = (await screen.scrollThumb.boundingBox())!;
        const list = (await screen.list.boundingBox())!;
        const x = thumb.x + thumb.width / 2;
        const y = thumb.y + thumb.height / 2;
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x, y + 20, { steps: 4 });
        await expect(screen.scrollLabel).toContainText('early');
        // Near the top it stops at the list's edge, clear of the bar above.
        expect((await screen.scrollLabel.boundingBox())!.y).toBeGreaterThanOrEqual(list.y);
        await page.mouse.move(x, list.y + list.height, { steps: 10 });
        await expect(screen.scrollLabel).toContainText('late');
        await page.mouse.up();
        await expect(screen.scrollLabel).toBeHidden();
        await expect(screen.row(track(trackCount))).toBeInViewport();
    });

    test('the titles stay where they are as the scroll thumb is taken', async ({ app, page }) => {
        test.skip(!app.drawerDocked, 'only a docked layout has the column of numbers');
        await screen.open();
        const number = screen.rows.getByTestId('item-number');
        // The last track in view is 98: those of three digits are among the rows drawn past it, which a drag spares.
        await screen.list.evaluate(list => {
            const [header, row] = ['group-row', 'item-number'].map(
                id =>
                    list.querySelector(`[data-testid="${id}"]`)!.closest<HTMLElement>('[style*="height"]')!
                        .offsetHeight,
            );
            list.scrollTop = header + (98 - Math.ceil(list.clientHeight / row)) * row;
        });
        await expect(number.filter({ hasText: '100.' })).toBeAttached();
        const title = screen.row(track(97)).getByText(track(97));
        const x = (await title.boundingBox())!.x;
        await screen.scrollThumb.hover();
        await page.mouse.down();
        await expect(number.filter({ hasText: '100.' })).toHaveCount(0);
        expect((await title.boundingBox())!.x).toBe(x);
        await page.mouse.up();
    });

    test('a press beside the scroll thumb brings it there and takes it', async ({ app, page }) => {
        test.skip(!app.drawerDocked, 'only a mouse has the bar');
        await screen.open();
        const bar = (await screen.scrollBar.boundingBox())!;
        const x = bar.x + bar.width / 2;
        const middleOfThumb = async () => {
            const thumb = (await screen.scrollThumb.boundingBox())!;
            return thumb.y + thumb.height / 2;
        };
        await expect(screen.scrollBar).toHaveCSS('opacity', '0');
        await page.mouse.move(x, bar.y + bar.height * 0.7);
        await expect(screen.scrollBar).toHaveCSS('opacity', '1');

        // A wheel over the bar or the thumb is the list's.
        await page.mouse.wheel(0, 300);
        await expect.poll(() => screen.scrollTop()).toBe(300);
        await screen.scrollThumb.hover();
        await page.mouse.wheel(0, 300);
        await expect.poll(() => screen.scrollTop()).toBe(600);
        await page.mouse.move(x, bar.y + bar.height * 0.7);

        await page.mouse.down();
        await expect(screen.scrollLabel).toContainText('late');
        expect(Math.abs((await middleOfThumb()) - (bar.y + bar.height * 0.7))).toBeLessThan(1.5);
        await page.mouse.move(x, bar.y + bar.height * 0.3, { steps: 5 });
        await expect(screen.scrollLabel).toContainText('early');
        expect(Math.abs((await middleOfThumb()) - (bar.y + bar.height * 0.3))).toBeLessThan(1.5);
        // Held away from the bar, the thumb stays as wide, and the rows under the pointer do not take its hover.
        const stroke = () => screen.scrollThumb.evaluate(thumb => getComputedStyle(thumb, '::before').width);
        const hovered = screen.list.locator('[role=option]:hover');
        await expect.poll(stroke).toBe('9px');
        await page.mouse.move(x - 200, bar.y + bar.height * 0.4, { steps: 5 });
        await page.waitForTimeout(300);
        expect(await stroke()).toBe('9px');
        await expect(hovered).toHaveCount(0);
        await page.mouse.up();
        await page.mouse.move(x - 200, bar.y + bar.height * 0.4 + 1);
        await expect(hovered).toHaveCount(1);
        await page.mouse.click(x, bar.y + bar.height * 0.1);
        expect(Math.abs((await middleOfThumb()) - (bar.y + bar.height * 0.1))).toBeLessThan(1.5);
        await expect(screen.scrollLabel).toBeHidden();

        // Let go of, though it was not moved, the thumb follows the list again.
        await screen.scrollThumb.click();
        await screen.scrollTo(1);
        await expect.poll(middleOfThumb).toBeGreaterThan(bar.y + bar.height * 0.9);
    });

    test('comes back where it was left after other playlists', async ({ app, playlists }) => {
        const second = new PlaylistScreen(app, (await playlists.create({ name: 'rc-e2e Second', tracks: 3 })).name);
        // Two playlists away on a mobile, past the neighbours its pager keeps.
        const third = new PlaylistScreen(app, (await playlists.create({ name: 'rc-e2e Third', tracks: 3 })).name);
        await screen.open();
        await screen.scrollTo(0.5);
        const left = await screen.scrollTop();
        expect(left).toBeGreaterThan(0);

        await second.show();
        await third.show();
        await screen.show();
        await expect.poll(async () => Math.abs((await screen.scrollTop()) - left)).toBeLessThanOrEqual(1);
    });
});
