'use client';

import { errorMessage } from '@/app/_api/helpers/errors';
import { useTransport } from '@/app/_api/helpers/transport';
import { itemFileUrl } from '@/app/_api/playlists';
import { useSettings } from '@/app/_api/settings';
import DownloadIcon from '@iconify-icons/material-symbols/download';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { TextButton } from '../buttons';
import { Dialog } from '../dialogs';
import type { MenuItem } from '../menus';
import styles from './PlaylistDialogs.module.scss';

// A track by its file, as the lists and the player name it. A stream has no file
// to download, nor has a track the player found no file for; a part of a
// container file downloads as the whole album's file.
export type DownloadableTrack = {
    playlistId: string;
    fileUri: string;
    isUrl: boolean;
    inContainer: boolean;
    dead?: boolean;
};

export type TrackDownload = {
    // "Download" where the settings allow it, nothing otherwise.
    trackItems(track: DownloadableTrack): MenuItem[];
    // The failure, for the caller to render.
    dialogs: ReactNode;
};

export function useTrackDownload(): TrackDownload {
    const { t } = useTranslation();
    const save = useTransport()?.save;
    const allowed = useSettings().data?.permissions.downloadTracks === true;
    const [error, setError] = useState<unknown>(null);
    const close = () => setError(null);

    return {
        trackItems: track =>
            allowed && save
                ? [
                      {
                          label: t(track.inContainer ? 'playlist.downloadAlbum' : 'playlist.download'),
                          icon: DownloadIcon,
                          disabled: track.isUrl || track.dead,
                          onSelect: () => void save(itemFileUrl(track.playlistId, track.fileUri)).catch(setError),
                      },
                  ]
                : [],
        dialogs: error !== null && (
            <Dialog
                open
                compact
                title={t('playlist.download')}
                onClose={close}
                onSubmit={close}
                actions={<TextButton type="submit">{t('actions.ok')}</TextButton>}
            >
                <p className={styles.error}>{errorMessage(error, t)}</p>
            </Dialog>
        ),
    };
}
