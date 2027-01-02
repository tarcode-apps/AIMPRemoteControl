import { useDebouncedValue } from '@/app/_hooks/useDebouncedValue';
import { noItems, sameSummary } from '@/app/_utils/summary';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ApiError } from './helpers/errors';
import { predict, revert, type Prediction } from './helpers/optimistic';
import { request } from './helpers/request';
import {
    forgetStarMarks,
    groupByPlaylist,
    playlistKeys,
    predictMarks,
    rereadMarks,
    type ItemsRange,
} from './playlists';
import type {
    ItemDetailsResponse,
    ItemsEnabledRequest,
    ItemsSelection,
    ItemsSummary,
    LocateResponse,
    PlaylistGroups,
    PlaylistItemsPage,
    PlaylistSelection,
    RemoveItemsRequest,
} from './types';

export const itemKeys = {
    summary: (key: string) => ['items', 'summary', key] as const,
};

// A track of some playlist, at the revision its index belongs to.
export type TrackRef = {
    playlistId: string;
    index: number;
    revision?: number;
};

// Tracks the client holds, as a selection by playlist, in the order of the first
// of each.
export function selectionOfTracks(tracks: Iterable<TrackRef>): ItemsSelection {
    return {
        playlists: [...groupByPlaylist(tracks)].map(([playlistId, group]) => ({
            playlistId,
            revision: group[0].revision,
            indexes: group.map(track => track.index),
        })),
    };
}

// Whether the ranges hold the span `first..last` whole.
function coveredBy(ranges: [number, number][]) {
    return (first: number, last: number) => ranges.some(([from, to]) => first >= from && last <= to);
}

// The switches are drawn ahead of the player, which reports the change through
// the `playlists` event only after its change filter has settled: the groups the
// ranges take whole, so that a group's switch does not show up empty meanwhile,
// and the rows of the loaded pages, so that they agree with their group's switch.
export function useSetItemsEnabled() {
    const client = useQueryClient();
    type Covered = ReturnType<typeof coveredBy>;

    // The groups of the list the ranges count: the playlist's own, or its search's.
    const predictGroups = (playlistId: string, search: string, covered: Covered, enabled: boolean) => {
        const key = playlistKeys.groupsView(playlistId, search);
        const groups = client.getQueryData<PlaylistGroups>(key);
        if (!groups) return [];
        const predicted = groups.groups.map(group =>
            covered(group.firstPosition, group.firstPosition + group.count - 1)
                ? { ...group, enabledCount: enabled ? group.count : 0 }
                : group,
        );
        return [predict(client, key, groups, { ...groups, groups: predicted })];
    };
    // The pages of the plain list, whose positions are the indexes.
    const predictRows = (playlistId: string, covered: Covered, enabled: boolean) => {
        const predictions: Prediction[] = [];
        const pages = client.getQueriesData<PlaylistItemsPage>({ queryKey: playlistKeys.itemPages(playlistId) });
        for (const [queryKey, page] of pages) {
            if (!page || (queryKey[3] as ItemsRange).search) continue;
            const items = page.items.map(item =>
                item.enabled !== enabled && covered(item.index, item.index) ? { ...item, enabled } : item,
            );
            if (items.some((item, i) => item !== page.items[i]))
                predictions.push(predict(client, queryKey, page, { ...page, items }));
        }
        return predictions;
    };

    return useMutation({
        mutationFn: (body: ItemsEnabledRequest) => request<unknown>('POST', '/items/enabled', { body }),
        onMutate: async ({ search = '', fields, playlists, enabled }) => {
            const predictions: Prediction[] = [];
            // Only a playlist's own list is cached by the positions the ranges count:
            // the extended search's are not, and indexes come from no list with switches.
            if (fields) return predictions;
            for (const selection of playlists) {
                if (!('ranges' in selection)) continue;
                const covered = coveredBy(selection.ranges);
                await client.cancelQueries({ queryKey: playlistKeys.playlist(selection.playlistId) });
                predictions.push(...predictGroups(selection.playlistId, search, covered, enabled));
                if (search === '') predictions.push(...predictRows(selection.playlistId, covered, enabled));
            }
            return predictions;
        },
        onError: (_error, _variables, predictions) => revert(client, predictions ?? []),
    });
}

// A track the client holds, with its file: the one name of it that stays.
export type FileTrack = TrackRef & { fileUri: string };

// What a menu marks with the user's stars, 0..5: tracks the client holds, or
// whatever a selection names.
export type MarkRequest = { mark: number } & ({ tracks: FileTrack[] } | { selection: ItemsSelection });

const selectionOf = (asked: MarkRequest) => ('tracks' in asked ? selectionOfTracks(asked.tracks) : asked.selection);

// Which items of its playlist a part of a selection names, by their indexes;
// nothing where only the player can tell, the positions being those of a search.
function namedBy(selection: ItemsSelection, part: PlaylistSelection): ((index: number) => boolean) | undefined {
    if ('indexes' in part) {
        const indexes = new Set(part.indexes);
        return index => indexes.has(index);
    }
    if (selection.search || selection.fields) return undefined;
    const covered = coveredBy(part.ranges);
    return index => covered(index, index);
}

// The mark a menu gives; the stars have `useSetItemMark`. It goes with the
// revisions it was made on. A mark moves the revision of its playlist itself,
// half a second after it is made, so the next one, from a menu opened before
// that, is refused: tracks held by their files are then looked for anew and
// marked where they are now, all of them or none.
export function useSetItemsMark() {
    const client = useQueryClient();
    return useMutation({
        mutationFn: async (asked: MarkRequest) => {
            const send = (selection: ItemsSelection) =>
                request<unknown>('POST', '/items/mark', { body: { ...selection, mark: asked.mark } });
            try {
                return await send(selectionOf(asked));
            } catch (error) {
                if (!('tracks' in asked) || !(error instanceof ApiError) || error.code !== 'playlistChanged')
                    throw error;
                const { found } = await request<LocateResponse>('POST', '/playlists/locate', {
                    body: { items: asked.tracks.map(({ fileUri, playlistId }) => ({ fileUri, playlistId })) },
                });
                const now = asked.tracks.flatMap(
                    track =>
                        found.find(item => item.playlistId === track.playlistId && item.fileUri === track.fileUri) ??
                        [],
                );
                if (now.length !== asked.tracks.length) throw error;
                return send(selectionOfTracks(now));
            }
        },
        onMutate: async asked => {
            const selection = selectionOf(asked);
            const predictions: Prediction[] = [];
            for (const part of selection.playlists) {
                const named = namedBy(selection, part);
                if (!named) continue;
                forgetStarMarks(part.playlistId, named);
                predictions.push(...(await predictMarks(client, part.playlistId, named, asked.mark)));
            }
            return predictions;
        },
        onError: (_error, _asked, predictions) => revert(client, predictions ?? []),
        onSettled: (_data, _error, asked) => {
            for (const { playlistId } of selectionOf(asked).playlists) rereadMarks(client, playlistId);
        },
    });
}

// Not predicted: the pages are windows over the playlists, which the `playlists`
// event reloads once the player has taken the items out.
export function useRemoveItems() {
    return useMutation({
        mutationFn: (body: RemoveItemsRequest) => request<unknown>('POST', '/items/remove', { body }),
    });
}

export function useItemDetails() {
    return useMutation({
        mutationFn: (body: ItemsSelection) => request<ItemDetailsResponse>('POST', '/items/details', { body }),
    });
}

// What a selection amounts to: `known` when the caller has it, as with everything
// selected, else summed up by the player, asked a moment after the selection
// settles. Until the player answers, the value last shown stands in, so that the
// figures never go away while the selection changes; without a selection nothing
// is selected.
export function useSelectionSummary(selection: ItemsSelection | undefined, known?: ItemsSummary): ItemsSummary {
    const key = selection && !known ? JSON.stringify(selection) : '';
    const settled = useDebouncedValue(key, 150);
    const { data } = useQuery({
        queryKey: itemKeys.summary(settled),
        queryFn: ({ signal }) => request<ItemsSummary>('POST', '/items/summary', { body: JSON.parse(settled), signal }),
        enabled: settled !== '',
    });
    const [shown, setShown] = useState(noItems);
    const current = known ?? (selection ? data : noItems);
    if (current && !sameSummary(current, shown)) setShown(current);
    return current ?? shown;
}
