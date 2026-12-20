import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from '../fixtures';
import { uploadDir } from '../lib/aimp';
import { statusForHeaders } from '../lib/http';
import { legacyPlaylistId } from '../lib/legacy';

// A page of any site, open in a browser on the network, can send requests to the player. The headers a browser sets
// itself, Origin and Host, are set here as such a page would have them.
test.describe('requests from other sites', () => {
    test('a request of a page of another site is refused', async ({ api }) => {
        const headers = { Origin: 'http://evil.example' };
        expect((await api.context.post('/api/v1/player/pause', { headers })).status()).toBe(403);
        expect((await api.context.post('/RPC_JSON', { headers })).status()).toBe(403);
        expect((await api.context.get('/api/v1/player', { headers })).status()).toBe(403);
        // A preflight of a request with headers of its own.
        expect((await api.context.fetch('/api/v1/effects', { method: 'OPTIONS', headers })).status()).toBe(403);
        // A sandboxed frame, a page opened from a file.
        expect((await api.context.get('/api/v1/player', { headers: { Origin: 'null' } })).status()).toBe(403);
    });

    test("the player's own page is let through, by any name of it", async ({ api, playerUrl }) => {
        const own = new URL(playerUrl);
        expect((await api.context.get('/api/v1/player', { headers: { Origin: own.origin } })).status()).toBe(200);
        const byName = `localhost:${own.port}`;
        const response = await api.context.post('/RPC_JSON', {
            headers: { Host: byName, Origin: `http://${byName}` },
            data: { jsonrpc: '2.0', id: 1, method: 'Version' },
        });
        expect(response.status()).toBe(200);
        expect((await response.json()).result).toBeTruthy();
    });

    // The dev server's proxy sends the page's origin on, and names where it was reached.
    test('a page of the dev server is let through', async ({ api }) => {
        const response = await api.context.get('/api/v1/player', {
            headers: { Origin: 'http://192.168.1.5:3334', 'X-Forwarded-Host': '192.168.1.5:3334' },
        });
        expect(response.status()).toBe(200);
    });

    // Without authentication: another site may point a name of its own at the computer's address.
    test('a request to a name that is not the computer’s is refused', async ({ api, playerUrl }) => {
        const port = new URL(playerUrl).port;
        const byHost = (path: string, host: string) => api.context.get(path, { headers: { Host: `${host}:${port}` } });
        const refused = await byHost('/api/v1/player', 'evil.example');
        expect(refused.status()).toBe(403);
        expect(await refused.text()).not.toBe('');
        expect((await byHost('/', 'evil.example')).status()).toBe(403);
        // The computer's name under a domain it has not in the network's name servers.
        expect((await byHost('/api/v1/player', `${os.hostname()}.evil.example`)).status()).toBe(403);

        for (const host of ['localhost', '192.168.1.5', os.hostname(), `${os.hostname().toLowerCase()}.local`])
            expect((await byHost('/api/v1/player', host)).status(), host).toBe(200);
    });
});

// What the HTTP server does around the API: the web client's files, misses,
// malformed bodies and the size limits.
test.describe('server', () => {
    test('serves the web client and its routes', async ({ api }) => {
        const home = await api.context.get('/');
        expect(home.status()).toBe(200);
        expect(home.headers()['content-type']).toContain('text/html');
        // A client route reloads from its own index.html.
        const route = await api.context.get('/timer/');
        expect(route.status()).toBe(200);
        expect(await route.text()).toContain('<html');
    });

    test('answers a miss with 404, and refuses paths outside the client', async ({ api }) => {
        const miss = await api.context.get('/no-such-page/');
        expect(miss.status()).toBe(404);
        const outside = await api.context.get('/..%2F..%2F..%2FWindows%2Fwin.ini');
        expect(outside.status()).toBe(404);
        expect(await outside.text()).not.toContain('[fonts]');
    });

    test('refuses malformed JSON and unknown routes of the API', async ({ api }) => {
        const malformed = await api.context.fetch('/api/v1/effects', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            data: Buffer.from('{ not json'),
        });
        expect(malformed.status()).toBe(400);
        expect((await malformed.json()).error.code).toBe('invalidJson');
        expect((await api.context.get('/api/v1/nothing-here')).status()).toBe(404);
    });

    test('refuses a JSON-RPC body over 16 MB before reading it', async ({ playerUrl }) => {
        const contentType = 'application/json';
        expect(
            await statusForHeaders(playerUrl, '/RPC_JSON', {
                'Content-Type': contentType,
                'Content-Length': 16 * 1024 * 1024 + 1,
            }),
        ).toBe(413);
        expect(
            await statusForHeaders(playerUrl, '/api/v1/effects', {
                'Content-Type': contentType,
                'Content-Length': 17 * 1024 * 1024,
            }),
        ).toBe(413);
    });

    // The cap is for JSON alone: the upload endpoints take far more.
    test('takes an upload larger than the JSON cap at both upload endpoints', async ({ api, media, playlists }) => {
        const playlist = await playlists.create();
        const source = media.track('Large', { seconds: 480 });
        const buffer = fs.readFileSync(source);
        expect(buffer.length).toBeGreaterThan(20 * 1024 * 1024);
        const names = ['web', 'legacy'].map(kind => `rc-e2e large ${kind}.wav`);
        try {
            const web = await api.context.post(`/api/v1/playlists/${encodeURIComponent(playlist.id)}/upload`, {
                multipart: { file: { name: names[0], mimeType: 'audio/wav', buffer } },
                timeout: 120_000,
            });
            expect(web.status()).toBe(200);
            const legacyId = await legacyPlaylistId(api, playlist.name);
            const legacy = await api.context.post(`/uploadTrack/playlist_id/${legacyId}`, {
                multipart: { [names[1]]: { name: names[1], mimeType: 'application/octet-stream', buffer } },
                timeout: 120_000,
            });
            expect(legacy.status()).toBe(200);
            for (const name of names) expect(fs.statSync(path.join(uploadDir, name)).size).toBe(buffer.length);
            await expect.poll(() => api.playlistItemCount(playlist.id)).toBe(2);
        } finally {
            for (const name of names) fs.rmSync(path.join(uploadDir, name), { force: true });
        }
    });
});
