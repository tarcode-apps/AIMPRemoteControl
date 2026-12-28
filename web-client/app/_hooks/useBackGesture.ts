import { useEffect, useId, useRef } from 'react';

// The entries the layers take back, one at a time: a back asked for before the
// last one has landed is not to be lost, as when a dialog and the drawer under
// it close together. What comes after a dismissal waits until all have landed,
// and until the layers have heard the last one and closed: their listeners come
// after this one.
let pendingBacks = 0;
const whenLanded: (() => void)[] = [];

// The layers closed under another one, as a menu that a dialog opened by itself
// closes: their entries lie under its own, and go as they come to the top.
const closedBelow = new Set<string>();

// Names the layer whose entry it is, beside the marks of the layers under it, which
// the entry holds too; one of the marks itself, for whoever leaves them out.
const topKey = 'back-top';

if (typeof window !== 'undefined')
    window.addEventListener('popstate', () => {
        const asked = pendingBacks > 0;
        if (asked) pendingBacks--;
        if (closedBelow.delete(window.history.state?.[topKey])) pendingBacks++;
        if (pendingBacks > 0) window.history.back();
        else if (asked) {
            const runs = whenLanded.splice(0);
            setTimeout(() => runs.forEach(run => run()));
        }
    });

function takeBack(key: string) {
    if (window.history.state?.[topKey] !== key) {
        closedBelow.add(key);
        return;
    }
    pendingBacks++;
    if (pendingBacks === 1) window.history.back();
}

// For a layer that opens in place of others: their entries going would take its own.
export function afterBacks(run: () => void) {
    if (pendingBacks === 0) run();
    else whenLanded.push(run);
}

// A layer that the back gesture should close before it leaves the page: a search,
// a selection, the drawer, the player sheet. While `active`, a history entry with
// the layer's mark sits on top, so that going back pops it and calls `onBack`
// instead of leaving the page. A layer closed in any other way pops its own entry,
// and so does one that goes from the page while its entry is on top, such as a
// dialog that is rendered only while open. Layers stack, each mark being its own
// key in the history state.
//
// `dismiss` closes the layer and runs `after` once the entry is gone: what comes
// next, such as a navigation, must not land on top of the layer's entry.
export function useBackGesture(active: boolean, onBack: () => void) {
    const key = `back-${useId()}`;
    const callback = useRef(onBack);
    // Only an entry this page pushed is taken back; a mark left by an earlier page
    // load is cleared instead.
    const pushed = useRef(false);
    const mounted = useRef(false);

    useEffect(() => {
        callback.current = onBack;
    });

    // A layer unmounted while its entry is on top takes the entry with it. Not
    // one that is mounted again at once, as development mode does with every
    // component.
    useEffect(() => {
        mounted.current = true;
        return () => {
            mounted.current = false;
            queueMicrotask(() => {
                if (mounted.current || !pushed.current || !window.history.state?.[key]) return;
                pushed.current = false;
                takeBack(key);
            });
        };
    }, [key]);

    useEffect(() => {
        const marked = Boolean(window.history.state?.[key]);
        if (!active) {
            if (marked && pushed.current) {
                pushed.current = false;
                takeBack(key);
            } else if (marked) window.history.replaceState({ ...window.history.state, [key]: undefined }, '');
            return;
        }
        if (!marked) {
            window.history.pushState({ ...window.history.state, [key]: true, [topKey]: key }, '');
            pushed.current = true;
        }
        const onPopState = (event: PopStateEvent) => {
            if (!event.state?.[key]) callback.current();
        };
        window.addEventListener('popstate', onPopState);
        return () => window.removeEventListener('popstate', onPopState);
    }, [active, key]);

    return {
        dismiss(after?: () => void) {
            if (window.history.state?.[topKey] === key && pushed.current) {
                pushed.current = false;
                takeBack(key);
            } else {
                callback.current();
            }
            if (after) afterBacks(after);
        },
    };
}
