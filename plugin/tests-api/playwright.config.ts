import { defineConfig } from '@playwright/test';
import path from 'node:path';
import type { Options } from './fixtures';
import { defaultPlayerUrl } from './lib/aimp';
import { runtimeDir } from './lib/paths';

export default defineConfig<object, Options>({
    testDir: path.join(__dirname, 'specs'),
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
        // The throwaway player global-setup starts, or with E2E_PLAYER_URL one that runs already.
        playerUrl: process.env.E2E_PLAYER_URL ?? defaultPlayerUrl,
        trace: 'retain-on-failure',
        actionTimeout: 10_000,
    },
    projects: [{ name: 'api' }],
});
