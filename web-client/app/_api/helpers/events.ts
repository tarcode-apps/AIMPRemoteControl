import { receiveAbout, type About } from '@/app/_api/about';
import { connectionKeys, receiveAccessRequests, type AccessRequestRow } from '@/app/_api/connections';
import { receiveEffects } from '@/app/_api/effects';
import { favoriteKeys } from '@/app/_api/favorites';
import { playerKeys, snapshot } from '@/app/_api/player';
import { playlistKeys } from '@/app/_api/playlists';
import { queueKeys } from '@/app/_api/queue';
import { searchKeys } from '@/app/_api/search';
import { settingsKeys } from '@/app/_api/settings';
import { timerKeys } from '@/app/_api/timer';
import type { EffectsState, PlayerState, Playlist, Queue } from '@/app/_api/types';
import { favoriteRecords } from '@/app/_state/Favorites';
import type { QueryClient, QueryKey } from '@tanstack/react-query';
import { useEffect } from 'react';
import { startQueries } from './connection';
import { transport } from './transport';

type PlaylistsChanged = { playlists: { id: string; revision: number }[] };

// Kept outside React on purpose: it must survive remounts and die with the page,
// so a differing version on reconnect can only mean the plugin was replaced.
let knownPluginVersion: string | undefined;

function invalidateChangedPlaylists(client: QueryClient, { playlists }: PlaylistsChanged) {
    const known = new Map(client.getQueryData<Playlist[]>(playlistKeys.all)?.map(p => [p.id, p.revision]));
    client.invalidateQueries({ queryKey: playlistKeys.all, exact: true });
    const changed = new Set<string>();
    for (const { id, revision } of playlists) {
        if (known.get(id) !== revision) {
            client.invalidateQueries({ queryKey: playlistKeys.playlist(id) });
            changed.add(id);
        }
        known.delete(id);
    }
    for (const id of known.keys()) {
        client.removeQueries({ queryKey: playlistKeys.playlist(id) });
        changed.add(id);
    }
    // Queued items point at playlist indexes.
    const queue = client.getQueryData<Queue>(queueKeys.all);
    if (queue?.items.some(item => changed.has(item.playlistId))) client.invalidateQueries({ queryKey: queueKeys.all });
    // A search spans every playlist, a new one included.
    if (changed.size) client.invalidateQueries({ queryKey: searchKeys.all });
    // A favorite is looked for in its own playlist only.
    if (favoriteRecords().some(record => changed.has(record.playlistId)))
        client.invalidateQueries({ queryKey: favoriteKeys.all });
}

// The player's events, through every loss of it; the transport keeps the stream
// and tells connection.ts of its state.
export function useEventStream(client: QueryClient) {
    useEffect(() => {
        const invalidate = (queryKey: QueryKey) => () => void client.invalidateQueries({ queryKey });
        const handlers: Record<string, (data: never) => void> = {
            hello: (about: About) => {
                if (knownPluginVersion !== undefined && knownPluginVersion !== about.pluginVersion) location.reload();
                knownPluginVersion = about.pluginVersion;
                receiveAbout(about);
            },
            playlists: (data: PlaylistsChanged) => invalidateChangedPlaylists(client, data),
            // An event tells where the player was as it was sent, and may be heard
            // long after, as by a device that slept: a player that plays is asked
            // where it is, and its answer is as of now. A position that stands is
            // right whenever it is heard. Either way the event is newer than an
            // answer still waited for, which must not take its place.
            player: (data: PlayerState) => {
                const asked = { queryKey: playerKeys.state, exact: true };
                client.setQueryData(playerKeys.state, snapshot(data));
                if (data.state === 'playing') void client.invalidateQueries(asked);
                else void client.cancelQueries(asked);
            },
            // How long is left is as old as the event, which may be heard late.
            timer: invalidate(timerKeys.all),
            effects: (data: EffectsState) => receiveEffects(client, data),
            queue: invalidate(queueKeys.all),
            settings: invalidate(settingsKeys.all),
            accessRequests: ({ requests }: { requests: AccessRequestRow[] }) => receiveAccessRequests(requests),
            connections: invalidate(connectionKeys.all),
        };

        let opened = false;
        let ended = false;
        let end: (() => void) | undefined;
        void transport.then(({ listen }) => {
            if (ended) return;
            end = listen(Object.keys(handlers), {
                opened() {
                    // Whatever changed while the stream was down went unheard.
                    if (opened) void client.invalidateQueries();
                    opened = true;
                    startQueries();
                    // Whether devices wait to be let in, the stream says again if this
                    // session is still to know.
                    receiveAccessRequests([]);
                },
                event: (name, data) => handlers[name](JSON.parse(data) as never),
            });
        });

        // Another session, or none, is answered otherwise: with other permissions,
        // or not at all. Not asked of a page the player has just refused.
        let endAccess: (() => void) | undefined;
        void transport.then(({ access }) => {
            if (ended || !access) return;
            endAccess = access.subscribe(() => {
                if (!access.state().refused) void client.invalidateQueries();
            });
        });

        return () => {
            ended = true;
            end?.();
            endAccess?.();
        };
    }, [client]);
}
