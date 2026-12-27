import { defineConfig } from '@playwright/test';
import type { Options } from '@plugin-tests/fixtures';
import { defaultPlayerUrl } from '@plugin-tests/lib/aimp';
import path from 'node:path';

// As in the tests of the plugin, whose throwaway player these run against: with
// E2E_PLAYER_URL, the player already running there.
const playerUrl = process.env.E2E_PLAYER_URL ?? defaultPlayerUrl;

// The web client under test: the one built with `npm run build`, which the plugin
// serves, or a dev server such as http://localhost:3334.
const clientUrl = process.env.E2E_CLIENT_URL ?? playerUrl;

const runtimeDir = path.join(__dirname, 'runtime');

export default defineConfig<object, Options>({
    testDir: path.join(__dirname, 'ui'),
    // One for every file, those of the plugin's tests too.
    tsconfig: path.join(__dirname, 'tsconfig.json'),
    outputDir: path.join(runtimeDir, 'test-results'),
    globalSetup: './global-setup',
    globalTeardown: './global-teardown',
    // One player, so one test at a time.
    workers: 1,
    fullyParallel: false,
    forbidOnly: !!process.env.CI,
    timeout: 60_000,
    expect: { timeout: 10_000 },
    reporter: [['list'], ['html', { outputFolder: path.join(runtimeDir, 'report'), open: 'never' }]],
    use: {
        playerUrl,
        baseURL: clientUrl,
        channel: 'chrome',
        trace: 'retain-on-failure',
        screenshot: 'only-on-failure',
        actionTimeout: 10_000,
    },
    projects: [
        { name: 'ui-mobile', use: { viewport: { width: 400, height: 800 }, isMobile: true, hasTouch: true } },
        { name: 'ui-desktop', use: { viewport: { width: 1400, height: 900 } } },
        { name: 'ui-desktop-wide', use: { viewport: { width: 1920, height: 1080 } } },
    ],
});
