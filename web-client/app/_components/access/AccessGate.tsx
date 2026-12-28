'use client';

import { useAccessRequest } from '@/app/_api/accessRequest';
import { useAccessState } from '@/app/_api/helpers/transport';
import { useMediaQuery } from '@/app/_hooks/useMediaQuery';
import { media } from '@/app/_styles/media';
import CheckIcon from '@iconify-icons/material-symbols/check';
import ComputerIcon from '@iconify-icons/material-symbols/computer-outline';
import LockIcon from '@iconify-icons/material-symbols/lock-outline';
import clsx from 'clsx';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon, type IconSvg } from '../icons';
import styles from './AccessRequest.module.scss';
import { useAccessRequestView } from './useAccessRequestView';

// The client, or in its place the way to ask for access once the player has
// refused the page for want of a session. Nothing is asked of the player until
// the user says so.
export function AccessGate({ children }: { children: ReactNode }) {
    return useAccessState()?.refused ? <AccessScreen /> : children;
}

// A card in the middle of a narrow screen; two columns on a wide one, what the
// player is on the left, the steps of the request on the right.
function AccessScreen() {
    const { t } = useTranslation();
    const step = useAccessRequest().step;
    const wide = useMediaQuery(media.drawerDocked);
    const { body, actions, submit } = useAccessRequestView(undefined, 'screen');
    const waiting = step === 'waiting';
    const asking = step === 'idle' || step === 'form' || step === 'sending' || step === 'failed';
    const title = <h1 className={styles.title}>{t(waiting ? 'access.waiting' : 'access.title')}</h1>;
    const logo = (
        <div className={clsx(styles.logo, waiting && styles.waiting)}>
            {/* eslint-disable-next-line @next/next/no-img-element -- a file of the page's own, of no size to optimise */}
            <img src="/web-app-manifest-192x192.png" alt="" />
        </div>
    );
    const form = (className: string, children: ReactNode) => (
        <form
            className={className}
            onSubmit={event => {
                event.preventDefault();
                submit();
            }}
        >
            {children}
        </form>
    );

    if (wide)
        return (
            <main className={styles.split} data-testid="access-screen">
                <aside className={styles.panel}>
                    {logo}
                    <p className={styles.host}>{location.host}</p>
                    <ul className={styles.points}>
                        <Point icon={LockIcon}>{t('access.needed')}</Point>
                        <Point icon={ComputerIcon}>{t('access.whereToAllow')}</Point>
                        <Point icon={CheckIcon}>{t('access.remembered')}</Point>
                    </ul>
                </aside>
                <div className={styles.side}>
                    {form(
                        styles.sideForm,
                        <>
                            {title}
                            {body}
                            <div className={styles.actions}>{actions}</div>
                        </>,
                    )}
                </div>
            </main>
        );
    return (
        <main className={styles.screen} data-testid="access-screen">
            {form(
                styles.card,
                <>
                    {logo}
                    {title}
                    {!waiting && (
                        <p className={styles.chip}>
                            <Icon icon={LockIcon} />
                            {location.host}
                        </p>
                    )}
                    {asking && <p className={styles.intro}>{t('access.needed')}</p>}
                    {body}
                    <div className={styles.actions}>{actions}</div>
                </>,
            )}
            {asking && <p className={styles.note}>{t('access.whereToAllow')}</p>}
        </main>
    );
}

function Point({ icon, children }: { icon: IconSvg; children: ReactNode }) {
    return (
        <li>
            <span className={styles.pointIcon}>
                <Icon icon={icon} />
            </span>
            {children}
        </li>
    );
}
