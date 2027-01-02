import {
    keepPreviousData,
    queryOptions,
    useMutation,
    useQueries,
    useQuery,
    useQueryClient,
    type QueryClient,
} from '@tanstack/react-query';
import { ApiError } from './helpers/errors';
import { isPrediction, predict, revert, useOptimisticMutation, type Prediction } from './helpers/optimistic';
import { basePath, request } from './helpers/request';
import { playerKeys, type PlayerSnapshot } from './player';
import { trackKey } from './queue';
import type {
    CreatedPlaylist,
    ItemEnabledRequest,
    ItemMarkRequest,
    ItemsSelection,
    Lyrics,
    MoveRequest,
    Playlist,
    PlaylistGroups,
    PlaylistItemsPage,
    PlaylistOptions,
    PlaylistPreview,
    PlaylistRename,
    PlaylistSettings,
    SortRequest,
    TrackInfo,
} from './types';

export type ItemsRange = {
    offset: number;
    limit: number;
    search?: string;
};

// An empty search must share the cache key of no search.
const normalize = ({ offset, limit, search }: ItemsRange): ItemsRange =>
    search ? { offset, limit, search } : { offset, limit };

export const playlistKeys = {
    all: ['playlists'] as const,
    playlist: (id: string) => ['playlists', id] as const,
    itemPages: (id: string) => ['playlists', id, 'items'] as const,
    items: (id: string, range: ItemsRange) => ['playlists', id, 'items', range] as const,
    groups: (id: string) => ['playlists', id, 'groups'] as const,
    groupsView: (id: string, search: string) => ['playlists', id, 'groups', search] as const,
    trackInfo: (id: string, fileUri: string) => ['playlists', id, 'info', fileUri] as const,
    lyrics: (id: string, fileUri: string) => ['playlists', id, 'lyrics', fileUri] as const,
    preview: (id: string, templates: string, limit: number) => ['playlists', id, 'preview', templates, limit] as const,
    options: ['playlistOptions'] as const,
};

function searchParam(search: string | undefined) {
    return search ? `&search=${encodeURIComponent(search)}` : '';
}

export function usePlaylists() {
    return useQuery({
        queryKey: playlistKeys.all,
        queryFn: ({ signal }) => request<Playlist[]>('GET', '/playlists', { signal }),
    });
}

// Resolves once the list knows the new playlist, so that it can be selected.
export function useCreatePlaylist() {
    const client = useQueryClient();
    return useMutation({
        mutationFn: (name: string) => request<CreatedPlaylist>('POST', '/playlists', { body: { name } }),
        onSuccess: () => client.invalidateQueries({ queryKey: playlistKeys.all, exact: true }),
    });
}

// Not predicted for an empty name, which the player replaces with one of its own.
export function useRenamePlaylist() {
    return useOptimisticMutation<Playlist[], PlaylistRename>(
        playlistKeys.all,
        ({ id, name }) => request<unknown>('PATCH', `/playlists/${encodeURIComponent(id)}`, { body: { name } }),
        (playlists, { id, name }) =>
            name ? playlists.map(playlist => (playlist.id === id ? { ...playlist, name } : playlist)) : undefined,
    );
}

// The list is read again once the player has taken them: an older player
// tells of the change of a playlist's settings only a while after.
export function useSetPlaylistSettings() {
    const client = useQueryClient();
    return useMutation({
        mutationFn: ({ id, ...settings }: PlaylistSettings) =>
            request<unknown>('PATCH', `/playlists/${encodeURIComponent(id)}`, { body: settings }),
        onSuccess: () => client.invalidateQueries({ queryKey: playlistKeys.all, exact: true }),
    });
}

// Asked anew whenever something is about to show them: nothing tells of their change.
export function usePlaylistOptions(enabled = true) {
    return useQuery({
        queryKey: playlistKeys.options,
        queryFn: ({ signal }) => request<PlaylistOptions>('GET', '/playlists/options', { signal }),
        staleTime: 0,
        enabled,
    });
}

// `templates` are the groups of the request as JSON text, which is the same
// from one render to the next. The rows of the last answer stay while the next
// is on its way.
export function usePlaylistPreview(id: string, templates: string, limit: number) {
    return useQuery({
        queryKey: playlistKeys.preview(id, templates, limit),
        queryFn: ({ signal }) =>
            request<PlaylistPreview>('POST', `/playlists/${encodeURIComponent(id)}/preview`, {
                body: { ...JSON.parse(templates), limit },
                signal,
            }),
        placeholderData: keepPreviousData,
        staleTime: 0,
    });
}

export function useRemovePlaylist() {
    return useOptimisticMutation<Playlist[], string>(
        playlistKeys.all,
        id => request<unknown>('DELETE', `/playlists/${encodeURIComponent(id)}`),
        (playlists, id) => playlists.filter(playlist => playlist.id !== id),
    );
}

export function playlistItemsQuery(id: string, unnormalized: ItemsRange) {
    const range = normalize(unnormalized);
    return queryOptions({
        queryKey: playlistKeys.items(id, range),
        queryFn: ({ signal }) =>
            request<PlaylistItemsPage>(
                'GET',
                `/playlists/${encodeURIComponent(id)}/items?offset=${range.offset}&limit=${range.limit}${searchParam(range.search)}`,
                { signal },
            ),
    });
}

export function usePlaylistItems(id: string, ranges: ItemsRange[]) {
    return useQueries({ queries: ranges.map(range => playlistItemsQuery(id, range)) });
}

export function usePlaylistGroups(id: string, enabled: boolean, search = '') {
    return useQuery({
        queryKey: playlistKeys.groupsView(id, search),
        queryFn: ({ signal }) =>
            request<PlaylistGroups>(
                'GET',
                `/playlists/${encodeURIComponent(id)}/groups${searchParam(search).replace('&', '?')}`,
                {
                    signal,
                },
            ),
        enabled,
    });
}

export type GroupExpansion = {
    index?: number;
    expanded: boolean;
    revision: number;
};

// What the indexes of the groups stand for: their names and the runs of the
// playlist they cover, whichever of them are folded.
const groupsLayout = (groups: PlaylistGroups | undefined) =>
    JSON.stringify(groups?.groups.map(({ name, count, firstPosition }) => [name, count, firstPosition]));

export function useSetGroupExpanded(id: string) {
    const client = useQueryClient();
    const key = playlistKeys.groups(id);
    return useMutation({
        mutationFn: async ({ index, expanded, revision }: GroupExpansion) => {
            const groupsPath = `/playlists/${encodeURIComponent(id)}/groups`;
            const path = index === undefined ? groupsPath : `${groupsPath}/${index}`;
            const shown = groupsLayout(client.getQueryData(playlistKeys.groupsView(id, '')));
            try {
                return await request<unknown>('PATCH', path, { body: { expanded, revision } });
            } catch (error) {
                // A fold moves the revision itself, half a second after it is made,
                // and the next fold is made on the revision before. It is made again
                // on the new one where the groups are still those shown.
                if (!(error instanceof ApiError) || error.code !== 'playlistChanged') throw error;
                const now = await request<PlaylistGroups>('GET', groupsPath);
                if (groupsLayout(now) !== shown) throw error;
                return request<unknown>('PATCH', path, { body: { expanded, revision: now.revision } });
            }
        },
        onMutate: async ({ index, expanded }) => {
            await client.cancelQueries({ queryKey: key });
            const predictions: Prediction[] = [];
            for (const [queryKey, data] of client.getQueriesData<PlaylistGroups>({ queryKey: key })) {
                if (!data) continue;
                predictions.push(
                    predict(client, queryKey, data, {
                        ...data,
                        groups: data.groups.map(group =>
                            index === undefined || group.index === index ? { ...group, expanded } : group,
                        ),
                    }),
                );
            }
            return predictions;
        },
        onError: (_error, _variables, predictions) => revert(client, predictions ?? []),
    });
}

// The marks of a track once the player has the mark: its own rating as stars
// when the mark is taken away.
function predictedMarks(mark: number, rating: number) {
    return { mark, displayingMark: mark || rating * 5 };
}

function withPlayingMark(player: PlayerSnapshot, mark: number): PlayerSnapshot {
    return player.track
        ? { ...player, track: { ...player.track, ...predictedMarks(mark, player.track.rating) } }
        : player;
}

// The page with the mark on the items `named` by their indexes; itself where
// that changes nothing. A track whose file is missing keeps no mark.
function withItemMarks(page: PlaylistItemsPage, named: (index: number) => boolean, mark: number): PlaylistItemsPage {
    const items = page.items.map(item =>
        named(item.index) && !item.dead && item.mark !== mark
            ? { ...item, ...predictedMarks(mark, item.rating) }
            : item,
    );
    return items.some((item, i) => item !== page.items[i]) ? { ...page, items } : page;
}

// A mark shown ahead of the player: in the loaded pages of the playlist, and
// in the player where it has one of the items.
export async function predictMarks(
    client: QueryClient,
    playlistId: string,
    named: (index: number) => boolean,
    mark: number,
): Promise<Prediction[]> {
    const pagesKey = playlistKeys.itemPages(playlistId);
    await client.cancelQueries({ queryKey: pagesKey });
    const predictions: Prediction[] = [];
    for (const [queryKey, page] of client.getQueriesData<PlaylistItemsPage>({ queryKey: pagesKey })) {
        const marked = page && withItemMarks(page, named, mark);
        if (marked && marked !== page) predictions.push(predict(client, queryKey, page, marked));
    }
    const player = client.getQueryData<PlayerSnapshot>(playerKeys.state);
    if (player?.track?.playlistId === playlistId && named(player.track.index))
        predictions.push(predict(client, playerKeys.state, player, withPlayingMark(player, mark)));
    return predictions;
}

// The marks are read from the player once it has answered, so that a prediction
// never outlives its request: the player's event follows only a change, and a
// mark the player does not keep changes nothing.
export function rereadMarks(client: QueryClient, playlistId: string) {
    void client.invalidateQueries({ queryKey: playlistKeys.itemPages(playlistId) });
    if (client.getQueryData<PlayerSnapshot>(playerKeys.state)?.track?.playlistId === playlistId)
        void client.invalidateQueries({ queryKey: playerKeys.state, exact: true });
}

// The marks the stars ask for one track are sent one after the other: in
// parallel they may reach the player in any order, and the last one asked for
// must be the one that stays. A mark overtaken by a later one before its turn
// is not sent. While a mark is on its way, whatever the player tells of its
// track is shown with it: the player's events tell of the states before it.
const markQueues = new Map<string, Promise<void>>();
const wantedMarks = new Map<string, number>();
const holdingClients = new WeakSet<QueryClient>();

function holdWantedMarks(client: QueryClient) {
    if (holdingClients.has(client)) return;
    holdingClients.add(client);
    client.getQueryCache().subscribe(event => {
        if (event.type !== 'updated' || event.action.type !== 'success' || !wantedMarks.size) return;
        const data: unknown = event.action.data;
        if (!data || isPrediction(data)) return;
        const queryKey = event.query.queryKey;
        if (queryKey.length === 1 && queryKey[0] === playerKeys.state[0]) {
            const player = data as PlayerSnapshot;
            const wanted = player.track && wantedMarks.get(trackKey(player.track.playlistId, player.track.index));
            if (typeof wanted === 'number' && player.track?.mark !== wanted)
                predict(client, queryKey, player, withPlayingMark(player, wanted));
        } else if (queryKey.length === 4 && queryKey[0] === 'playlists' && queryKey[2] === 'items') {
            const playlistId = queryKey[1] as string;
            const fetched = data as PlaylistItemsPage;
            let page = fetched;
            for (const { index } of fetched.items) {
                const wanted = wantedMarks.get(trackKey(playlistId, index));
                if (wanted !== undefined) page = withItemMarks(page, at => at === index, wanted);
            }
            if (page !== fetched) predict(client, queryKey, fetched, page);
        }
    });
}

// A mark given otherwise, as from a menu, takes the place of the one the stars
// have on its way.
export function forgetStarMarks(playlistId: string, named: (index: number) => boolean) {
    const ofPlaylist = `${playlistId}/`;
    for (const key of [...wantedMarks.keys()])
        if (key.startsWith(ofPlaylist) && named(Number(key.slice(ofPlaylist.length)))) wantedMarks.delete(key);
}

// One item as the selection the routes take, without the revision of its
// playlist: the stars and the switch of a row each move it, and those given in
// quick succession must all count.
function oneItem(playlistId: string, index: number): ItemsSelection {
    return { playlists: [{ playlistId, indexes: [index] }] };
}

function sendMark({ playlistId, index, mark }: ItemMarkRequest): Promise<void> {
    const key = trackKey(playlistId, index);
    wantedMarks.set(key, mark);
    const turn = async () => {
        if (wantedMarks.get(key) !== mark) return;
        try {
            await request<unknown>('POST', '/items/mark', { body: { ...oneItem(playlistId, index), mark } });
        } finally {
            if (wantedMarks.get(key) === mark) wantedMarks.delete(key);
        }
    };
    const queued: Promise<void> = (markQueues.get(key) ?? Promise.resolve())
        .catch(() => {})
        .then(turn)
        .finally(() => {
            if (markQueues.get(key) === queued) markQueues.delete(key);
        });
    markQueues.set(key, queued);
    return queued;
}

// The mark the stars give; a menu marks with `useSetItemsMark`.
export function useSetItemMark() {
    const client = useQueryClient();
    holdWantedMarks(client);
    return useMutation({
        mutationFn: sendMark,
        onMutate: ({ playlistId, index, mark }: ItemMarkRequest) =>
            predictMarks(client, playlistId, at => at === index, mark),
        onError: (_error, _asked, predictions) => revert(client, predictions ?? []),
        onSettled: (_data, _error, { playlistId }) => rereadMarks(client, playlistId),
    });
}

// Shown at once in the row and in its group's switch; the `playlists` event
// brings the player's own word.
export function useSetItemEnabled() {
    const client = useQueryClient();
    return useMutation({
        mutationFn: ({ playlistId, index, enabled }: ItemEnabledRequest) =>
            request<unknown>('POST', '/items/enabled', { body: { ...oneItem(playlistId, index), enabled } }),
        onMutate: async ({ playlistId, index, enabled }) => {
            await client.cancelQueries({ queryKey: playlistKeys.playlist(playlistId) });
            const predictions: Prediction[] = [];
            for (const [queryKey, page] of client.getQueriesData<PlaylistItemsPage>({
                queryKey: playlistKeys.itemPages(playlistId),
            })) {
                if (!page?.items.some(item => item.index === index && item.enabled !== enabled)) continue;
                predictions.push(
                    predict(client, queryKey, page, {
                        ...page,
                        items: page.items.map(item => (item.index === index ? { ...item, enabled } : item)),
                    }),
                );
            }
            // The plain groups alone: a search's groups count its matches by position.
            const groups = client.getQueryData<PlaylistGroups>(playlistKeys.groupsView(playlistId, ''));
            if (predictions.length && groups)
                predictions.push(
                    predict(client, playlistKeys.groupsView(playlistId, ''), groups, {
                        ...groups,
                        groups: groups.groups.map(group =>
                            group.firstPosition <= index && index < group.firstPosition + group.count
                                ? { ...group, enabledCount: group.enabledCount + (enabled ? 1 : -1) }
                                : group,
                        ),
                    }),
                );
            return predictions;
        },
        onError: (_error, _variables, predictions) => revert(client, predictions ?? []),
    });
}

export function useSortPlaylist(id: string) {
    return useMutation({
        mutationFn: (body: SortRequest) =>
            request<unknown>('POST', `/playlists/${encodeURIComponent(id)}/sort`, { body }),
    });
}

export function useRemoveNonExistent() {
    return useMutation({
        mutationFn: (id: string) =>
            request<{ removed: number }>('POST', `/playlists/${encodeURIComponent(id)}/items/removeNonExistent`),
    });
}

// The list follows by the playlist's event, once the player has read the files.
export function useReloadTags() {
    return useMutation({
        mutationFn: (id: string) => request<unknown>('POST', `/playlists/${encodeURIComponent(id)}/items/reloadInfo`),
    });
}

export function useMovePlaylistItems(id: string) {
    return useMutation({
        mutationFn: (body: MoveRequest) =>
            request<unknown>('POST', `/playlists/${encodeURIComponent(id)}/items/move`, { body }),
    });
}

// Under the playlist's key, so that a change of the playlist, tags written
// included, reads it again. A track gone from the playlist leaves the last
// answer in place with an `itemNotFound` error beside it.
export function useTrackInfo(playlistId: string, fileUri: string) {
    return useQuery({
        queryKey: playlistKeys.trackInfo(playlistId, fileUri),
        queryFn: ({ signal }) =>
            request<TrackInfo>(
                'GET',
                `/playlists/${encodeURIComponent(playlistId)}/items/info?uri=${encodeURIComponent(fileUri)}`,
                { signal },
            ),
        enabled: playlistId !== '' && fileUri !== '',
    });
}

// The item's file, sent for the browser to save.
export function itemFileUrl(playlistId: string, fileUri: string): string {
    return `${basePath}/playlists/${encodeURIComponent(playlistId)}/items/file?uri=${encodeURIComponent(fileUri)}`;
}

// Asked only where the lyrics are to be shown: the player may go to the
// internet for them. Read again with the playlist, as the information is.
// With `keepPrevious` the last track's lyrics stay until the new ones come,
// for a view that follows the playing track and should not go blank between.
export function useLyrics(playlistId: string, fileUri: string, enabled: boolean, keepPrevious = false) {
    return useQuery({
        placeholderData: keepPrevious ? keepPreviousData : undefined,
        queryKey: playlistKeys.lyrics(playlistId, fileUri),
        queryFn: ({ signal }) =>
            request<Lyrics>(
                'GET',
                `/playlists/${encodeURIComponent(playlistId)}/items/lyrics?uri=${encodeURIComponent(fileUri)}`,
                { signal },
            ),
        enabled: enabled && playlistId !== '' && fileUri !== '',
    });
}

// The tracks by playlist, the playlists in the order they first appear.
export function groupByPlaylist<T extends { playlistId: string }>(tracks: Iterable<T>): Map<string, T[]> {
    const groups = new Map<string, T[]>();
    for (const track of tracks) {
        const group = groups.get(track.playlistId);
        if (group) group.push(track);
        else groups.set(track.playlistId, [track]);
    }
    return groups;
}
