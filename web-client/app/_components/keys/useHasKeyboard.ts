'use client';

import { useMediaQuery } from '@/app/_hooks/useMediaQuery';
import { useSyncExternalStore } from 'react';

// The keys no on-screen keyboard sends.
const hardwareKey = /^(Tab|Escape|Insert|Delete|Home|End|PageUp|PageDown|Arrow\w+|F\d+)$/;

let pressed = false;
const listeners = new Set<() => void>();

function onKeyDown(event: KeyboardEvent) {
    if (!event.ctrlKey && !event.altKey && !event.metaKey && !hardwareKey.test(event.key)) return;
    pressed = true;
    window.removeEventListener('keydown', onKeyDown, true);
    for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
    if (!pressed && listeners.size === 0) window.addEventListener('keydown', onKeyDown, true);
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
        if (listeners.size === 0) window.removeEventListener('keydown', onKeyDown, true);
    };
}

// Whether there is a keyboard to show the keys for. No browser tells: a mouse
// or a touchpad for the main pointer means a computer, which has one, and
// anywhere else the first key that only a real keyboard has gives one away.
export function useHasKeyboard(): boolean {
    const computer = useMediaQuery('(hover: hover) and (pointer: fine)');
    const seen = useSyncExternalStore(
        subscribe,
        () => pressed,
        () => false,
    );
    return computer || seen;
}
