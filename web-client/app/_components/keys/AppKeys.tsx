'use client';

import { useGlobalKey } from '@/app/_hooks/useGlobalKey';
import { useEffect } from 'react';
import { trackKeyboardFocus } from './keyboardFocus';
import { matchesShortcut, shortcuts } from './shortcuts';

// The keys the application takes from the browser wherever they are pressed;
// the lists take Ctrl+A for themselves when they are on screen.
export function AppKeys() {
    useGlobalKey(event => matchesShortcut(event, shortcuts.selectAll));
    useEffect(trackKeyboardFocus, []);
    return null;
}
