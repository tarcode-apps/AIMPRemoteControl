'use client';

import { useConnection } from '@/app/_api/helpers/connection';
import { usePlayer, usePlayerPosition, useSetPlayer } from '@/app/_api/player';
import clsx from 'clsx';
import { useTranslation } from 'react-i18next';
import { TrackCover } from '../cover';
import { useErrorToast } from '../toast';
import { Marquee } from './Marquee';
import styles from './MiniPlayer.module.scss';
import { PlayButton } from './PlayButton';
import { usePlayerPanel } from './PlayerPanel';
import { SeekBar } from './SeekBar';
import { SkipButton } from './SkipButton';

// The cover's CSS size; the full player's cover starts out at it, see NowPlaying.
export const miniCoverSize = 48;

export type MiniPlayerProps = {
    onExpand(): void;
};

export function MiniPlayer({ onExpand }: MiniPlayerProps) {
    const { t } = useTranslation();
    const { expanded, docked, setToolbarSlot } = usePlayerPanel();
    const { data: player } = usePlayer();
    const setPlayer = useSetPlayer();
    const showError = useErrorToast();
    const { online } = useConnection();
    const shown = !expanded && !docked;
    const position = usePlayerPosition(player, shown);
    const track = player?.track ?? null;
    const duration = track ? (player?.duration ?? 0) : 0;

    return (
        <div className={styles.miniPlayer}>
            {/* Under everything: opens the player from wherever nothing else is. */}
            <button
                type="button"
                className={styles.expand}
                onClick={onExpand}
                title={t('player.expand')}
                aria-label={t('player.expand')}
            />
            {/* Kept while the full player is open: the bar comes back as that closes,
                and an image loaded anew would show the placeholder first. */}
            <TrackCover
                hash={track?.coverHash}
                size={miniCoverSize}
                className={clsx(styles.cover, !online && styles.offline)}
            />
            <div className={styles.track}>
                {track && <Marquee className={styles.title}>{track.title}</Marquee>}
                {track?.artist && <span className={styles.artist}>{track.artist}</span>}
            </div>
            <div className={styles.controls}>
                <SkipButton direction="previous" />
                <PlayButton />
                <SkipButton direction="next" />
            </div>
            <div ref={setToolbarSlot} className={styles.toolbarSlot} data-toolbar-slot />
            <SeekBar
                title={t('player.position')}
                className={styles.progress}
                value={position}
                max={duration}
                disabled={!online}
                onCommit={value => setPlayer.mutate({ position: value }, { onError: showError })}
            />
        </div>
    );
}
