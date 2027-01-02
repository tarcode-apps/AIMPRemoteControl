'use client';

import { useEffect, useEffectEvent } from 'react';
import { matchesShortcut, shortcuts } from './shortcuts';

// False leaves the key to what was opened before.
type Close = () => unknown;

const open: Close[] = [];

function onKeyDown(event: KeyboardEvent) {
    if (event.defaultPrevented || !matchesShortcut(event, shortcuts.close)) return;
    for (let last = open.length - 1; last >= 0; last--) {
        if (open[last]() === false) continue;
        event.preventDefault();
        return;
    }
}

// Escape undoes the last thing: of all that is open, what was opened last
// closes, and nothing else by the same press. A menu and a dialog keep the key
// to themselves; a field that had a use for it prevents its default.
export function useEscapeKey(opened: boolean, close: Close) {
    const onEscape = useEffectEvent(close);
    useEffect(() => {
        if (!opened) return;
        const entry: Close = () => onEscape();
        if (open.push(entry) === 1) document.addEventListener('keydown', onKeyDown);
        return () => {
            open.splice(open.indexOf(entry), 1);
            if (open.length === 0) document.removeEventListener('keydown', onKeyDown);
        };
    }, [opened]);
}
