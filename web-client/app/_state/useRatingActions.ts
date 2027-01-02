'use client';

import { useSetItemsMark, type TrackRef } from '@/app/_api/items';
import { useSetItemMark } from '@/app/_api/playlists';
import type { ItemsSelection } from '@/app/_api/types';
import type { Submenu } from '@/app/_components/menus';
import { useErrorToast } from '@/app/_components/toast';
import StarIcon from '@iconify-icons/material-symbols/star';
import { useTranslation } from 'react-i18next';

// The marks a track may be given, as the player's own menu lists them.
const marks = [5, 4, 3, 2, 1, 0];

// The player's menu of marks, for the menus of the lists: they rate where the
// stars of a row only show, or are not shown at all.
export function useRatingActions() {
    const { t } = useTranslation();
    const showError = useErrorToast();
    const setMark = useSetItemMark();
    const setMarks = useSetItemsMark();

    const menu = (rate: (mark: number) => void, current?: number, disabled?: boolean): Submenu => ({
        label: t('rating.title'),
        icon: StarIcon,
        inPlace: true,
        disabled,
        items: marks.map(mark => ({
            label: String(mark),
            checked: mark === current,
            onSelect: () => rate(mark),
        })),
    });

    return {
        // One track, the mark it has being the one chosen. It goes as the stars of
        // a row do, without the revision of its playlist. A track the player found
        // no file for is not marked.
        trackMenu: (track: TrackRef & { mark: number; dead: boolean }) =>
            menu(
                mark =>
                    setMark.mutate({ playlistId: track.playlistId, index: track.index, mark }, { onError: showError }),
                track.mark,
                track.dead,
            ),
        // Tracks that have no mark in common to show as chosen. A selection that
        // names nothing disables the menu.
        selectionMenu: (selection: ItemsSelection | undefined) => {
            const named = selection !== undefined && selection.playlists.length > 0 ? selection : undefined;
            return menu(
                mark => named && setMarks.mutate({ ...named, mark }, { onError: showError }),
                undefined,
                !named,
            );
        },
    };
}
