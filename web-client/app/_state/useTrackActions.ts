'use client';

import type { TrackRef } from '@/app/_api/items';
import { usePlayer, usePlayTrack } from '@/app/_api/player';
import type { MenuItem } from '@/app/_components/menus';
import { useErrorToast } from '@/app/_components/toast';
import InfoIcon from '@iconify-icons/material-symbols/info';
import MyLocationIcon from '@iconify-icons/material-symbols/my-location';
import { useTranslation } from 'react-i18next';
import { useNavigation } from './Navigation';
import { usePlaylistSelection } from './PlaylistSelection';

// A track by its file, which outlives the playlist's revisions.
type TrackFile = {
    playlistId: string;
    fileUri: string;
};

function trackInfoHref({ playlistId, fileUri }: TrackFile): string {
    return `/track-info/?playlist=${encodeURIComponent(playlistId)}&uri=${encodeURIComponent(fileUri)}`;
}

// The way back to the track that plays, in its playlist, for the menu of a list.
export function usePlayingTrackItem(): MenuItem {
    const { t } = useTranslation();
    const playing = usePlayer().data?.track;
    const { showTrack } = usePlaylistSelection();
    return {
        label: t('playlist.goToPlaying'),
        icon: MyLocationIcon,
        disabled: !playing,
        onSelect: () => {
            if (playing) showTrack(playing);
        },
    };
}

export function useTrackActions() {
    const { t } = useTranslation();
    const showError = useErrorToast();
    const playTrack = usePlayTrack();
    const { goToTrack, showTrack } = usePlaylistSelection();
    const { openDetailScreen } = useNavigation();

    return {
        // From a screen other than its playlist: the playlist opens on it later.
        play(track: TrackRef) {
            playTrack.mutate(track, { onError: showError });
            goToTrack(track);
        },
        showItem: (track: TrackRef): MenuItem => ({
            label: t('playlist.goToTrack'),
            icon: MyLocationIcon,
            onSelect: () => showTrack(track),
        }),
        infoItem: (track: TrackFile): MenuItem => ({
            label: t('trackInfo.open'),
            icon: InfoIcon,
            onSelect: () => openDetailScreen(trackInfoHref(track)),
        }),
    };
}
