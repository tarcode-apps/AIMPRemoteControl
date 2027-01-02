'use client';

import type { HoldAction } from '@/app/_hooks/useHold';
import type { ButtonHTMLAttributes, Ref } from 'react';
import { ariaKeyShortcuts, useHasKeyboard, type Shortcut } from '../keys';
import { useHoldGesture } from './useHoldGesture';

export type HoldButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
    ref?: Ref<HTMLButtonElement>;
    title: string;
    // The key that does the same: the title tells it where there is a keyboard.
    shortcut?: Shortcut;
    // Without it holding shows the title as a tooltip, as native Android does.
    hold?: HoldAction;
};

// Holding the button acts instead of clicking: the click that ends the hold is
// dropped. Gives the button its props and the tooltip to render inside it.
export function useHoldButton({
    hold,
    shortcut,
    style,
    onPointerDown,
    onPointerUp,
    onPointerCancel,
    onPointerLeave,
    onClick,
    ...rest
}: HoldButtonProps) {
    const held = useHoldGesture<HTMLButtonElement>(rest.title, hold);
    const keyboard = useHasKeyboard();
    return {
        pressed: held.pressed,
        props: {
            ...rest,
            title: shortcut && keyboard ? `${rest.title} (${shortcut.label})` : rest.title,
            'aria-label': rest.title,
            'aria-keyshortcuts': shortcut && ariaKeyShortcuts(shortcut),
            style: held.style(style),
            ...held.handlers({ onPointerDown, onPointerUp, onPointerCancel, onPointerLeave, onClick }),
        },
        tooltip: held.tooltip,
    };
}
