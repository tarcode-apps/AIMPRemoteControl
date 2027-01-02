'use client';

import { selectionHolds, useDequeue, useEnqueue, useQueue } from '@/app/_api/queue';
import type { ItemsSelection } from '@/app/_api/types';
import { shortcuts } from '@/app/_components/keys';
import type { MenuItem } from '@/app/_components/menus';
import { useErrorToast } from '@/app/_components/toast';
import DoNotDisturbOnIcon from '@iconify-icons/material-symbols/do-not-disturb-on-outline';
import PlaylistAddIcon from '@iconify-icons/material-symbols/playlist-add';
import PlaylistPlayIcon from '@iconify-icons/material-symbols/playlist-play';
import { useTranslation } from 'react-i18next';

// Queueing what a selection names and taking it out of the queue again, for the
// menus of the lists and for their keys. A selection that names nothing does
// nothing, and its items are disabled. A track the player found no file for is
// `lost`: it has nothing to play, so it is only taken out of the queue.
export function useQueueActions() {
    const { t } = useTranslation();
    const showError = useErrorToast();
    const enqueue = useEnqueue();
    const dequeue = useDequeue();
    const queued = useQueue().data?.items;

    const names = (selection: ItemsSelection | undefined): selection is ItemsSelection =>
        selection !== undefined && selection.playlists.length > 0;
    const add = (selection: ItemsSelection | undefined, atBeginning = false) => {
        if (names(selection)) enqueue.mutate({ ...selection, atBeginning }, { onError: showError });
    };
    // Only a selection made in the playlists themselves tells which tracks it
    // names; a search's may hold any of the queue.
    const inQueue = (selection: ItemsSelection) =>
        queued !== undefined &&
        (selection.search
            ? queued.length > 0
            : queued.some(item => selectionHolds(selection, item.playlistId, item.index)));
    // Asked whatever the queue here holds: it may be behind the player's.
    const remove = (selection: ItemsSelection | undefined) => {
        if (names(selection)) dequeue.mutate(selection, { onError: showError });
    };

    return {
        enqueue: add,
        dequeue: remove,
        items(selection: ItemsSelection | undefined, lost = false): MenuItem[] {
            const disabled = !names(selection);
            return [
                {
                    label: t('playlist.enqueue'),
                    icon: PlaylistAddIcon,
                    shortcut: shortcuts.enqueue,
                    disabled: disabled || lost,
                    onSelect: () => add(selection),
                },
                {
                    label: t('playlist.enqueueFirst'),
                    icon: PlaylistPlayIcon,
                    disabled: disabled || lost,
                    onSelect: () => add(selection, true),
                },
                {
                    label: t('queue.remove'),
                    icon: DoNotDisturbOnIcon,
                    shortcut: shortcuts.dequeue,
                    disabled: disabled || !inQueue(selection),
                    onSelect: () => remove(selection),
                },
            ];
        },
    };
}
