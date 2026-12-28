'use client';

import { useRemovePlaylist } from '@/app/_api/playlists';
import type { Playlist } from '@/app/_api/types';
import { usePlaylistSelection } from '@/app/_state/PlaylistSelection';
import { useTranslation } from 'react-i18next';
import { ConfirmDialog } from '../dialogs';

export type RemovePlaylistDialogProps = {
    playlist: Playlist;
    onClose(): void;
};

export function RemovePlaylistDialog({ playlist, onClose }: RemovePlaylistDialogProps) {
    const { t } = useTranslation();
    const remove = useRemovePlaylist();
    const { playlists, selected, select } = usePlaylistSelection();

    const confirm = () => {
        // The selection moves to a neighbour before the list loses the playlist, so
        // that the screen does not fall back to the first playlist meanwhile.
        if (selected?.id === playlist.id && playlists) {
            const index = playlists.indexOf(playlist);
            const neighbour = playlists[index + 1] ?? playlists[index - 1];
            if (neighbour) select(neighbour.id);
        }
        remove.mutate(playlist.id, { onSuccess: onClose });
    };

    return (
        <ConfirmDialog
            title={t('playlists.remove')}
            question={t('playlists.removeConfirm', { name: playlist.name })}
            action={t('actions.delete')}
            pending={remove.isPending}
            error={remove.error}
            onConfirm={confirm}
            onClose={onClose}
        />
    );
}
