import os from 'node:os';
import { expect, test, withPluginSettings } from './fixtures';
import { textBaseline } from './pages/app';
import { t } from './strings';

// The card of the player at the top of the drawer, and what it opens.
test.describe('player card', () => {
    test('name the player and tell its versions', async ({ app, player }) => {
        // A mobile opens on the expanded player.
        await app.goto('/');
        await player.collapse();
        await expect(app.page).toHaveTitle(`${os.hostname()} – ${t('app.name')}`);
        await app.openDrawer();
        const card = app.navigation.getByRole('button').filter({ hasText: os.hostname() });
        await expect(card).toContainText(/AIMP v?[0-9]/);

        await card.click();
        await expect(app.dialog.getByRole('heading')).toHaveText(os.hostname());
        // The value after the term.
        const fact = (term: string) =>
            app.dialog.getByRole('term').filter({ hasText: term }).locator('xpath=following-sibling::dd[1]');
        await expect(fact('AIMP')).toHaveText(/v?[0-9]/);
        await expect(fact(t('about.plugin'))).toHaveText(/^[0-9]+[.][0-9]+[.][0-9]+[.][0-9]+$/);
        await expect(app.dialog.getByRole('link', { name: t('about.licenses') })).toHaveAttribute(
            'href',
            '/_next/static/third-party-licenses.txt',
        );

        // A click on a value copies it. Nothing of the dialog is selected as a text, as nothing of the client is
        // but a field's text and lyrics.
        await app.page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
        await fact(t('about.plugin')).getByRole('button').click();
        await expect(app.toast).toHaveText(t('clipboard.copied'));
        expect(await app.page.evaluate(() => navigator.clipboard.readText())).toMatch(/^[0-9]+([.][0-9]+){3}$/);
        // Auto is the parent's, and the page's is none: no element of the dialog says otherwise but a field.
        const selectable = await app.dialog.evaluate(dialog => {
            const used = (element: Element): string => {
                const own = getComputedStyle(element).userSelect;
                if (own !== 'auto') return own;
                return element.parentElement ? used(element.parentElement) : 'text';
            };
            return [...dialog.querySelectorAll('*')].filter(part => used(part) !== 'none').length;
        });
        expect(selectable).toBe(0);

        // A phone held sideways has the button in the title's line and the links at the bottom.
        if (!app.drawerDocked) {
            const upright = app.page.viewportSize()!;
            await app.page.setViewportSize({ width: 850, height: 390 });
            const close = app.dialog.getByRole('button', { name: t('actions.close') });
            expect(await textBaseline(close)).toBeCloseTo(await textBaseline(app.dialog.getByRole('heading')), 0);
            const licenses = app.dialog.getByRole('link', { name: t('about.licenses') });
            await expect(licenses).toBeInViewport({ ratio: 1 });
            const dialog = (await app.dialog.boundingBox())!;
            const links = (await licenses.boundingBox())!;
            expect(dialog.y + dialog.height - (links.y + links.height)).toBeLessThan(32);
            await app.page.setViewportSize(upright);
        }

        await app.dialog.getByRole('button', { name: t('actions.close') }).click();
        await expect(app.dialog).toBeHidden();
    });
});

// A player reached by its address on the network is no secure context, and its page has no clipboard of the
// browser's: the value is copied as a selection, from inside the dialog, the rest of the page being out of reach.
test.describe('player card in a page without the clipboard', () => {
    test('copies a value all the same', async ({ app, player }) => {
        await app.page.addInitScript(() => {
            Object.defineProperty(navigator, 'clipboard', { value: undefined });
            document.addEventListener('copy', () => {
                (window as unknown as { copied?: string }).copied = String(document.getSelection());
            });
        });
        await app.goto('/');
        await player.collapse();
        await app.openDrawer();
        await app.navigation.getByRole('button').filter({ hasText: os.hostname() }).click();
        const version = app.dialog
            .getByRole('term')
            .filter({ hasText: t('about.plugin') })
            .locator('xpath=following-sibling::dd[1]');
        await version.getByRole('button').click();
        await expect(app.toast).toHaveText(t('clipboard.copied'));
        expect(await app.page.evaluate(() => (window as unknown as { copied?: string }).copied)).toBe(
            await version.innerText(),
        );
        // The focus is back where the copy was asked.
        await expect(version.getByRole('button')).toBeFocused();
    });
});

test.describe('player card of a player that found a newer plugin', () => {
    withPluginSettings({ pluginUpdate: { version: '99.0.0', published: '2025-11-23' } });

    test('tell of the newer plugin until its version is skipped', async ({ app, player }) => {
        await app.goto('/');
        await player.collapse();
        await app.openDrawer();
        const card = app.navigation.getByRole('button').filter({ hasText: os.hostname() });
        const dot = card.getByRole('img', { name: t('about.updateAvailable') });
        await expect(dot).toBeVisible();

        await card.click();
        const update = app.dialog.getByRole('region', { name: t('about.updateTitle', { version: '99.0.0' }) });
        // Not of this year: the year is told too.
        const day = new Intl.DateTimeFormat('en', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
        await expect(update).toContainText(t('about.updatePublished', { date: day.format(Date.UTC(2025, 10, 23)) }));
        await expect(update.getByRole('link', { name: t('about.whatsNew') })).toHaveAttribute(
            'href',
            'https://github.com/tarcode-apps/AIMPRemoteControl/releases/tag/plugin-v99.0.0',
        );
        await update.getByRole('button', { name: t('about.skipUpdate') }).click();
        await expect(update).toBeHidden();
        await app.dialog.getByRole('button', { name: t('actions.close') }).click();
        await expect(dot).toBeHidden();

        // Kept with the client's settings. Only the first page of a tab opens on the expanded player.
        await app.goto('/');
        await app.openDrawer();
        await expect(card).toContainText(/AIMP v?[0-9]/);
        await expect(dot).toBeHidden();
        await card.click();
        await expect(app.dialog.getByRole('button', { name: t('actions.close') })).toBeVisible();
        await expect(update).toBeHidden();
    });
});
