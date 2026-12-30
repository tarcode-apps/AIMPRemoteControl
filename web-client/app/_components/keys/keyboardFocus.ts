// The element the keyboard brought the focus to, as the browser told when the
// focus came. Asked later, `:focus-visible` tells nothing: any key, the one
// being handled included, turns it on for an element a click focused.
let reached: Element | null = null;

function onFocusIn(event: FocusEvent) {
    const target = event.target;
    reached = target instanceof Element && target.matches(':focus-visible') ? target : null;
}

export function trackKeyboardFocus() {
    document.addEventListener('focusin', onFocusIn, true);
    return () => document.removeEventListener('focusin', onFocusIn, true);
}

const pressable = new Set(['checkbox', 'radio']);

// Space presses a button or a checkbox the keyboard brought the focus to, as
// everywhere. On one a click left the focus on it would repeat the click, so
// there the key is the application's.
export function pressedBySpace(target: EventTarget | null): boolean {
    return (
        target === reached &&
        (target instanceof HTMLButtonElement || (target instanceof HTMLInputElement && pressable.has(target.type)))
    );
}
