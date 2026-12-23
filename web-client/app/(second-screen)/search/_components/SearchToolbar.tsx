'use client';

import { useEnqueue } from '@/app/_api/queue';
import { ToolbarButton } from '@/app/_components/buttons';
import { Icon } from '@/app/_components/icons';
import { ListToolbar } from '@/app/_components/lists';
import { useItemRemoval } from '@/app/_components/playlists';
import { useErrorToast } from '@/app/_components/toast';
import { useFavoriteRelink } from '@/app/_state/Favorites';
import { useFavoriteActions } from '@/app/_state/useFavoriteActions';
import ChecklistIcon from '@iconify-icons/material-symbols/checklist';
import HeartPlusIcon from '@iconify-icons/material-symbols/heart-plus';
import PlaylistAddIcon from '@iconify-icons/material-symbols/playlist-add';
import PlaylistPlayIcon from '@iconify-icons/material-symbols/playlist-play';
import QueueMusicIcon from '@iconify-icons/material-symbols/queue-music';
import TuneIcon from '@iconify-icons/material-symbols/tune';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SearchFieldsDialog } from './SearchFieldsDialog';
import { useSearchMode } from './SearchMode';
import { SearchPlaylistsDialog } from './SearchPlaylistsDialog';

export function SearchToolbar() {
    const { t } = useTranslation();
    const showError = useErrorToast();
    const mode = useSearchMode();
    const enqueue = useEnqueue();
    const favoriteActions = useFavoriteActions();
    const removal = useItemRemoval();
    const { relinking } = useFavoriteRelink();
    const [dialog, setDialog] = useState<'playlists' | 'fields' | null>(null);
    const closeDialog = () => setDialog(null);
    const selection = mode.itemsSelection;
    const enqueueSelected = (atBeginning: boolean) => {
        if (selection) enqueue.mutate({ ...selection, atBeginning }, { onError: showError });
    };
    const addSelectedToFavorites = () => {
        if (selection) void favoriteActions.addSelection(selection).catch(showError);
    };

    return (
        <>
            <ListToolbar
                mode={mode}
                searchPlaceholder={t('search.placeholder')}
                externalSearch={{ value: mode.typed, onChange: mode.setTyped }}
                idle={
                    <>
                        <ToolbarButton title={t('search.fields')} onClick={() => setDialog('fields')}>
                            <Icon icon={TuneIcon} />
                        </ToolbarButton>
                        <ToolbarButton
                            title={t('playlist.select')}
                            disabled={mode.rows.count === 0 || relinking !== null}
                            onClick={() => mode.setMode('select')}
                        >
                            <Icon icon={ChecklistIcon} />
                        </ToolbarButton>
                        <span />
                    </>
                }
                moreActions={[
                    { label: t('search.playlists'), icon: QueueMusicIcon, onSelect: () => setDialog('playlists') },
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
                        label: t('favorites.add'),
                        icon: HeartPlusIcon,
                        disabled: mode.nothingSelected,
                        onSelect: addSelectedToFavorites,
                    },
                    ...removal.selectionItems(() => selection),
                ]}
            />
            {removal.dialogs}
            <SearchPlaylistsDialog open={dialog === 'playlists'} onClose={closeDialog} />
            <SearchFieldsDialog open={dialog === 'fields'} onClose={closeDialog} />
        </>
    );
}
