'use client';

import { useConnection } from '@/app/_api/helpers/connection';
import { usePlayerCommand, useSeekBy } from '@/app/_api/player';
import SkipNextIcon from '@iconify-icons/material-symbols/skip-next';
import SkipPreviousIcon from '@iconify-icons/material-symbols/skip-previous';
import clsx from 'clsx';
import { useTranslation } from 'react-i18next';
import { IconButton } from '../buttons';
import { Icon } from '../icons';
import { useErrorToast } from '../toast';
import styles from './TransportButton.module.scss';

const seekHoldDelay = 500;
const seekInterval = 500;
const seekStep = 10;

export type SkipButtonProps = {
    direction: 'next' | 'previous';
    className?: string;
};

// Switches the track on a tap, seeks in steps while held, as the player's buttons do.
export function SkipButton({ direction, className }: SkipButtonProps) {
    const { t } = useTranslation();
    const command = usePlayerCommand();
    const showError = useErrorToast();
    const { online } = useConnection();
    const seekBy = useSeekBy();
    const step = direction === 'next' ? seekStep : -seekStep;

    return (
        <IconButton
            title={t('player.holdToSeek', { action: t(`player.${direction}`) })}
            className={clsx(styles.button, className)}
            disabled={!online}
            hold={{ delay: seekHoldDelay, repeat: seekInterval, action: () => seekBy(step, showError) }}
            onClick={() => command.mutate(direction, { onError: showError })}
        >
            <Icon icon={direction === 'next' ? SkipNextIcon : SkipPreviousIcon} />
        </IconButton>
    );
}
