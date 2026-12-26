'use client';

import { useEnqueue } from '@/app/_api/queue';
import { ToolbarButton } from '@/app/_components/buttons';
import { ConfirmDialog, SortDialog } from '@/app/_components/dialogs';
import { Icon } from '@/app/_components/icons';
import { ListToolbar } from '@/app/_components/lists';
import toolbarStyles from '@/app/_components/lists/ListToolbar.module.scss';
import { useItemRemoval } from '@/app/_components/playlists';
import { useErrorToast } from '@/app/_components/toast';
import { useMediaQuery } from '@/app/_hooks/useMediaQuery';
import { favoritesSortModes, useFavorites } from '@/app/_state/Favorites';
import { usePlayingTrackItem } from '@/app/_state/useTrackActions';
import { media } from '@/app/_styles/media';
import ChecklistIcon from '@iconify-icons/material-symbols/checklist';
import DeleteSweepIcon from '@iconify-icons/material-symbols/delete-sweep';
import HeartMinusIcon from '@iconify-icons/material-symbols/heart-minus';
import PlaylistAddIcon from '@iconify-icons/material-symbols/playlist-add';
import PlaylistPlayIcon from '@iconify-icons/material-symbols/playlist-play';
import SortIcon from '@iconify-icons/material-symbols/sort';
import SortByAlphaIcon from '@iconify-icons/material-symbols/sort-by-alpha';
import ViewListIcon from '@iconify-icons/material-symbols/view-list';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { selectionOf, useFavoritesMode } from './FavoritesMode';
import { GroupingDialog } from './GroupingDialog';

export function FavoritesToolbar() {
    const { t } = useTranslation();
    const showError = useErrorToast();
    const docked = useMediaQuery(media.drawerDocked);
    const mode = useFavoritesMode();
    const favorites = useFavorites();
    const enqueue = useEnqueue();
    const removal = useItemRemoval();
    const playingTrackItem = usePlayingTrackItem();
    const [dialog, setDialog] = useState<'grouping' | 'sort' | 'clear' | null>(null);
    const closeDialog = () => setDialog(null);
    const empty = mode.entries.length === 0;
    const selected = mode.selectedEntries();
    const enqueueSelected = (atBeginning: boolean) =>
        enqueue.mutate({ ...selectionOf(selected), atBeginning }, { onError: showError });

    return (
        <>
            <ListToolbar
                mode={mode}
                searchPlaceholder={t('favorites.searchPlaceholder')}
                idle={
                    <>
                        <span />
                        <ToolbarButton
                            title={t('playlist.select')}
                            disabled={empty}
                            onClick={() => mode.setMode('select')}
                        >
                            <Icon icon={ChecklistIcon} />
                        </ToolbarButton>
                        <ToolbarButton title={t('playlist.sort')} disabled={empty} onClick={() => mode.setMode('sort')}>
                            <Icon icon={SortIcon} />
                        </ToolbarButton>
                    </>
                }
                moreActions={[
                    playingTrackItem,
                    { label: t('favorites.groupBy'), icon: ViewListIcon, onSelect: () => setDialog('grouping') },
                    {
                        label: t('favorites.clear'),
                        icon: DeleteSweepIcon,
                        disabled: favorites.records.length === 0,
                        onSelect: () => setDialog('clear'),
                    },
                ]}
                selectedActions={[
                    {
                        label: t('playlist.enqueue'),
                        icon: PlaylistAddIcon,
                        disabled: mode.nothingSelected,
                        onSelect: () => enqueueSelected(false),
                    },
                    {
                        label: t('playlist.enqueueFirst'),
                        icon: PlaylistPlayIcon,
                        disabled: mode.nothingSelected,
                        onSelect: () => enqueueSelected(true),
                    },
                    {
                        label: t('favorites.remove'),
                        icon: HeartMinusIcon,
                        disabled: mode.nothingSelected,
                        onSelect: () => mode.removeFavorites(selected),
                    },
                    ...removal.selectionItems(() => selectionOf(selected), mode.afterRemoval(selected)),
                ]}
                sorting={
                    <>
                        <span />
                        <span />
                        <ToolbarButton
                            title={t('playlist.closeSort')}
                            className={toolbarStyles.active}
                            onClick={() => mode.setMode(null)}
                        >
                            <Icon icon={SortIcon} />
                        </ToolbarButton>
                        {!docked && <span />}
                        <ToolbarButton title={t('playlist.sortBy')} onClick={() => setDialog('sort')}>
                            <Icon icon={SortByAlphaIcon} />
                        </ToolbarButton>
                    </>
                }
            />
            {removal.dialogs}
            <GroupingDialog open={dialog === 'grouping'} onClose={closeDialog} />
            <SortDialog
                open={dialog === 'sort'}
                onClose={closeDialog}
                modes={favoritesSortModes}
                onSubmit={({ by, descending }) => {
                    favorites.sort(by, descending);
                    closeDialog();
                }}
            />
            {dialog === 'clear' && (
                <ConfirmDialog
                    title={t('favorites.clear')}
                    question={t('favorites.clearConfirm')}
                    action={t('actions.clear')}
                    onConfirm={() => {
                        favorites.clear();
                        closeDialog();
                    }}
                    onClose={closeDialog}
                />
            )}
        </>
    );
}
