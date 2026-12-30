'use client';

import { useMediaQuery } from '@/app/_hooks/useMediaQuery';
import { useNavigation } from '@/app/_state/Navigation';
import { media } from '@/app/_styles/media';
import ArrowBackIcon from '@iconify-icons/material-symbols/arrow-back';
import MenuIcon from '@iconify-icons/material-symbols/menu';
import clsx from 'clsx';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { IconButton } from '../buttons';
import { DialogHostContext } from '../dialogs';
import { Icon, type IconSvg } from '../icons';
import { usePlayerPanel } from '../player';
import { useDrawer } from '../sidenav';
import styles from './Screen.module.scss';

export type ScreenProps = {
    title?: string;
    subtitle?: string;
    tabs?: ReactNode;
    // Takes the heading's place at the same height, so the content does not move.
    search?: ReactNode;
    // Shows a back arrow that does this instead of the usual navigation.
    onBack?(): void;
    // Another icon and title for that button, such as an arrow up a folder.
    backIcon?: IconSvg;
    backTitle?: string;
    actions?: ReactNode;
    // A strip under the app bar for a state the whole list is in.
    notice?: ReactNode;
    toolbar?: ReactNode;
    // Keeps the mini player in view on a phone, as the main screen does; a second
    // screen says so when playback can start from it.
    player?: boolean;
    children?: ReactNode;
};

export function Screen({
    title,
    subtitle,
    tabs,
    search,
    onBack,
    backIcon = ArrowBackIcon,
    backTitle,
    actions,
    notice,
    toolbar,
    player,
    children,
}: ScreenProps) {
    const { secondary, detail, open } = useDrawer();
    const { goBack, takeScreenFocus } = useNavigation();
    const { t } = useTranslation();
    const root = useRef<HTMLDivElement>(null);
    const withPlayer = player ?? !secondary;
    // On a phone held sideways a screen that keeps the mini player has its
    // toolbar in the mini player's bar, which goes up with the sheet; the screen
    // then has no bar of its own at the bottom. A pull on the toolbar pulls the sheet.
    const { toolbarSlot, toolbarGesture, covers } = usePlayerPanel();
    const barMerged = useMediaQuery(media.barMerged);
    const toolbarInPlayer = toolbar != null && withPlayer && barMerged && toolbarSlot !== null;
    const hasToolbar = toolbar != null && !toolbarInPlayer;

    // The toolbar keeps one place in the tree wherever it shows, so that what it
    // has open, such as a dialog with what was typed in it, outlives a turn of the
    // phone: it is drawn in an element of its own, which goes from the one bar to
    // the other. Its dialogs stand in the screen, as moving one would close it.
    const [places, setPlaces] = useState<{ toolbar: HTMLElement; dialogs: HTMLElement } | null>(null);
    const footer = useRef<HTMLElement>(null);
    const takePlaces = useCallback((dialogs: HTMLElement | null) => {
        if (!dialogs) return;
        const place = document.createElement('div');
        place.className = styles.place;
        setPlaces({ toolbar: place, dialogs });
        return () => place.remove();
    }, []);
    useLayoutEffect(() => {
        const bar = toolbarInPlayer ? toolbarSlot : footer.current;
        if (!places || !bar || places.toolbar.parentElement === bar) return;
        // A menu closes without a word when its element is moved; closed first, it tells.
        places.toolbar.querySelectorAll<HTMLElement>(':popover-open').forEach(shown => shown.hidePopover());
        bar.append(places.toolbar);
    }, [places, toolbarInPlayer, toolbarSlot]);

    // The focus asked for this screen goes to its list, else to the screen itself;
    // checked after each render, as the asking may come before the screen shows,
    // or while the player's sheet still has it out of reach.
    useEffect(() => {
        if (covers || !takeScreenFocus()) return;
        const element = root.current;
        (element?.querySelector<HTMLElement>('[role="listbox"]') ?? element)?.focus();
    });

    useEffect(() => {
        if (!hasToolbar) return;
        document.body.classList.add('has-toolbar');
        return () => document.body.classList.remove('has-toolbar');
    }, [hasToolbar]);

    // The player panel lives outside the screen and reads the class.
    useEffect(() => {
        if (!withPlayer) return;
        document.body.classList.add('has-player');
        return () => document.body.classList.remove('has-player');
    }, [withPlayer]);

    return (
        <div ref={root} tabIndex={-1} className={clsx(styles.screen, withPlayer && styles.withPlayer)}>
            <header className={clsx(styles.appBar, tabs && styles.withTabs, search && styles.withSearch)}>
                {secondary || onBack ? (
                    <IconButton
                        title={backTitle ?? t('nav.back')}
                        // A detail screen is left by its arrow even beside the docked
                        // drawer, whose links lead elsewhere; a second screen is one of those.
                        className={clsx(styles.nav, detail && styles.navDocked)}
                        onClick={onBack ?? goBack}
                    >
                        <Icon icon={backIcon} />
                    </IconButton>
                ) : (
                    <IconButton title={t('nav.menu')} className={styles.nav} onClick={open}>
                        <Icon icon={MenuIcon} />
                    </IconButton>
                )}
                {tabs && <div className={styles.tabs}>{tabs}</div>}
                {search ? (
                    <div className={styles.search}>{search}</div>
                ) : (
                    <div className={styles.heading}>
                        <h1 className={styles.title}>{title}</h1>
                        {subtitle && (
                            <p className={styles.subtitle} data-testid="screen-subtitle">
                                {subtitle}
                            </p>
                        )}
                    </div>
                )}
                <div className={styles.actions}>{actions}</div>
            </header>
            {notice && (
                <div className={styles.notice} role="status">
                    {notice}
                </div>
            )}
            <div className={styles.body}>{children}</div>
            {toolbar != null && (
                <footer ref={footer} className={clsx(styles.toolbar, toolbarInPlayer && styles.away)} />
            )}
            {toolbar != null &&
                places &&
                createPortal(
                    <div className={styles.place} {...(toolbarInPlayer ? toolbarGesture : undefined)}>
                        <DialogHostContext value={places.dialogs}>{toolbar}</DialogHostContext>
                    </div>,
                    places.toolbar,
                )}
            <div ref={takePlaces} className={styles.place} />
        </div>
    );
}
