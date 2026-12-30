import { useLayoutEffect, type RefObject } from 'react';

// What goes out of reach (`inert`) loses the focus. It has the focus back once
// it is in reach again, unless the focus has gone elsewhere in reach meanwhile.
export function useFocusKept(element: RefObject<HTMLElement | null>, inert: boolean) {
    useLayoutEffect(() => {
        const held = document.activeElement;
        if (!inert || !(held instanceof HTMLElement) || !element.current?.contains(held)) return;
        return () => {
            const active = document.activeElement;
            if (!active || active === document.body || active.closest('[inert]')) held.focus({ preventScroll: true });
        };
    }, [element, inert]);
}
