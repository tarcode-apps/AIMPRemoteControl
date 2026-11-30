'use client';

import { useFormats } from '@/app/_api/files';
import { useTransport, type PickSource } from '@/app/_api/helpers/transport';
import { useSetItemsEnabled } from '@/app/_api/items';
import { usePlayer } from '@/app/_api/player';
import { useRemoveNonExistent } from '@/app/_api/playlists';
import { useEnqueue } from '@/app/_api/queue';
import { useSettings } from '@/app/_api/settings';
import type { FileType, UploadFile } from '@/app/_api/types';
import { ToolbarButton } from '@/app/_components/buttons';
import { Icon } from '@/app/_components/icons';
import { ListToolbar } from '@/app/_components/lists';
import toolbarStyles from '@/app/_components/lists/ListToolbar.module.scss';
import { Menu, menuSeparator, type MenuEntry } from '@/app/_components/menus';
import { AddUrlDialog, useFileUpload, useItemRemoval, usePlaylistActions } from '@/app/_components/playlists';
import { useErrorToast, useToast } from '@/app/_components/toast';
import { useMediaQuery } from '@/app/_hooks/useMediaQuery';
import { useNavigation } from '@/app/_state/Navigation';
import { usePlaylistSelection } from '@/app/_state/PlaylistSelection';
import { useFavoriteActions } from '@/app/_state/useFavoriteActions';
import { media } from '@/app/_styles/media';
import { canPickFolders, pickedFiles, pickedFolder } from '@/app/_utils/droppedFiles';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { usePlaylistMode } from './PlaylistMode';
import { PlaylistSortDialog } from './SortDialog';

// The address of the file browser, adding to `playlistId` what it picks.
function filesScreenHref(playlistId: string, type: FileType) {
    return `/files/?to=${encodeURIComponent(playlistId)}&types=${type}`;
}

export function PlaylistToolbar() {
    const { t } = useTranslation();
    const showError = useErrorToast();
    const { openSecondScreen } = useNavigation();
    const docked = useMediaQuery(media.drawerDocked);
    const { selected, showTrack } = usePlaylistSelection();
    const playing = usePlayer().data?.track;
    const mode = usePlaylistMode();
    const enqueue = useEnqueue();
    const favoriteActions = useFavoriteActions();
    const playlistActions = usePlaylistActions();
    const removal = useItemRemoval();
    const fileUpload = useFileUpload();
    const toast = useToast();
    const permissions = useSettings().data?.permissions;
    const { data: formats } = useFormats();
    const fileInput = useRef<HTMLInputElement>(null);
    const folderInput = useRef<HTMLInputElement>(null);
    const [sortDialog, setSortDialog] = useState(false);
    const [urlDialog, setUrlDialog] = useState(false);
    const selection = mode.itemsSelection;
    const enqueueSelected = (atBeginning: boolean) => {
        if (selection) enqueue.mutate({ ...selection, atBeginning }, { onError: showError });
    };
    const addSelectedToFavorites = () => {
        if (selection) void favoriteActions.addSelection(selection).catch(showError);
    };
    const setItemsEnabled = useSetItemsEnabled();
    const switchSelected = (enabled: boolean) => {
        if (selection) setItemsEnabled.mutate({ ...selection, enabled }, { onError: showError });
    };
    // Only while the playlist shows its switch column: hidden, the player plays
    // every track.
    const switchEntries: MenuEntry[] = selected?.showSwitches
        ? [
              {
                  label: t('playlist.enableSelected'),
                  icon: 'check_box',
                  disabled: mode.nothingSelected,
                  onSelect: () => switchSelected(true),
              },
              {
                  label: t('playlist.disableSelected'),
                  icon: 'check_box_outline_blank',
                  disabled: mode.nothingSelected,
                  onSelect: () => switchSelected(false),
              },
          ]
        : [];
    // The extended search takes the text a search here was typed with; coming back
    // finds the plain playlist.
    const extendedSearch = {
        label: t('search.title'),
        icon: 'manage_search',
        onSelect: () => {
            const url = mode.text ? `/search/?q=${encodeURIComponent(mode.text)}` : '/search/';
            mode.leaveThen(() => openSecondScreen(url));
        },
    };

    const removeNonExistent = useRemoveNonExistent();
    const playlistEntries: MenuEntry[] = selected
        ? [
              {
                  label: t('playlist.removeNonExistent'),
                  icon: 'delete_sweep',
                  disabled: selected.readOnly,
                  onSelect: () =>
                      removeNonExistent.mutate(selected.id, {
                          onSuccess: ({ removed }) =>
                              toast.show(
                                  removed
                                      ? t('playlist.nonExistentRemoved', { number: removed })
                                      : t('playlist.noNonExistent'),
                              ),
                          onError: showError,
                      }),
              },
              menuSeparator,
              playlistActions.renameItem(selected),
              playlistActions.removeItem(selected),
          ]
        : [];

    // What the player's settings allow; a URL needs no permission.
    const canBrowse = selected !== undefined && permissions?.browseFiles === true;
    // The page sends the files picked in it where the transport can send them;
    // otherwise the transport may have the user pick them, and send them itself.
    const transport = useTransport();
    const pageSends = transport?.sendFiles !== undefined;
    const picker = transport?.picker;
    const canUpload = permissions?.uploadTracks === true && (pageSends || picker !== undefined);
    const canUploadFolder = canUpload && (pageSends ? canPickFolders() : picker?.folders === true);
    const pick = (input: HTMLInputElement | null, source: PickSource) => {
        if (pageSends) input?.click();
        else if (selected) fileUpload.pick({ playlistId: selected.id, placement: { kind: 'end' } }, source);
    };
    // Picked in the page's own dialog.
    const sendPicked = (input: HTMLInputElement, files: UploadFile[]) => {
        const refused = fileUpload.filesRefusal(files);
        if (refused) toast.show(refused);
        else if (selected) fileUpload.start({ playlistId: selected.id, placement: { kind: 'end' } }, files);
        // The same files may be picked again.
        input.value = '';
    };
    const browseEntries: MenuEntry[] =
        canBrowse && selected
            ? [
                  {
                      label: t('playlist.addFiles'),
                      icon: 'audio_file',
                      onSelect: () => mode.leaveThen(() => openSecondScreen(filesScreenHref(selected.id, 'audio'))),
                  },
                  {
                      label: t('playlist.addPlaylistFile'),
                      icon: 'queue_music',
                      onSelect: () => mode.leaveThen(() => openSecondScreen(filesScreenHref(selected.id, 'playlist'))),
                  },
              ]
            : [];
    const uploadEntries: MenuEntry[] = [
        ...(canUpload
            ? [{ label: t('playlist.upload'), icon: 'upload_file', onSelect: () => pick(fileInput.current, 'files') }]
            : []),
        ...(canUploadFolder
            ? [
                  {
                      label: t('playlist.uploadFolder'),
                      icon: 'drive_folder_upload',
                      onSelect: () => pick(folderInput.current, 'folder'),
                  },
              ]
            : []),
    ];
    const separator: MenuEntry[] = canBrowse || canUpload ? [menuSeparator] : [];
    const addEntries: MenuEntry[] = [
        ...browseEntries,
        ...uploadEntries,
        ...separator,
        { label: t('playlist.addUrl'), icon: 'link', onSelect: () => setUrlDialog(true) },
    ];

    return (
        <>
            <ListToolbar
                mode={mode}
                searchPlaceholder={t('playlist.searchPlaceholder')}
                idle={
                    <>
                        <Menu
                            title={t('playlist.add')}
                            icon="add"
                            Button={ToolbarButton}
                            disabled={!selected || selected.readOnly}
                            items={addEntries}
                        />
                        <ToolbarButton title={t('playlist.select')} onClick={() => mode.setMode('select')}>
                            <Icon>checklist</Icon>
                        </ToolbarButton>
                        <ToolbarButton
                            title={t('playlist.sort')}
                            disabled={!selected}
                            onClick={() => mode.setMode('sort')}
                        >
                            <Icon>sort</Icon>
                        </ToolbarButton>
                    </>
                }
                moreActions={[
                    {
                        label: t('playlist.goToPlaying'),
                        icon: 'my_location',
                        disabled: !playing,
                        onSelect: () => {
                            if (playing) showTrack({ playlistId: playing.playlistId, index: playing.index });
                        },
                    },
                    extendedSearch,
                    ...playlistEntries,
                ]}
                selectedActions={[
                    {
                        label: t('playlist.enqueue'),
                        icon: 'playlist_add',
                        disabled: mode.nothingSelected,
                        onSelect: () => enqueueSelected(false),
                    },
                    {
                        label: t('playlist.enqueueFirst'),
                        icon: 'playlist_play',
                        disabled: mode.nothingSelected,
                        onSelect: () => enqueueSelected(true),
                    },
                    {
                        label: t('favorites.add'),
                        icon: 'heart_plus',
                        disabled: mode.nothingSelected,
                        onSelect: addSelectedToFavorites,
                    },
                    ...switchEntries,
                    ...removal.selectionItems(() => selection),
                    ...(mode.mode === 'search' ? [extendedSearch] : []),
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
                            <Icon>sort</Icon>
                        </ToolbarButton>
                        {!docked && <span />}
                        <ToolbarButton
                            title={t('playlist.sortBy')}
                            disabled={!selected || selected.readOnly}
                            onClick={() => setSortDialog(true)}
                        >
                            <Icon>sort_by_alpha</Icon>
                        </ToolbarButton>
                        {selected && (
                            <PlaylistSortDialog
                                playlist={selected}
                                open={sortDialog}
                                onClose={() => setSortDialog(false)}
                            />
                        )}
                    </>
                }
            />
            {playlistActions.dialogs}
            {removal.dialogs}
            {urlDialog && selected && <AddUrlDialog playlist={selected} onClose={() => setUrlDialog(false)} />}
            <input
                ref={fileInput}
                type="file"
                multiple
                hidden
                accept={formats?.audio.map(extension => `.${extension}`).join(',')}
                onChange={event => sendPicked(event.target, pickedFiles(event.target.files!))}
            />
            {/* The whole folder, as a drop of it: the player adds what it plays. */}
            <input
                ref={folderInput}
                type="file"
                hidden
                {...{ webkitdirectory: '' }}
                onChange={event => sendPicked(event.target, pickedFolder(event.target.files!))}
            />
        </>
    );
}
