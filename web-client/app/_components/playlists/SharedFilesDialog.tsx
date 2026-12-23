'use client';

import { usePlaylists } from '@/app/_api/playlists';
import { useSettings } from '@/app/_api/settings';
import { useNavigation } from '@/app/_state/Navigation';
import { usePlaylistSelection } from '@/app/_state/PlaylistSelection';
import { useSharedFiles } from '@/app/_state/Uploads';
import LockIcon from '@iconify-icons/material-symbols/lock';
import PlaylistAddIcon from '@iconify-icons/material-symbols/playlist-add';
import QueueMusicIcon from '@iconify-icons/material-symbols/queue-music';
import UploadFileIcon from '@iconify-icons/material-symbols/upload-file';
import clsx from 'clsx';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { TextButton } from '../buttons';
import { Dialog } from '../dialogs';
import dialogStyles from '../dialogs/Dialog.module.scss';
import { Icon } from '../icons';
import { Radio } from '../inputs';
import styles from './SharedFilesDialog.module.scss';
import { useFileUpload } from './useFileUpload';

// Files another app shared wait for the user to say which playlist they go to:
// one of the player's, at its end, or a new one.
export function SharedFilesDialog() {
    const shared = useSharedFiles();
    // Files shared anew are asked about anew.
    return shared ? <OpenSharedFilesDialog key={`${shared.files} ${shared.name}`} shared={shared} /> : null;
}

type OpenSharedFilesDialogProps = {
    shared: NonNullable<ReturnType<typeof useSharedFiles>>;
};

function OpenSharedFilesDialog({ shared }: OpenSharedFilesDialogProps) {
    const { t } = useTranslation();
    const playlists = usePlaylists().data;
    const permissions = useSettings().data?.permissions;
    const allowed = permissions?.uploadTracks === true;
    const { selected, select } = usePlaylistSelection();
    const { openScreen } = useNavigation();
    const fileUpload = useFileUpload();
    const sectionId = useId();
    // null: a new playlist. Until the user picks, the playlist on the screen, once it is known.
    const [picked, setChoice] = useState<string | null>();
    const choice = picked !== undefined ? picked : selected && !selected.readOnly ? selected.id : null;

    // The dialog goes as the files are sent: they are shared no more.
    const submit = () => {
        if (!allowed) return;
        if (choice === null) {
            fileUpload.pick({ playlistId: null }, 'shared');
            return;
        }
        fileUpload.pick({ playlistId: choice, placement: { kind: 'end' } }, 'shared');
        select(choice);
        openScreen('/');
    };

    return (
        <Dialog
            open
            title={t('upload.sharedTitle')}
            onClose={shared.drop}
            onSubmit={submit}
            header={
                <div className={styles.files}>
                    <Icon className={styles.filesIcon} icon={UploadFileIcon} />
                    <div className={styles.filesText}>
                        <span className={styles.fileName}>{shared.name}</span>
                        {shared.files > 1 && (
                            <span className={styles.more}>{t('upload.sharedMore', { count: shared.files - 1 })}</span>
                        )}
                    </div>
                </div>
            }
            actions={
                <>
                    <TextButton onClick={shared.drop}>{t('actions.cancel')}</TextButton>
                    <TextButton type="submit" disabled={!allowed}>
                        {t('upload.sharedSubmit')}
                    </TextButton>
                </>
            }
        >
            {permissions && !allowed && <p className={styles.error}>{t('upload.disabled')}</p>}
            {allowed && (
                <>
                    <p id={sectionId} className={styles.section}>
                        {t('upload.sharedTo')}
                    </p>
                    <div role="radiogroup" aria-labelledby={sectionId}>
                        <label className={dialogStyles.option}>
                            <Icon className={styles.rowIcon} icon={PlaylistAddIcon} />
                            <span className={dialogStyles.label}>{t('upload.newPlaylist')}</span>
                            <Radio name="playlist" checked={choice === null} onChange={() => setChoice(null)} />
                        </label>
                        {playlists?.map(playlist => (
                            <label
                                key={playlist.id}
                                className={clsx(dialogStyles.option, playlist.readOnly && dialogStyles.disabled)}
                            >
                                <Icon className={styles.rowIcon} icon={playlist.readOnly ? LockIcon : QueueMusicIcon} />
                                <span className={dialogStyles.label}>{playlist.name}</span>
                                <Radio
                                    name="playlist"
                                    checked={choice === playlist.id}
                                    disabled={playlist.readOnly}
                                    onChange={() => setChoice(playlist.id)}
                                />
                            </label>
                        ))}
                    </div>
                </>
            )}
        </Dialog>
    );
}
