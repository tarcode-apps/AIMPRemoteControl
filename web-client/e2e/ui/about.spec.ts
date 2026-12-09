import os from 'node:os';
import { expect, test, withPluginSettings } from './fixtures';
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

        await app.dialog.getByRole('button', { name: t('actions.close') }).click();
        await expect(app.dialog).toBeHidden();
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
