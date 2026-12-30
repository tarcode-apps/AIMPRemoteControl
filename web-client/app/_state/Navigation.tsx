'use client';

import { connectionState, flashConnectionBanner } from '@/app/_api/helpers/connection';
import { useMediaQuery } from '@/app/_hooks/useMediaQuery';
import { media } from '@/app/_styles/media';
import { usePathname, useRouter, useSelectedLayoutSegment } from 'next/navigation';
import {
    createContext,
    useContext,
    useEffect,
    useEffectEvent,
    useRef,
    useState,
    useSyncExternalStore,
    type ReactNode,
    type RefObject,
} from 'react';

// The route group of the screens that sit over a main one and show a back arrow.
const secondScreenSegment = '(second-screen)';
// The route group of the screens about one thing, such as a track, which open
// over any screen, the player included, and go back to it.
export const detailScreenSegment = '(detail-screen)';

// A screen with a back arrow rather than the drawer's menu button.
export function isSecondarySegment(segment: string | null): boolean {
    return segment === secondScreenSegment || segment === detailScreenSegment;
}

const depthKey = 'screenDepth';
const playerDepth = 0;
const mainDepth = 1;
const secondDepth = 2;
const detailDepth = 3;

// Hrefs carry the trailing slash the export wants; a pathname may not.
function trimSlashes(path: string): string {
    return path.replace(/\/+$/, '');
}

// For a second screen that keeps entries of its own in the history, to tell
// an entry of its own from the screen it is left for.
export const secondScreenDepth = secondDepth;

type Router = ReturnType<typeof useRouter>;

function storedDepth(): number | undefined {
    const depth = window.history.state?.[depthKey];
    return typeof depth === 'number' ? depth : undefined;
}

function entryDepth(): number {
    return storedDepth() ?? playerDepth;
}

function isCurrentPath(href: string): boolean {
    return new URL(href, window.location.href).pathname === window.location.pathname;
}

// An entry's state without the marks of the layers open on it.
function withoutMarks(state: unknown): Record<string, unknown> {
    return Object.fromEntries(Object.entries(state ?? {}).filter(([key]) => !key.startsWith('back-')));
}

// The entry on screen, which the player's entry takes over when back reaches it.
let shown: { url: string; state: Record<string, unknown> } | null = null;
function remember() {
    shown = { url: window.location.href, state: withoutMarks(window.history.state) };
}

const depthListeners = new Set<() => void>();
function notifyDepth() {
    depthListeners.forEach(listener => listener());
}
function writeDepth(depth: number) {
    window.history.replaceState({ ...window.history.state, [depthKey]: depth }, '');
    notifyDepth();
}
// The main screen under the player, as an entry of its own.
function pushMain() {
    window.history.pushState(
        { ...withoutMarks(window.history.state), [depthKey]: mainDepth },
        '',
        window.location.href,
    );
    notifyDepth();
    remember();
}
function subscribeDepth(onChange: () => void) {
    depthListeners.add(onChange);
    window.addEventListener('popstate', onChange);
    return () => {
        depthListeners.delete(onChange);
        window.removeEventListener('popstate', onChange);
    };
}

// Only to another route: one that changes the query alone would not show in
// `pathname`, and the pending depth would land on a later entry.
function navigateTo(
    router: Router,
    pending: RefObject<number | null>,
    href: string,
    depth: number,
    replace: boolean,
): boolean {
    if (isCurrentPath(href)) return false;
    // A screen not loaded before comes from the player, and when that fails Next
    // loads the whole page instead, which leaves the browser's error page.
    if (!connectionState().online) {
        flashConnectionBanner();
        return false;
    }
    pending.current = depth;
    if (replace) router.replace(href);
    else router.push(href);
    return true;
}

export type NavigationContextValue = {
    // The depth of the current entry: the player, a main, a second or a detail screen.
    depth: number;
    // The player covers the screens passed on the way back to it, and the main
    // screen put under a second one opened from it, until that one shows.
    covering: boolean;
    // The player's sheet is up, over the screen under it.
    playerUp: boolean;
    // Inside a popstate: whether it is a step of a navigation unwinding the
    // history entry by entry, which a screen's own history must leave alone.
    walking(): boolean;
    // The depth of the entry just shown, as `depth` will be after the render.
    entryDepth(): number;
    goToPlayer(): void;
    // Shows the main screen under the player, which back returns from.
    leavePlayer(): void;
    // A main screen, such as a playlist or the favorites, in place of the current one.
    openScreen(href: string): void;
    // A screen with a back arrow, over the main one, which back returns to.
    openSecondScreen(href: string): void;
    // A screen over whatever is on screen, the player included, which back returns to.
    openDetailScreen(href: string): void;
    goBack(): void;
    // Asks the screen at `href`, once it shows, to take the keyboard focus: its
    // list, else the screen itself. For the keys of the drawer, so that they go on
    // in the screen they opened.
    focusScreen(href: string): void;
    // Whether the screen shown was asked to take the focus; asked once.
    takeScreenFocus(): boolean;
};

const NavigationContext = createContext<NavigationContextValue | null>(null);

export function useNavigation(): NavigationContextValue {
    const value = useContext(NavigationContext);
    if (!value) throw new Error('useNavigation must be used inside <NavigationProvider>');
    return value;
}

// As in the native player for Android: the app opens on the player, back goes down
// a second screen to its main one, from a main screen to the player, and from the
// player out of the app. The history holds no more than those three entries, a
// detail screen over any of them, and the marks the layers such as a search or the
// drawer add on top. The player's entry shows the main screen last left, under the
// sheet or beside a docked player.
export function NavigationProvider({ children }: { children: ReactNode }) {
    const router = useRouter();
    const pathname = usePathname();
    const focusAsked = useRef<string | null>(null);
    const docked = useMediaQuery(media.playerDocked);
    const segment = useSelectedLayoutSegment();
    const secondScreen = segment === secondScreenSegment;
    const detailScreen = segment === detailScreenSegment;
    // The depth of the entry a navigation of the app is about to make: the router
    // writes the entry with a state of its own, which gets the depth only after the
    // render that shows it.
    const pending = useRef<number | null>(null);
    const depth = useSyncExternalStore(
        subscribeDepth,
        () => storedDepth() ?? pending.current ?? playerDepth,
        () => playerDepth,
    );
    const [covering, setCovering] = useState(false);
    // Going back entry by entry, layer marks included, down to `depth`. `then`
    // tells whether it goes on to another screen from there.
    const walk = useRef<{ depth: number; then(): boolean } | null>(null);
    // Whether the detail screen was opened over a second one.
    const overSecond = useRef(false);
    // A page opened on a second or a detail screen gets the player and a main
    // screen put under it.
    const reopen = useRef<{ href: string; depth: number } | null>(null);
    const started = useRef(false);

    const navigate = (href: string, depth: number, replace: boolean) =>
        navigateTo(router, pending, href, depth, replace);
    const walkTo = (depth: number, then: () => boolean = () => false) => {
        walk.current = { depth, then };
        // The second screen's entry is not stepped on when the way goes on: the
        // browser would show its address.
        const skips = overSecond.current && entryDepth() === detailDepth && depth < secondDepth;
        window.history.go(skips ? -2 : -1);
    };

    useEffect(() => {
        if (!started.current) {
            started.current = true;
            if (storedDepth() === undefined && (secondScreen || detailScreen)) {
                reopen.current = {
                    href: window.location.pathname + window.location.search,
                    depth: detailScreen ? detailDepth : secondDepth,
                };
                navigateTo(router, pending, '/', playerDepth, true);
                return;
            }
        }
        if (pending.current !== null) {
            writeDepth(pending.current);
            pending.current = null;
            setCovering(false);
        } else if (storedDepth() === undefined) writeDepth(playerDepth);
        remember();
        const target = reopen.current;
        if (target && !secondScreen && !detailScreen) {
            reopen.current = null;
            if (!docked) pushMain();
            navigateTo(router, pending, target.href, target.depth, false);
        }
    }, [pathname, router, secondScreen, detailScreen, docked]);

    const onPopState = useEffectEvent((event: PopStateEvent) => {
        const depth = entryDepth();
        const step = walk.current;
        if (step && depth > step.depth) {
            remember();
            window.history.back();
            return;
        }
        walk.current = null;
        if (!step) setCovering(false);
        const left = shown;
        // Under the sheet the player's entry becomes the main screen just left,
        // so the router has nothing to change while the sheet comes up.
        if (depth === playerDepth && !docked && left?.state[depthKey] === mainDepth) {
            event.stopImmediatePropagation();
            window.history.replaceState({ ...left.state, [depthKey]: playerDepth }, '', left.url);
            notifyDepth();
        }
        remember();
        // The entry gone back to is only passed: the router, which would show its
        // screen for a moment, does not hear of it.
        if (step?.then()) {
            event.stopImmediatePropagation();
            notifyDepth();
        }
    });
    useEffect(() => {
        // Before the router's own listener, which would show the entry's screen.
        const listener = (event: PopStateEvent) => onPopState(event);
        window.addEventListener('popstate', listener, { capture: true });
        return () => window.removeEventListener('popstate', listener, { capture: true });
    }, []);

    const leavePlayer = () => {
        if (depth === playerDepth && !docked) pushMain();
    };
    const goToPlayer = () => {
        if (depth === playerDepth) return;
        setCovering(true);
        walkTo(playerDepth, () => {
            setCovering(false);
            return false;
        });
    };

    // From the player's entry: the main screen is shown under the sheet, or
    // pushed in place of it when it is another.
    const openMainFromPlayer = (href: string) => {
        if (!isCurrentPath(href)) navigate(href, mainDepth, false);
        else if (!docked) pushMain();
    };
    // The main screen comes under the second one in the history alone: a sheet
    // going down to it would show it for a moment.
    const openSecondFromPlayer = (href: string) => {
        if (!navigate(href, secondDepth, false) || docked) return;
        setCovering(true);
        pushMain();
    };
    // A walk back from a detail screen lands wherever it was opened from. On the
    // player's entry the sheet would come up, had it no main screen over it.
    const openAfterWalk = (href: string, depth: number) => {
        if (entryDepth() === playerDepth && !docked) pushMain();
        return navigate(href, depth, entryDepth() === depth);
    };

    const value: NavigationContextValue = {
        depth,
        covering,
        playerUp: !docked && (depth === playerDepth || covering),
        walking: () => walk.current !== null,
        entryDepth,
        goToPlayer,
        leavePlayer,
        openScreen: href => {
            if (depth === playerDepth) openMainFromPlayer(href);
            else if (depth === mainDepth) navigate(href, mainDepth, true);
            else walkTo(mainDepth, () => openAfterWalk(href, mainDepth));
        },
        openSecondScreen: href => {
            if (depth === playerDepth) openSecondFromPlayer(href);
            else if (depth <= secondDepth) navigate(href, secondDepth, depth === secondDepth);
            else walkTo(secondDepth, () => openAfterWalk(href, secondDepth));
        },
        openDetailScreen: href => {
            if (navigate(href, detailDepth, depth === detailDepth) && depth !== detailDepth)
                overSecond.current = depth === secondDepth;
        },
        // A screen down, past the marks of any layers open on this one.
        goBack: () => {
            if (depth === mainDepth) goToPlayer();
            else if (depth > mainDepth) walkTo(depth - 1);
            else navigate('/', playerDepth, true);
        },
        focusScreen: href => {
            focusAsked.current = trimSlashes(href);
        },
        takeScreenFocus: () => {
            if (focusAsked.current !== trimSlashes(pathname)) return false;
            focusAsked.current = null;
            return true;
        },
    };

    return <NavigationContext value={value}>{children}</NavigationContext>;
}
