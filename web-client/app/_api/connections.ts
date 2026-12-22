import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';
import type { DeviceKind } from './access';
import { request } from './helpers/request';
import type { Permissions } from './types';

// The permissions of a device, every one of them named.
export type SessionPermissions = Required<Permissions>;

// In the order the player's options page lists them.
export const permissionNames = [
    'downloadTracks',
    'uploadTracks',
    'browseFiles',
    'physicalDeletion',
    'scheduler',
    'manageConnections',
] as const satisfies readonly (keyof SessionPermissions)[];

// A device that asks to be let in. `host` is the name its request came through
// when that is none of the computer's: the owner's own proxy, or another site
// that asks for itself. The times are milliseconds since 1970. An `allowed` one
// waits for its device to come for its session, under the name it was given.
export type AccessRequestRow = {
    id: string;
    name: string;
    kind: DeviceKind;
    address: string;
    host: string | null;
    created: number;
    allowed: boolean;
};

// A device that was let in; `current` is the one that asks.
export type SessionRow = {
    id: string;
    name: string;
    kind: DeviceKind;
    permissions: SessionPermissions;
    created: number;
    lastUsed: number;
    address: string;
    current: boolean;
};

export type Connections = {
    requests: AccessRequestRow[];
    sessions: SessionRow[];
    // Those of the plugin's options page, offered for a new device.
    defaultPermissions: SessionPermissions;
};

export const connectionKeys = {
    all: ['connections'] as const,
};

// The devices that wait to be let in, as the event stream tells a session that
// manages connections; none for any other, and none while the player's setting
// to tell of them is off. Kept apart from the queries, as the stream alone tells.
const none: readonly AccessRequestRow[] = [];
let waiting = none;
const listeners = new Set<() => void>();

export function receiveAccessRequests(requests: readonly AccessRequestRow[]) {
    if (requests.length === 0 && waiting.length === 0) return;
    waiting = requests.length ? requests : none;
    for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

export function useWaitingRequests(): readonly AccessRequestRow[] {
    return useSyncExternalStore(
        subscribe,
        () => waiting,
        () => none,
    );
}

// How often the lists are asked for where the times of the devices show: the
// stream tells when the lists change, not when a device was last heard.
const refreshInterval = 5000;

// For a session that manages connections: any other is refused. `live` keeps the
// times the devices were last heard fresh.
export function useConnections({ live = false } = {}) {
    return useQuery({
        queryKey: connectionKeys.all,
        queryFn: ({ signal }) => request<Connections>('GET', '/connections', { signal }),
        refetchInterval: live && refreshInterval,
    });
}

function useConnectionsMutation<T>(mutationFn: (variables: T) => Promise<unknown>) {
    const client = useQueryClient();
    return useMutation({
        mutationFn,
        onSettled: () => client.invalidateQueries({ queryKey: connectionKeys.all }),
    });
}

// The device gets its session when it next asks for its answer.
// The device gets the name, where one is given, in place of the one it asked with.
export function useAllowRequest() {
    return useConnectionsMutation(({ id, ...body }: { id: string; permissions: SessionPermissions; name?: string }) =>
        request<unknown>('POST', `/connections/requests/${id}/allow`, { body }),
    );
}

// Only takes the row away: the device may ask again.
export function useDeclineRequest() {
    return useConnectionsMutation((id: string) => request<unknown>('POST', `/connections/requests/${id}/decline`));
}

export function useUpdateSession() {
    return useConnectionsMutation(
        ({ id, ...changes }: { id: string; permissions?: SessionPermissions; name?: string }) =>
            request<unknown>('PATCH', `/connections/sessions/${id}`, { body: changes }),
    );
}

export function useRevokeSession() {
    return useConnectionsMutation((id: string) => request<unknown>('DELETE', `/connections/sessions/${id}`));
}

// Every session, that of the page too, and every request.
export function useEndAllSessions() {
    return useConnectionsMutation(() => request<unknown>('DELETE', '/connections/sessions'));
}
