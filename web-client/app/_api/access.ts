import { useMutation, useQuery } from '@tanstack/react-query';
import type { AccessMode } from './about';
import { ApiError, HttpError } from './helpers/errors';
import { request } from './helpers/request';
import { transport, useAccessState, useTransport } from './helpers/transport';
import type { Permissions } from './types';

export type DeviceKind = 'browser' | 'app';

// A request to be let in, as the player answers the device that made it: `secret`
// is what the device learns the answer by, `name` and `address` the device as the
// player sees it, `host` the name the request came through when it is none of the
// computer's, and `hasManagers` whether a connected device could allow it.
export type MadeAccessRequest = {
    id: string;
    secret: string;
    name: string;
    address: string;
    host: string | null;
    hasManagers: boolean;
};

// The device as the player sees it before it asks: what its request would show.
export type SeenDevice = { address: string; host: string | null };

export type AccessRequestAnswer =
    { state: 'pending'; hasManagers: boolean } | { state: 'allowed'; token: string } | { state: 'declined' };

// Who the page is to the player.
export type OwnAccess = {
    mode: AccessMode;
    session: { id: string; name: string; kind: DeviceKind; created: number } | null;
    permissions: Permissions;
};

export const accessKeys = {
    own: ['access'] as const,
    device: ['access', 'device'] as const,
};

export function useOwnAccess(enabled: boolean) {
    return useQuery({
        queryKey: accessKeys.own,
        queryFn: ({ signal }) => request<OwnAccess>('GET', '/access', { signal }),
        enabled,
    });
}

export function useSeenDevice(enabled: boolean) {
    return useQuery({
        queryKey: accessKeys.device,
        queryFn: ({ signal }) => request<SeenDevice>('GET', '/access/device', { signal }),
        enabled,
    });
}

export const askForAccess = (name: string) =>
    request<MadeAccessRequest>('POST', '/access/requests', { body: { name, kind: 'browser' } });

export const accessRequestAnswer = (secret: string, signal: AbortSignal) =>
    request<AccessRequestAnswer>('POST', '/access/requests/state', { body: { secret }, signal });

export const withdrawAccessRequest = (secret: string) =>
    request<unknown>('POST', '/access/requests/withdraw', { body: { secret } });

// The session of the device the page is on, where it can be ended from here: that
// of a browser's own token, and that of the login a transport holds where it can
// leave. None for a device the player answers as anyone.
export function useOwnSession(): OwnAccess['session'] | undefined {
    const access = useAccessState();
    const transportLeaves = useTransport()?.leave !== undefined;
    const enabled = access?.session === true || transportLeaves;
    const { data } = useOwnAccess(enabled);
    return (enabled && data?.session) || undefined;
}

// Ends the session of the device: the player ends it, and the page forgets its
// token; or the app, which holds it, does it all and leaves the player for its
// list. A session the player has no more is ended already.
export function useLeave() {
    return useMutation({
        mutationFn: async () => {
            const { access, leave } = await transport;
            if (leave) {
                await leave();
                return;
            }
            try {
                await request<unknown>('DELETE', '/access/session');
            } catch (error) {
                const gone =
                    (error instanceof ApiError && error.code === 'sessionNotFound') ||
                    (error instanceof HttpError && error.status === 401);
                if (!gone) throw error;
            }
            access?.leave();
        },
    });
}
