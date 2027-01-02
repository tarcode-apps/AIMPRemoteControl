'use client';

import { ToolbarButton } from '@/app/_components/buttons';
import { Icon } from '@/app/_components/icons';
import { ListToolbar } from '@/app/_components/lists';
import { useItemRemoval } from '@/app/_components/playlists';
import { useErrorToast } from '@/app/_components/toast';
import { useFavoriteRelink } from '@/app/_state/Favorites';
import { useFavoriteActions } from '@/app/_state/useFavoriteActions';
import { useQueueActions } from '@/app/_state/useQueueActions';
import { useRatingActions } from '@/app/_state/useRatingActions';
import ChecklistIcon from '@iconify-icons/material-symbols/checklist';
import HeartPlusIcon from '@iconify-icons/material-symbols/heart-plus';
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
    const queueActions = useQueueActions();
    const favoriteActions = useFavoriteActions();
    const rating = useRatingActions();
    const removal = useItemRemoval({ remove: true, deleteFromDisk: true });
    const { relinking } = useFavoriteRelink();
    const [dialog, setDialog] = useState<'playlists' | 'fields' | null>(null);
    const closeDialog = () => setDialog(null);
    const selection = mode.itemsSelection;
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
                    ...queueActions.items(selection),
                    {
                        label: t('favorites.add'),
                        icon: HeartPlusIcon,
                        disabled: mode.nothingSelected,
                        onSelect: addSelectedToFavorites,
                    },
                    rating.selectionMenu(selection),
                    ...removal.selectionItems(() => selection),
                ]}
            />
            {removal.dialogs}
            <SearchPlaylistsDialog open={dialog === 'playlists'} onClose={closeDialog} />
            <SearchFieldsDialog open={dialog === 'fields'} onClose={closeDialog} />
        </>
    );
}
