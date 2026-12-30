'use client';

import { useFocusKept } from '@/app/_hooks/useFocusKept';
import { useMediaQuery } from '@/app/_hooks/useMediaQuery';
import { useNavigation } from '@/app/_state/Navigation';
import { media } from '@/app/_styles/media';
import clsx from 'clsx';
import {
    createContext,
    useContext,
    useEffect,
    useEffectEvent,
    useLayoutEffect,
    useRef,
    useState,
    type PointerEvent,
    type ReactNode,
    type SyntheticEvent,
} from 'react';
import { holdMarquees, releaseMarquees } from './Marquee';
import { MiniPlayer } from './MiniPlayer';
import miniStyles from './MiniPlayer.module.scss';
import { NowPlaying } from './NowPlaying';
import nowPlayingStyles from './NowPlaying.module.scss';
import styles from './PlayerPanel.module.scss';
import { sheetWay, useSheetDrag } from './useSheetDrag';

const settleTimeout = 1000;

export type PlayerPanelContextValue = {
    expanded: boolean;
    docked: boolean;
    expand(): void;
    collapse(): void;
    // The sheet rests open over the screen, which is out of reach then. Set by
    // PlayerPanel.
    covers: boolean;
    setCovers(covers: boolean): void;
    // Where a screen's toolbar goes on a phone held sideways, the mini player's
    // bar holding both (Screen); set by MiniPlayer.
    toolbarSlot: HTMLElement | null;
    setToolbarSlot(element: HTMLElement | null): void;
    // The sheet's drag, for that toolbar: a portal, whose events go up the
    // screen's tree, not the panel's. Set by PlayerPanel.
    toolbarGesture: SheetGesture;
    setSheetGesture(gesture: SheetGesture): void;
};

type SheetGesture = {
    onPointerDown(event: PointerEvent): void;
    onClickCapture(event: SyntheticEvent): void;
};

const PlayerPanelContext = createContext<PlayerPanelContextValue | null>(null);

export function usePlayerPanel(): PlayerPanelContextValue {
    const value = useContext(PlayerPanelContext);
    if (!value) throw new Error('usePlayerPanel must be used inside <PlayerPanelProvider>');
    return value;
}

// The sheet is up on the player's history entry, see useNavigation.
export function PlayerPanelProvider({ children }: { children: ReactNode }) {
    const docked = useMediaQuery(media.playerDocked);
    const { playerUp: expanded, goToPlayer, leavePlayer } = useNavigation();
    const [covers, setCovers] = useState(false);
    const [toolbarSlot, setToolbarSlot] = useState<HTMLElement | null>(null);
    const sheetGesture = useRef<SheetGesture | null>(null);
    const [toolbarGesture] = useState<SheetGesture>(() => ({
        onPointerDown: event => sheetGesture.current?.onPointerDown(event),
        onClickCapture: event => sheetGesture.current?.onClickCapture(event),
    }));

    useEffect(() => {
        if (!expanded) return;
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') leavePlayer();
        };
        document.addEventListener('keydown', onKeyDown);
        return () => document.removeEventListener('keydown', onKeyDown);
    }, [expanded, leavePlayer]);

    const value: PlayerPanelContextValue = {
        expanded,
        docked,
        expand: () => {
            closeKeyboard();
            goToPlayer();
        },
        collapse: leavePlayer,
        covers,
        setCovers,
        toolbarSlot,
        setToolbarSlot,
        toolbarGesture,
        setSheetGesture: gesture => {
            sheetGesture.current = gesture;
        },
    };

    return <PlayerPanelContext value={value}>{children}</PlayerPanelContext>;
}

// The keyboard of a focused field would take the room the sheet opens into.
function closeKeyboard() {
    const active = document.activeElement;
    if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) active.blur();
}

// By layout, which the cover's own transform leaves alone.
function offsetIn(element: HTMLElement, ancestor: HTMLElement) {
    let x = 0;
    let y = 0;
    for (let at: Element | null = element; at instanceof HTMLElement && at !== ancestor; at = at.offsetParent) {
        x += at.offsetLeft;
        y += at.offsetTop;
    }
    return { x, y };
}

// The sheet's way, and where the full player's cover starts its own from: the
// mini player's cover, relative to the full one's place. Numbers of px, for the
// styles that move them by the progress. A full cover hidden for want of room
// has no place: the sheet still stretches, and the mini one fades with its bar.
// All is read before anything is written: a read after a write would have the
// player styled and laid out anew on the spot, as the sheet sets out.
function measureSheet(panel: HTMLElement, mini: HTMLElement) {
    const from = mini.querySelector<HTMLElement>(`.${CSS.escape(miniStyles.cover)}`);
    const to = panel.querySelector<HTMLElement>(`.${CSS.escape(nowPlayingStyles.coverBox)}`);
    const values: Record<string, number> = { '--sheet-way': sheetWay(panel, mini) };
    const flies = !!to?.offsetWidth;
    if (from && to && flies) {
        const start = offsetIn(from, panel);
        const end = offsetIn(to, panel);
        Object.assign(values, {
            '--cover-x': start.x - end.x,
            '--cover-y': start.y - end.y,
            '--cover-start': from.offsetWidth,
            '--cover-size': to.offsetWidth,
        });
    }
    from?.style.setProperty('--cover-flies', flies ? '1' : '0');
    for (const [name, value] of Object.entries(values)) panel.style.setProperty(name, String(value));
}

// The full player's image is decoded only as the sheet sets out from the mini
// player, behind the mini player's image, which stays opaque over it meanwhile
// and fades from where the sheet is by the time it is done
// (NowPlaying.module.scss); on the way down the image is there. The mark is set
// on the mini one's layer alone: on the panel, every element of the player
// would inherit it and be styled anew.
function setOutCover(panel: HTMLElement, fromMini: boolean) {
    const preview = panel.querySelector<HTMLElement>(`.${CSS.escape(nowPlayingStyles.coverPreview)}`);
    const image = panel.querySelector<HTMLImageElement>(`.${CSS.escape(nowPlayingStyles.coverImage)} img:last-of-type`);
    if (!preview) return;
    if (!fromMini || !image) {
        preview.style.setProperty('--cover-decoded-at', '0');
        return;
    }
    preview.style.setProperty('--cover-decoded-at', '1');
    const decoded = () =>
        preview.style.setProperty('--cover-decoded-at', getComputedStyle(panel).getPropertyValue('--sheet-progress'));
    // A failure leaves the image as it is, which is no reason to keep the mini one.
    image.decode().then(decoded, decoded);
}

export function PlayerPanel() {
    const { expanded, docked, expand, collapse, setCovers, setSheetGesture } = usePlayerPanel();
    const panelRef = useRef<HTMLElement>(null);
    const miniRef = useRef<HTMLDivElement>(null);
    // From a change of state, or a release of the drag, until the sheet settles.
    const [moving, setMoving] = useState(false);
    const [settledAs, setSettledAs] = useState(expanded);
    if (settledAs !== expanded) {
        setSettledAs(expanded);
        setMoving(true);
    }
    const drag = useSheetDrag({
        panelRef,
        handleRef: miniRef,
        expanded,
        enabled: !docked,
        onPull: () => {
            closeKeyboard();
            const panel = panelRef.current;
            if (!panel || !miniRef.current) return;
            measureSheet(panel, miniRef.current);
            setOutCover(panel, !expanded);
            if (!expanded) holdMarquees(miniRef.current);
        },
        onExpand: () => {
            setMoving(true);
            expand();
        },
        onCollapse: () => {
            setMoving(true);
            collapse();
        },
    });
    useLayoutEffect(() => setSheetGesture(drag.handlers));
    const inMotion = moving || drag.dragging;
    // Whether the sheet last came to rest open. What can be reached in it and
    // through it changes only then, not as it sets out: those are inherited
    // (pointer-events, inert), and a change of them has every element of the
    // player styled anew, which would hold up the first frames.
    const [restsOpen, setRestsOpen] = useState(expanded);
    // Not in the render that sees the change of state, where moving is yet to be set.
    if (!inMotion && settledAs === expanded && restsOpen !== expanded) setRestsOpen(expanded);
    const restingDown = !docked && !restsOpen && !inMotion;
    // The screen under the sheet, likewise. One with a dialog open, as after a
    // turn of a tablet, stays in reach: the dialog shows over the sheet, and
    // would go out of reach with its screen.
    useLayoutEffect(() => {
        setCovers(restsOpen && !document.querySelector('main :modal'));
    }, [restsOpen, setCovers]);
    useFocusKept(miniRef, restsOpen);
    // The mini player's scrolling title runs only while the sheet rests down; a pull
    // holds it as it begins, the rest as React gets to it.
    useLayoutEffect(() => {
        const mini = miniRef.current;
        if (!mini || docked) return;
        if (restingDown) releaseMarquees(mini);
        else holdMarquees(mini);
    }, [restingDown, docked]);
    // Measured as the sheet sets out, and again when the panel changes size
    // meanwhile, as when the keyboard closes. A pull has set out as it began; a
    // tap or Back sets out here, towards the state it is going to.
    const setOut = useEffectEvent((panel: HTMLElement) => {
        if (!drag.dragging) setOutCover(panel, expanded);
    });
    useLayoutEffect(() => {
        const panel = panelRef.current;
        const mini = miniRef.current;
        if (!panel || !mini || !inMotion) return;
        measureSheet(panel, mini);
        setOut(panel);
        const observer = new ResizeObserver(() => measureSheet(panel, mini));
        observer.observe(panel);
        return () => observer.disconnect();
    }, [inMotion]);

    // A sheet that is hidden or already in place has no transition to end, and one
    // hidden on its way does not end it.
    useEffect(() => {
        if (!moving) return;
        const frame = window.requestAnimationFrame(() => {
            if (!panelRef.current?.getAnimations().length) setMoving(false);
        });
        const timer = window.setTimeout(() => setMoving(false), settleTimeout);
        return () => {
            window.cancelAnimationFrame(frame);
            window.clearTimeout(timer);
        };
    }, [moving]);

    return (
        <aside
            ref={panelRef}
            className={clsx(
                styles.panel,
                expanded && styles.expanded,
                restsOpen && styles.open,
                drag.dragging && styles.dragging,
                moving && styles.moving,
            )}
            onTransitionEnd={event => {
                if (event.target === event.currentTarget && event.propertyName === '--sheet-progress') setMoving(false);
            }}
            {...drag.handlers}
        >
            <div ref={miniRef} className={styles.mini} inert={restsOpen} data-testid="mini-player">
                <MiniPlayer onExpand={expand} />
            </div>
            {/* Drawn while the sheet is down too, where nothing of it shows: so that it is not drawn
                anew as the sheet sets out. Out of reach then. */}
            <div
                className={styles.full}
                inert={!docked && !restsOpen}
                data-resting-down={restingDown || undefined}
                data-testid="now-playing"
            >
                <NowPlaying />
            </div>
        </aside>
    );
}
