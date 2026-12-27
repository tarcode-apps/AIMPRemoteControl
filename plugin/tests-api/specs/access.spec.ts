import { createHash, createHmac, randomBytes } from 'node:crypto';
import { test as base, expect, withPluginSettings } from '../fixtures';
import {
    allPermissions,
    defaultPluginSettings,
    noPermissions,
    restartThrowawayPlayer,
    type SeededSession,
    type SessionPermissions,
} from '../lib/aimp';
import { Api } from '../lib/api';
import { EventStream } from '../lib/events';

// Let in before the player starts: the first device is allowed at the player's computer, which the tests cannot do.
const owner: SeededSession = {
    id: 'a000000000000001',
    token: 'e2e-owner-token',
    name: 'rc-e2e owner',
    kind: 'browser',
    permissions: allPermissions,
};
// Manages connections and downloads, nothing else.
const doorkeeper: SeededSession = {
    id: 'a000000000000002',
    token: 'e2e-doorkeeper-token',
    name: 'rc-e2e doorkeeper',
    kind: 'app',
    permissions: { ...noPermissions, downloadTracks: true, manageConnections: true },
};

type Asked = { id: string; secret: string; name: string; address: string; host: string | null; hasManagers: boolean };
type RequestState = { state: 'pending' | 'allowed' | 'declined'; token?: string; hasManagers?: boolean };
type RequestRow = {
    id: string;
    name: string;
    kind: string;
    address: string;
    host: string | null;
    created: number;
    allowed: boolean;
};
type SessionRow = {
    id: string;
    name: string;
    kind: string;
    permissions: SessionPermissions;
    created: number;
    lastUsed: number;
    address: string;
    current: boolean;
};
type Connections = { requests: RequestRow[]; sessions: SessionRow[]; defaultPermissions: SessionPermissions };
type Access = {
    mode: 'open' | 'approval';
    session: { id: string; name: string; kind: string; created: number } | null;
    permissions: SessionPermissions;
};

type Fixtures = {
    // The API as a device without a session sees it.
    anonymous: Api;
    // The API as the device of a token sees it.
    apiWith: (token: string) => Promise<Api>;
};

// `api`, which the other fixtures work through, is the owner's here.
const test = base.extend<Fixtures>({
    api: async ({ apiWith }, use) => {
        await use(await apiWith(owner.token));
    },

    anonymous: async ({ playerUrl, playwright }, use) => {
        const context = await playwright.request.newContext({ baseURL: playerUrl });
        await use(new Api(context));
        await context.dispose();
    },

    apiWith: async ({ playerUrl, playwright }, use) => {
        const contexts: { dispose(): Promise<void> }[] = [];
        await use(async token => {
            const context = await playwright.request.newContext({
                baseURL: playerUrl,
                extraHTTPHeaders: { Authorization: `Bearer ${token}` },
            });
            contexts.push(context);
            return new Api(context);
        });
        for (const context of contexts) await context.dispose();
    },
});

async function ask(device: Api, name: string, kind: 'browser' | 'app' = 'browser'): Promise<Asked> {
    const asked = await device.post<Asked>('/access/requests', { name, kind });
    expect(asked.status).toBe(200);
    return asked.body!;
}

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

const stateOf = (device: Api, secret: string) => device.post<RequestState>('/access/requests/state', { secret });

// Asks as a new device, has the manager allow it and returns the token the device gets.
async function letIn(device: Api, manager: Api, name: string, permissions: SessionPermissions): Promise<string> {
    const asked = await ask(device, name);
    expect((await manager.post(`/connections/requests/${asked.id}/allow`, { permissions })).status).toBe(200);
    const told = await stateOf(device, asked.secret);
    expect(told.body).toMatchObject({ state: 'allowed', token: expect.stringMatching(/^[0-9a-f]{64}$/) });
    return told.body!.token!;
}

const connections = async (manager: Api) => (await manager.get<Connections>('/connections')).body!;

test.describe('in the approval mode', () => {
    // Quiet, so that a run shows no notification on the desktop for every request it makes; the telling has a
    // describe of its own below.
    withPluginSettings({ access: 'approval', notifyRequests: false, sessions: [owner, doorkeeper] });

    test('the API answers a session and nobody else', async ({ api, anonymous, apiWith }) => {
        const refused = await anonymous.get('/player');
        expect(refused.status).toBe(401);
        // Not Digest: a browser asks for no password.
        expect(refused.headers['www-authenticate']).toBe('Bearer');
        expect((await anonymous.context.get('/api/v1/events', { timeout: 5000 })).status()).toBe(401);
        expect((await anonymous.post('/player/stop')).status).toBe(401);

        // A token of no session is as none.
        const wrong = await (await apiWith('0'.repeat(64))).get('/player');
        expect(wrong.status).toBe(401);
        expect(wrong.headers['www-authenticate']).toBe('Bearer');
        // The open number of a session is no token.
        expect((await (await apiWith(owner.id)).get('/player')).status).toBe(401);

        expect((await api.get('/player')).status).toBe(200);
    });

    test('the web client and the old app need no session', async ({ anonymous }) => {
        // The page itself, built or not: it is what shows the login.
        expect((await anonymous.context.get('/')).status()).not.toBe(401);
        expect((await anonymous.context.get('/favicon.ico')).status()).not.toBe(401);
        // The old app has its own login, which is off here.
        expect(await anonymous.rpcResult('Version')).toBeTruthy();
    });

    // A page of another site that made its name point at the player has no token, so a session needs no check of
    // the name: the player may be reached through a proxy with a domain of its own.
    test('the name the player is reached by matters only where it answers without a session', async ({
        api,
        anonymous,
        playerUrl,
    }) => {
        const headers = { Host: `music.example.com:${new URL(playerUrl).port}` };
        expect((await api.context.get('/api/v1/player', { headers })).status()).toBe(200);
        expect((await anonymous.context.get('/api/v1/player', { headers })).status()).toBe(401);
        expect((await anonymous.context.get('/', { headers })).status()).not.toBe(403);
        expect((await anonymous.context.post('/api/v1/access/requests', { headers, data: {} })).status()).toBe(400);
        // The old protocol has no password here and answers anyone.
        const rpc = { jsonrpc: '2.0', id: 1, method: 'Version' };
        expect((await anonymous.context.post('/RPC_JSON', { headers, data: rpc })).status()).toBe(403);
        expect((await anonymous.context.post('/RPC_JSON', { data: rpc })).status()).toBe(200);
    });

    // Nothing refuses such a request here, so its row tells where it came through: the owner's own proxy, or a
    // site that pointed its name at the player and asks for itself.
    test('a request made through another name says so', async ({ api, anonymous, playerUrl }) => {
        const headers = { Host: `Music.Example.com:${new URL(playerUrl).port}` };
        const asked = await anonymous.context.post('/api/v1/access/requests', {
            headers,
            data: { name: 'rc-e2e through a proxy', kind: 'browser' },
        });
        const { id, host } = (await asked.json()) as Asked;
        expect(host).toBe('music.example.com');
        expect((await connections(api)).requests).toMatchObject([{ id, host: 'music.example.com' }]);
        expect((await api.post(`/connections/requests/${id}/decline`)).status).toBe(200);
    });

    // Before it asks: what its row would show.
    test('a device learns how the player sees it', async ({ anonymous, playerUrl }) => {
        expect((await anonymous.get('/access/device')).body).toEqual({ address: '127.0.0.1', host: null });
        const headers = { Host: `Music.Example.com:${new URL(playerUrl).port}` };
        const through = await anonymous.context.get('/api/v1/access/device', { headers });
        expect(await through.json()).toEqual({ address: '127.0.0.1', host: 'music.example.com' });
    });

    test('a session learns who it is and what it may do', async ({ api, apiWith }) => {
        expect((await api.get<Access>('/access')).body).toEqual({
            mode: 'approval',
            session: { id: owner.id, name: owner.name, kind: 'browser', created: 0 },
            permissions: allPermissions,
        });
        expect((await api.get('/settings')).body).toMatchObject({ permissions: allPermissions });

        const other = await apiWith(doorkeeper.token);
        expect((await other.get<Access>('/access')).body).toMatchObject({
            session: { id: doorkeeper.id, kind: 'app' },
            permissions: doorkeeper.permissions,
        });
        expect((await other.get('/settings')).body).toMatchObject({ permissions: doorkeeper.permissions });
    });

    test('a device asks, is allowed and gets a session of its own', async ({ api, anonymous, apiWith, playerUrl }) => {
        const asked = await ask(anonymous, '  Планшет на кухне \n');
        expect(asked).toEqual({
            id: expect.stringMatching(/^[0-9a-f]{16}$/),
            secret: expect.stringMatching(/^[0-9a-f]{64}$/),
            name: 'Планшет на кухне',
            address: '127.0.0.1',
            host: null,
            hasManagers: true,
        });
        expect((await stateOf(anonymous, asked.secret)).body).toEqual({ state: 'pending', hasManagers: true });
        // The row's number is not the secret.
        expect((await stateOf(anonymous, asked.id)).error?.code).toBe('accessRequestNotFound');

        const before = await connections(api);
        expect(before.requests).toEqual([
            {
                id: asked.id,
                name: 'Планшет на кухне',
                kind: 'browser',
                address: '127.0.0.1',
                host: null,
                created: expect.any(Number),
                allowed: false,
            },
        ]);
        expect(before.sessions.map(session => [session.id, session.current])).toEqual([
            [owner.id, true],
            [doorkeeper.id, false],
        ]);

        const permissions = { ...noPermissions, downloadTracks: true };
        expect((await api.post(`/connections/requests/${asked.id}/allow`, { permissions })).status).toBe(200);
        expect((await api.post(`/connections/requests/${asked.id}/allow`, { permissions })).error?.code).toBe(
            'accessRequestNotFound',
        );
        // Its row stays until the device comes for its session.
        expect((await connections(api)).requests).toMatchObject([{ id: asked.id, allowed: true }]);
        const told = await stateOf(anonymous, asked.secret);
        expect(told.body).toEqual({ state: 'allowed', token: expect.stringMatching(/^[0-9a-f]{64}$/) });
        // The token is told once.
        expect((await stateOf(anonymous, asked.secret)).status).toBe(404);

        const tablet = await apiWith(told.body!.token!);
        const me = (await tablet.get<Access>('/access')).body!;
        expect(me).toMatchObject({
            mode: 'approval',
            session: { name: 'Планшет на кухне', kind: 'browser' },
            permissions,
        });
        expect((await tablet.get('/player')).status).toBe(200);
        expect((await tablet.get('/files')).error?.code).toBe('browseFilesDisabled');
        expect((await tablet.get('/timer')).error?.code).toBe('schedulerDisabled');
        expect((await tablet.get('/connections')).error?.code).toBe('connectionsDisabled');
        expect((await tablet.delete('/connections/sessions')).error?.code).toBe('connectionsDisabled');

        const after = await connections(api);
        expect(after.requests).toEqual([]);
        // Those of the options page, for a client to offer for a new device.
        expect(after.defaultPermissions).toEqual({ ...allPermissions, manageConnections: false });
        expect(after.sessions.at(-1)).toMatchObject({
            id: me.session!.id,
            name: 'Планшет на кухне',
            permissions,
            address: '127.0.0.1',
            current: false,
        });
        expect(after.sessions.at(-1)!.lastUsed).toBeGreaterThan(0);

        // Its stream hears at once what it may do now.
        const stream = await EventStream.open(playerUrl, { token: told.body!.token! });
        const wider = { ...permissions, browseFiles: true };
        const changed = stream.next<{ permissions: SessionPermissions }>(
            'settings',
            data => data.permissions.browseFiles,
        );
        expect((await api.patch(`/connections/sessions/${me.session!.id}`, { permissions: wider })).status).toBe(200);
        expect((await changed).permissions).toEqual(wider);
        expect((await tablet.get('/files')).status).toBe(200);

        // Renamed, alone or with its permissions; to nothing it is not.
        const path = `/connections/sessions/${me.session!.id}`;
        expect((await api.patch(path, { name: '  Kitchen\ttablet ' })).status).toBe(200);
        expect((await tablet.get<Access>('/access')).body!.session!.name).toBe('Kitchen tablet');
        expect((await api.patch(path, { name: ' ' })).error?.code).toBe('invalidBody');
        expect((await api.patch(path, {})).error?.code).toBe('invalidBody');
        const narrower = { ...wider, browseFiles: false };
        expect((await api.patch(path, { permissions: narrower, name: 'Tablet' })).status).toBe(200);
        expect((await connections(api)).sessions.at(-1)).toMatchObject({ name: 'Tablet', permissions: narrower });

        // Put out, it is refused, and its stream ends.
        expect((await api.delete(`/connections/sessions/${me.session!.id}`)).status).toBe(200);
        expect((await tablet.get('/player')).status).toBe(401);
        await stream.ended;
        expect((await api.delete(`/connections/sessions/${me.session!.id}`)).error?.code).toBe('sessionNotFound');
        expect((await connections(api)).sessions).toHaveLength(2);
    });

    test('a declined device may ask again at once', async ({ api, anonymous }) => {
        const first = await ask(anonymous, 'rc-e2e guest', 'app');
        expect((await api.post(`/connections/requests/${first.id}/decline`)).status).toBe(200);
        expect((await stateOf(anonymous, first.secret)).body).toEqual({ state: 'declined' });
        expect((await api.post(`/connections/requests/${first.id}/decline`)).error?.code).toBe('accessRequestNotFound');

        const second = await ask(anonymous, 'rc-e2e guest', 'app');
        expect((await connections(api)).requests).toMatchObject([{ id: second.id, kind: 'app' }]);

        // The device gives up.
        expect((await anonymous.post('/access/requests/withdraw', { secret: second.secret })).status).toBe(200);
        expect((await connections(api)).requests).toEqual([]);
        expect((await stateOf(anonymous, second.secret)).status).toBe(404);
    });

    test('a device is let in under the name the manager gives it', async ({ api, anonymous, apiWith }) => {
        const asked = await ask(anonymous, 'Chrome, Windows');
        const allow = `/connections/requests/${asked.id}/allow`;
        expect((await api.post(allow, { permissions: noPermissions, name: ' ' })).error?.code).toBe('invalidBody');
        expect((await api.post(allow, { permissions: noPermissions, name: 7 })).error?.code).toBe('invalidBody');
        // Nothing was let in by those.
        expect((await connections(api)).requests).toMatchObject([{ id: asked.id }]);
        expect((await api.post(allow, { permissions: noPermissions, name: ' Laptop\nin the hall ' })).status).toBe(200);
        const token = (await stateOf(anonymous, asked.secret)).body!.token!;
        const session = (await (await apiWith(token)).get<Access>('/access')).body!.session!;
        expect(session.name).toBe('Laptop in the hall');
        expect((await api.delete(`/connections/sessions/${session.id}`)).status).toBe(200);
    });

    test('requests that say nothing sensible are refused', async ({ api, anonymous }) => {
        for (const body of [
            {},
            { name: 'Phone' },
            { name: '', kind: 'app' },
            { name: ' \n ', kind: 'app' },
            { name: 'Fridge', kind: 'fridge' },
        ])
            expect((await anonymous.post('/access/requests', body)).error?.code, JSON.stringify(body)).toBe(
                'invalidBody',
            );
        expect((await anonymous.post('/access/requests/state', {})).error?.code).toBe('invalidBody');
        // A body anyone may send is a small one.
        expect((await anonymous.post('/access/requests', { name: 'x'.repeat(5000), kind: 'app' })).status).toBe(413);
        expect((await connections(api)).requests).toEqual([]);

        const asked = await ask(anonymous, 'rc-e2e strict');
        const route = `/connections/requests/${asked.id}/allow`;
        const five: Partial<SessionPermissions> = { ...allPermissions };
        delete five.scheduler;
        for (const body of [{}, { permissions: five }, { permissions: { ...allPermissions, admin: true } }])
            expect((await api.post(route, body)).error?.code, JSON.stringify(body)).toBe('invalidBody');
        expect((await api.post('/connections/requests/0123/allow', { permissions: noPermissions })).status).toBe(404);
        expect((await api.patch('/connections/sessions/0123', { permissions: noPermissions })).error?.code).toBe(
            'sessionNotFound',
        );
        expect((await api.post(`/connections/requests/${asked.id}/decline`)).status).toBe(200);
    });

    test('a device gives nothing it lacks itself', async ({ api, anonymous, apiWith }) => {
        const keeper = await apiWith(doorkeeper.token);
        const asked = await ask(anonymous, 'rc-e2e guest');
        const route = `/connections/requests/${asked.id}/allow`;
        const refused = await keeper.post(route, { permissions: { ...doorkeeper.permissions, uploadTracks: true } });
        expect(refused.status).toBe(403);
        expect(refused.error?.code).toBe('permissionNotHeld');
        expect((await stateOf(anonymous, asked.secret)).body?.state).toBe('pending');

        // What it has, it gives: managing connections too.
        expect((await keeper.post(route, { permissions: doorkeeper.permissions })).status).toBe(200);
        const guest = await apiWith((await stateOf(anonymous, asked.secret)).body!.token!);
        const guestId = (await guest.get<Access>('/access')).body!.session!.id;
        expect((await guest.get('/connections')).status).toBe(200);

        const more = await keeper.patch(`/connections/sessions/${guestId}`, {
            permissions: { ...doorkeeper.permissions, scheduler: true },
        });
        expect(more.error?.code).toBe('permissionNotHeld');
        // It may take away what it lacks, and leave what the other has beyond it.
        const rich = await apiWith(await letIn(anonymous, api, 'rc-e2e rich', allPermissions));
        const richId = (await rich.get<Access>('/access')).body!.session!.id;
        const fewer = { ...allPermissions, scheduler: false };
        expect((await keeper.patch(`/connections/sessions/${richId}`, { permissions: fewer })).status).toBe(200);
        expect((await rich.get<Access>('/access')).body!.permissions).toEqual(fewer);
        expect((await rich.get('/timer')).error?.code).toBe('schedulerDisabled');
        // But not give it back; nor may the device itself, having lost it.
        const back = { permissions: allPermissions };
        expect((await keeper.patch(`/connections/sessions/${richId}`, back)).error?.code).toBe('permissionNotHeld');
        expect((await rich.patch(`/connections/sessions/${richId}`, back)).error?.code).toBe('permissionNotHeld');
        expect((await api.patch(`/connections/sessions/${richId}`, back)).status).toBe(200);

        expect((await keeper.delete(`/connections/sessions/${guestId}`)).status).toBe(200);
        expect((await keeper.delete(`/connections/sessions/${richId}`)).status).toBe(200);
    });

    test('a device that manages connections is told of none, and still finds them in the list', async ({
        api,
        anonymous,
        playerUrl,
    }) => {
        const managing = await EventStream.open(playerUrl, { token: doorkeeper.token });
        expect(await managing.next('accessRequests', () => true, { since: 0 })).toEqual({ requests: [] });
        const asked = await ask(anonymous, 'rc-e2e quiet');
        expect((await connections(api)).requests).toMatchObject([{ id: asked.id }]);
        // Nothing with rows comes after the request either.
        await new Promise(resolve => setTimeout(resolve, 1500));
        expect(managing.received('accessRequests').map(event => event.data)).toEqual([{ requests: [] }]);
        managing.close();
        expect((await api.post(`/connections/requests/${asked.id}/decline`)).status).toBe(200);
    });

    // So that its list shows at once what became of a device: the stream says only that the lists changed.
    test('a device that manages connections hears when the lists change', async ({
        api,
        anonymous,
        apiWith,
        playerUrl,
    }) => {
        const others = await EventStream.open(playerUrl, {
            token: await letIn(anonymous, api, 'rc-e2e plain', noPermissions),
        });
        const managing = await EventStream.open(playerUrl, { token: doorkeeper.token });
        const changed = async (cause: () => Promise<unknown>) => {
            const since = managing.mark();
            await cause();
            expect(await managing.next('connections', () => true, { since })).toEqual({});
        };

        let asked: Asked | undefined;
        await changed(async () => (asked = await ask(anonymous, 'rc-e2e listed')));
        await changed(() => api.post(`/connections/requests/${asked!.id}/allow`, { permissions: noPermissions }));
        let token = '';
        await changed(async () => (token = (await stateOf(anonymous, asked!.secret)).body!.token!));
        const session = (await (await apiWith(token)).get<Access>('/access')).body!.session!;
        await changed(() => api.patch(`/connections/sessions/${session.id}`, { name: 'rc-e2e renamed' }));
        await changed(() => api.delete(`/connections/sessions/${session.id}`));
        // Nothing to a session that does not manage them.
        expect(others.received('connections')).toEqual([]);
        managing.close();
        others.close();
        const plain = (await connections(api)).sessions.find(row => row.name === 'rc-e2e plain')!;
        expect((await api.delete(`/connections/sessions/${plain.id}`)).status).toBe(200);
    });

    test('a ticket stands in for the token where a request has no header', async ({
        api,
        anonymous,
        playlists,
        playerUrl,
    }) => {
        // As the Next dev proxy and a browser's EventSource see it.
        const issued = await api.post<{ ticket: string }>('/access/tickets', { path: '/api/v1/events' });
        expect(issued.body).toEqual({ ticket: expect.stringMatching(/^[0-9a-f]{32}$/) });
        const { ticket } = issued.body!;
        const stream = await EventStream.open(playerUrl, { ticket });
        expect(stream.received('hello')[0].data).toMatchObject({ access: 'approval' });
        // The owner's stream: it manages connections.
        await stream.next('accessRequests', () => true, { since: 0 });
        stream.close();

        // For that resource alone.
        expect((await anonymous.get(`/player?ticket=${ticket}`)).status).toBe(401);
        expect(
            (await anonymous.context.get(`/api/v1/events?ticket=${'0'.repeat(32)}`, { timeout: 5000 })).status(),
        ).toBe(401);
        // And on a request that reads.
        const forStop = (await api.post<{ ticket: string }>('/access/tickets', { path: '/api/v1/player/stop' })).body!;
        expect((await anonymous.post(`/player/stop?ticket=${forStop.ticket}`)).status).toBe(401);

        const playlist = await playlists.create({ tracks: 1 });
        const link = `/api/v1/playlists/${encodeURIComponent(playlist.id)}/items/file?uri=${encodeURIComponent(playlist.files[0])}`;
        const forFile = (await api.post<{ ticket: string }>('/access/tickets', { path: link })).body!;
        const download = await anonymous.context.get(`${link}&ticket=${forFile.ticket}`);
        expect(download.status()).toBe(200);
        expect(download.headers()['content-disposition']).toContain('track-01.wav');
        // A browser asks for a file it saves more than once.
        expect((await anonymous.context.get(`${link}&ticket=${forFile.ticket}`)).status()).toBe(200);

        expect((await anonymous.post('/access/tickets', { path: '/api/v1/events' })).status).toBe(401);
        // The last one is longer than any request the player takes.
        const refused = [
            {},
            { path: '' },
            { path: 'http://example.com/api/v1/events' },
            { path: '/RPC_JSON' },
            { path: `/api/v1/${'x'.repeat(9000)}` },
        ];
        for (const body of refused)
            expect((await api.post('/access/tickets', body)).error?.code, JSON.stringify(body).slice(0, 60)).toBe(
                'invalidBody',
            );
    });

    // The Android app asks before it tells its token over plain HTTP: another player may have the address.
    test('the player proves to a device that it has its session, before the token is told', async ({
        api,
        anonymous,
        apiWith,
    }) => {
        const token = await letIn(anonymous, api, 'rc-e2e prover', noPermissions);
        // What the player keeps of the token, and what names the session without telling that.
        const kept = sha256(token);
        const tokenId = sha256(kept);
        const nonce = randomBytes(16).toString('hex');

        const proved = await anonymous.post<{ proof: string }>('/access/proof', { tokenId, nonce });
        expect(proved.status).toBe(200);
        expect(proved.body!.proof).toBe(createHmac('sha256', kept).update(nonce).digest('hex'));

        // Neither the token nor what is kept of it names a session.
        for (const other of [token, kept])
            expect((await anonymous.post('/access/proof', { tokenId: other, nonce })).error?.code).toBe(
                'sessionNotFound',
            );
        const senseless = [
            {},
            { tokenId },
            { nonce },
            { tokenId: tokenId.slice(1), nonce },
            { tokenId, nonce: 'A'.repeat(32) },
            { tokenId, nonce: nonce + '00' },
            { tokenId, nonce: 7 },
        ];
        for (const body of senseless)
            expect((await anonymous.post('/access/proof', body)).error?.code, JSON.stringify(body)).toBe('invalidBody');

        // A session that ended is proved no more.
        expect((await (await apiWith(token)).delete('/access/session')).status).toBe(200);
        expect((await anonymous.post('/access/proof', { tokenId, nonce })).error?.code).toBe('sessionNotFound');
    });

    test('a session outlives a restart of the player, and leaves when its device says so', async ({
        api,
        anonymous,
        apiWith,
        playerUrl,
    }) => {
        const permissions = { ...noPermissions, scheduler: true };
        const token = await letIn(anonymous, api, 'Ноутбук «Гость»', permissions);
        const laptop = await apiWith(token);
        expect((await laptop.get('/access')).status).toBe(200);
        // A device that never used its token may never have heard it: its session is not kept.
        const lost = await letIn(anonymous, api, 'rc-e2e lost answer', noPermissions);
        // A proof of the session is no use of its token.
        const proof = { tokenId: sha256(sha256(lost)), nonce: randomBytes(16).toString('hex') };
        expect((await anonymous.post('/access/proof', proof)).status).toBe(200);
        // The sessions the plugin saved are kept: those seeded and the one used.
        await restartThrowawayPlayer(playerUrl, {
            ...defaultPluginSettings,
            access: 'approval',
            notifyRequests: false,
            sessions: undefined,
        });

        const me = (await laptop.get<Access>('/access')).body!;
        expect(me).toMatchObject({ session: { name: 'Ноутбук «Гость»', kind: 'browser' }, permissions });
        expect(me.session!.created).toBeGreaterThan(0);
        expect((await connections(api)).sessions.map(session => session.name)).toEqual([
            owner.name,
            doorkeeper.name,
            'Ноутбук «Гость»',
        ]);
        expect((await (await apiWith(lost)).get('/access')).status).toBe(401);

        expect((await laptop.delete('/access/session')).status).toBe(200);
        expect((await laptop.get('/access')).status).toBe(401);
        expect((await connections(api)).sessions).toHaveLength(2);
    });

    // The last one: it puts the seeded sessions out too.
    test('ending all sessions puts every device out, the one that asked for it too', async ({
        api,
        anonymous,
        apiWith,
        playerUrl,
    }) => {
        const waiting = await ask(anonymous, 'rc-e2e waiting');
        const stream = await EventStream.open(playerUrl, { token: doorkeeper.token });
        expect((await api.delete('/connections/sessions')).status).toBe(200);
        await stream.ended;
        expect((await api.get('/player')).status).toBe(401);
        expect((await (await apiWith(doorkeeper.token)).get('/player')).status).toBe(401);
        expect((await stateOf(anonymous, waiting.secret)).status).toBe(404);
        // Nobody is left to allow a request but the player's computer.
        expect((await ask(anonymous, 'rc-e2e again')).hasManagers).toBe(false);
    });
});

test.describe('with the telling of requests on', () => {
    withPluginSettings({ access: 'approval', sessions: [owner, doorkeeper] });

    test('a device that manages connections is told of the requests', async ({ api, anonymous, playerUrl }) => {
        type Told = { requests: RequestRow[] };
        const managing = await EventStream.open(playerUrl, { token: doorkeeper.token });
        // Its list comes with the stream.
        expect(await managing.next<Told>('accessRequests', () => true, { since: 0 })).toEqual({ requests: [] });

        const since = managing.mark();
        const asked = await ask(anonymous, 'rc-e2e phone', 'app');
        expect(await managing.next<Told>('accessRequests', data => data.requests.length === 1, { since })).toEqual({
            requests: [
                {
                    id: asked.id,
                    name: 'rc-e2e phone',
                    kind: 'app',
                    address: '127.0.0.1',
                    host: null,
                    created: expect.any(Number),
                    allowed: false,
                },
            ],
        });
        const gone = managing.next<Told>('accessRequests', data => data.requests.length === 0);
        expect((await api.post(`/connections/requests/${asked.id}/decline`)).status).toBe(200);
        await gone;

        // A device that manages connections no more is told that none waits, though one does.
        const waiting = managing.next<Told>('accessRequests', data => data.requests.length === 1);
        const second = await ask(anonymous, 'rc-e2e tablet');
        await waiting;
        const voided = managing.next<Told>('accessRequests', data => data.requests.length === 0);
        const fewer = { ...doorkeeper.permissions, manageConnections: false };
        expect((await api.patch(`/connections/sessions/${doorkeeper.id}`, { permissions: fewer })).status).toBe(200);
        await voided;
        expect((await connections(api)).requests.map(request => request.id)).toEqual([second.id]);
        expect((await api.post(`/connections/requests/${second.id}/decline`)).status).toBe(200);
        managing.close();
    });
});

test.describe('in the open mode, with little allowed by default', () => {
    withPluginSettings({ uploadTracks: false, scheduler: false, notifyRequests: false, sessions: [owner] });
    const defaults = { ...allPermissions, uploadTracks: false, scheduler: false, manageConnections: false };

    test('the API answers anyone, with the default permissions', async ({ anonymous, events }) => {
        expect((await anonymous.get<Access>('/access')).body).toEqual({
            mode: 'open',
            session: null,
            permissions: defaults,
        });
        expect((await anonymous.get('/settings')).body).toMatchObject({ permissions: defaults });
        expect((await anonymous.get('/player')).status).toBe(200);
        expect((await anonymous.get('/timer')).error?.code).toBe('schedulerDisabled');
        expect((await anonymous.get('/connections')).error?.code).toBe('connectionsDisabled');
        expect(events.received('hello')[0].data).toMatchObject({ access: 'open' });
        expect(events.received('accessRequests')).toEqual([]);

        // Without a session there is nothing to leave and nothing a ticket would stand for.
        expect((await anonymous.delete('/access/session')).error?.code).toBe('sessionNotFound');
        expect((await anonymous.post('/access/tickets', { path: '/api/v1/events' })).error?.code).toBe(
            'sessionNotFound',
        );
    });

    test('a token of no session is answered as none is', async ({ apiWith }) => {
        const stranger = await apiWith('0'.repeat(64));
        expect((await stranger.get('/player')).status).toBe(200);
        expect((await stranger.get<Access>('/access')).body).toMatchObject({ mode: 'open', session: null });
        expect((await stranger.get('/connections')).error?.code).toBe('connectionsDisabled');
        // Nor does a ticket of none stand in the way of what anyone may ask for.
        expect((await stranger.context.get(`/api/v1/access?ticket=${'0'.repeat(64)}`)).status()).toBe(200);
    });

    test('a device asks for more than the default and gets a session', async ({ api, anonymous, apiWith }) => {
        const token = await letIn(anonymous, api, 'rc-e2e timer', { ...defaults, scheduler: true });
        const device = await apiWith(token);
        expect((await device.get('/timer')).status).toBe(200);
        expect((await device.get<Access>('/access')).body).toMatchObject({
            mode: 'open',
            session: { name: 'rc-e2e timer' },
        });
        // The others stay as they were.
        expect((await anonymous.get('/timer')).error?.code).toBe('schedulerDisabled');
    });
});
