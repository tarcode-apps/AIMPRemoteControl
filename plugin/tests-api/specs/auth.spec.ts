import type { APIRequestContext, APIResponse } from '@playwright/test';
import { expect, test, withPluginSettings } from '../fixtures';
import { authRealm, defaultPluginSettings, restartThrowawayPlayer } from '../lib/aimp';
import { authorization, parseChallenge, type Challenge } from '../lib/digest';
import { statusForHeaders } from '../lib/http';

const credentials = { username: 'rc-e2e', password: 'secret word' };
// Longer than the one verification per second the server allows a client
// address after failed credentials.
const failedAttemptPause = 1100;

const command = { jsonrpc: '2.0', id: 1, method: 'Version' };
const download = '/downloadTrack/playlist_id/1/track_id/1';
const upload = '/uploadTrack/playlist_id/1';

const challengeOf = (response: APIResponse) => parseChallenge(response.headers()['www-authenticate'] ?? null);

// A command of the old app signed for a fresh challenge, as the app sends it after the 401.
async function signed(
    context: APIRequestContext,
    {
        uri = '/RPC_JSON',
        username = credentials.username,
        password = credentials.password,
        nonce,
        signedUri = uri,
    }: {
        uri?: string;
        username?: string;
        password?: string;
        nonce?: (challenge: Challenge) => string;
        signedUri?: string;
    } = {},
): Promise<APIResponse> {
    const challenge = challengeOf(await context.post(uri, { data: command }))!;
    if (nonce) challenge.nonce = nonce(challenge);
    const header = authorization(challenge, { username, password, method: 'POST', uri: signedUri });
    return context.post(uri, { data: command, headers: { Authorization: header } });
}

const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

// The password is of the old app's protocol alone: the API is let into by the access mode.
test.describe('the old app with a password', () => {
    withPluginSettings({ auth: credentials });

    test('its protocol asks for Digest credentials, the API does not', async ({ api }) => {
        const response = await api.context.post('/RPC_JSON', { data: command });
        expect(response.status()).toBe(401);
        const challenge = challengeOf(response);
        expect(challenge).toMatchObject({ realm: authRealm, qop: 'auth', algorithm: 'MD5', stale: false });
        expect(challenge!.nonce).toMatch(/^\d+:[0-9a-f]{32}$/);
        expect((await api.context.get(download)).status()).toBe(401);

        expect((await api.context.get('/api/v1/player')).status()).toBe(200);
    });

    // The Android app reads it to tell a plugin too old for it, before it is let in.
    test("every answer names the plugin's version, a refusal too", async ({ api }) => {
        const header = 'aimp-remote-control-version';
        const version = /^\d+\.\d+\.\d+\.\d+$/;
        const refused = await api.context.post('/RPC_JSON', { data: command });
        expect(refused.status()).toBe(401);
        expect(refused.headers()[header]).toMatch(version);
        expect((await api.context.get('/')).headers()[header]).toMatch(version);
        expect((await api.context.get('/no-such-page/')).headers()[header]).toMatch(version);
    });

    test('a replayed header is not run, and is answered stale so a client signs anew', async ({ api }) => {
        const challenge = challengeOf(await api.context.post('/RPC_JSON', { data: command }))!;
        const header = authorization(challenge, { ...credentials, method: 'POST', uri: '/RPC_JSON' });
        const send = () => api.context.post('/RPC_JSON', { data: command, headers: { Authorization: header } });
        expect((await send()).status()).toBe(200);
        const replay = await send();
        expect(replay.status()).toBe(401);
        expect(challengeOf(replay)).toMatchObject({ stale: true });
        // Not counted as a failed attempt: right credentials pass at once.
        expect((await signed(api.context)).status()).toBe(200);
    });

    test('right credentials pass, a query string included', async ({ api }) => {
        const rpc = await signed(api.context);
        expect(rpc.status()).toBe(200);
        expect((await rpc.json()).result.plugin_version).toBe('1.2.0.5');

        expect((await signed(api.context, { uri: '/RPC_JSON?from=C%3A%5C' })).status()).toBe(200);
    });

    // Android's DownloadManager signs the absolute URL.
    test('a URI signed with scheme and host passes', async ({ api, playerUrl }) => {
        expect((await signed(api.context, { signedUri: `${playerUrl}/RPC_JSON` })).status()).toBe(200);
    });

    // A site that points its name at the computer gets no answer without the credentials, which its page has not.
    test('a name that is not the computer’s is let through to the challenge', async ({ api, playerUrl }) => {
        const headers = { Host: `evil.example:${new URL(playerUrl).port}` };
        expect((await api.context.post('/RPC_JSON', { data: command, headers })).status()).toBe(401);
    });

    test('a request of a page of another site is refused before the challenge', async ({ api }) => {
        const headers = { Origin: 'http://evil.example' };
        expect((await api.context.post('/RPC_JSON', { data: command, headers })).status()).toBe(403);
    });

    test('the web client and misses are public', async ({ api }) => {
        expect((await api.context.get('/')).status()).toBe(200);
        expect((await api.context.get('/timer/')).status()).toBe(200);
        const miss = await api.context.get('/apple-touch-icon.png');
        expect(miss.status()).toBe(404);
        expect(miss.headers()['www-authenticate']).toBeUndefined();
    });

    // So that an unauthorized client learns nothing of the limits.
    test('an oversized body is refused for the credentials first', async ({ playerUrl }) => {
        const headers = { 'Content-Type': 'application/json', 'Content-Length': 17 * 1024 * 1024 };
        expect(await statusForHeaders(playerUrl, '/RPC_JSON', headers)).toBe(401);
        expect(await statusForHeaders(playerUrl, upload, headers)).toBe(401);
    });

    // As a proxy passes the request line on: the Next dev server drops an empty query.
    test('a URI that names the same resource otherwise passes', async ({ api }) => {
        expect((await signed(api.context, { signedUri: '/RPC_JSON?' })).status()).toBe(200);
    });

    test('a URI that names another resource is a bad request, not a failed attempt', async ({ api }) => {
        const other = await signed(api.context, { signedUri: download });
        expect(other.status()).toBe(400);
        expect(other.headers()['www-authenticate']).toBeUndefined();
        expect((await signed(api.context)).status()).toBe(200);
    });

    test('wrong credentials and a forged nonce are refused', async ({ api }) => {
        expect((await signed(api.context, { password: 'wrong' })).status()).toBe(401);
        await pause(failedAttemptPause);
        expect((await signed(api.context, { username: 'someone' })).status()).toBe(401);
        await pause(failedAttemptPause);
        const forged = await signed(api.context, {
            nonce: challenge => `${Number(challenge.nonce.split(':')[0]) + 3600}:${'0'.repeat(32)}`,
        });
        expect(forged.status()).toBe(401);
        // Right credentials pass again once the window is over, for the next test too.
        await expect.poll(async () => (await signed(api.context)).status()).toBe(200);
    });

    test('after a failure, the next second re-challenges even right credentials', async ({ api }) => {
        expect((await signed(api.context, { password: 'wrong' })).status()).toBe(401);
        expect((await signed(api.context)).status()).toBe(401);
        await expect.poll(async () => (await signed(api.context)).status()).toBe(200);
    });
});

test.describe('the password in the approval mode', () => {
    withPluginSettings({ auth: credentials, access: 'approval', notifyRequests: false, sessions: [] });

    test('opens the protocol of the old app and not the API', async ({ api }) => {
        expect((await signed(api.context)).status()).toBe(200);

        const refused = await api.context.get('/api/v1/player');
        expect(refused.status()).toBe(401);
        expect(refused.headers()['www-authenticate']).toBe('Bearer');
        const challenge = challengeOf(await api.context.post('/RPC_JSON', { data: command }))!;
        const header = authorization(challenge, { ...credentials, method: 'GET', uri: '/api/v1/player' });
        const withPassword = await api.context.get('/api/v1/player', { headers: { Authorization: header } });
        expect(withPassword.status()).toBe(401);
        expect(withPassword.headers()['www-authenticate']).toBe('Bearer');
    });
});

test.describe('the old app turned off', () => {
    withPluginSettings({ oldApp: false, auth: credentials });

    test('its protocol is not there, whatever is sent', async ({ api, playerUrl }) => {
        const rpc = await api.context.post('/RPC_JSON', { data: command });
        expect(rpc.status()).toBe(404);
        expect(rpc.headers()['www-authenticate']).toBeUndefined();
        expect((await api.context.get(download)).status()).toBe(404);
        expect(await statusForHeaders(playerUrl, upload, { 'Content-Length': 1 })).toBe(404);
    });

    test('the API and the web client answer as ever', async ({ api }) => {
        expect((await api.context.get('/api/v1/player')).status()).toBe(200);
        expect((await api.context.get('/')).status()).toBe(200);
    });
});

// The access mode and the old app, which the plugin decides at its first start with a profile that does not say.
test.describe('a profile an earlier version of the plugin has run with', () => {
    withPluginSettings({ firstStart: 'earlier' });

    test('keeps the old app, and stays open without a password', async ({ api }) => {
        expect((await api.context.post('/RPC_JSON', { data: command })).status()).toBe(200);
        expect((await api.context.get('/api/v1/player')).status()).toBe(200);
    });
});

test.describe('a profile the first versions of the plugin have run with', () => {
    withPluginSettings({ firstStart: 'first' });

    test('keeps the old app too', async ({ api }) => {
        expect((await api.context.post('/RPC_JSON', { data: command })).status()).toBe(200);
        expect((await api.context.get('/api/v1/player')).status()).toBe(200);
    });
});

test.describe('a profile an earlier version of the plugin has run with a password', () => {
    withPluginSettings({ firstStart: 'earlier', auth: credentials, notifyRequests: false });

    test('keeps the old app with it, and is closed to the others', async ({ api }) => {
        expect((await signed(api.context)).status()).toBe(200);
        expect((await api.context.get('/api/v1/player')).status()).toBe(401);
    });
});

test.describe('a new profile', () => {
    withPluginSettings({ firstStart: 'new', notifyRequests: false });

    test('starts closed to the others and without the old app, and stays so', async ({ api, playerUrl }) => {
        const closed = async () => {
            expect((await api.context.post('/RPC_JSON', { data: command })).status()).toBe(404);
            expect((await api.context.get('/api/v1/player')).status()).toBe(401);
        };
        await closed();
        // The profile looks like one of an earlier version by now; the plugin does not decide again.
        await restartThrowawayPlayer(playerUrl, {
            ...defaultPluginSettings,
            firstStart: 'decided',
            notifyRequests: false,
        });
        await closed();
    });
});
