import { useEffect, useEffectEvent } from 'react';

// The inputs that take no text: a click leaves the focus on them, as on a button.
const textless = new Set(['checkbox', 'radio', 'range']);

// Where a key stays with what has the focus: in an open dialog, whose text is
// the user's to select, and where the key edits text. `inFields` takes it
// from a field outside a dialog all the same.
function keepsKey(target: EventTarget | null, inFields: boolean): boolean {
    if (!(target instanceof HTMLElement)) return false;
    if (target.closest('dialog[open]')) return true;
    if (target instanceof HTMLInputElement) return !inFields && !textless.has(target.type);
    return target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement || target.isContentEditable;
}

type Matches = (event: KeyboardEvent) => boolean;
type OnKey = (event: KeyboardEvent) => void;

function useKeyDown(matches: Matches, onKey: OnKey | undefined, inFields: boolean, fallback: boolean) {
    const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
        if ((fallback && event.defaultPrevented) || !matches(event) || keepsKey(event.target, inFields)) return;
        // A menu takes the keys; a toast or a tooltip, shown by hand, takes none.
        if (document.querySelector(':popover-open:not([popover="manual"])')) return;
        event.preventDefault();
        if (!event.repeat) onKey?.(event);
    });
    useEffect(() => {
        // The window hears a key after the document, where React's handlers and the other keys are.
        const target: EventTarget = fallback ? window : document;
        const listener = (event: Event) => onKeyDown(event as KeyboardEvent);
        target.addEventListener('keydown', listener);
        return () => target.removeEventListener('keydown', listener);
    }, [fallback]);
}

export type GlobalKeyOptions = {
    // The key means nothing to a text field, as Ctrl+K: taken in fields too.
    inFields?: boolean;
};

// A key the application takes from the browser wherever it is pressed: the page
// is an interface, not a document, so Ctrl+A never selects its every text. A
// text field, an open dialog and an open menu keep the key for themselves.
// `onKey` acts on it, once however long it is held; without one it is only
// swallowed.
export function useGlobalKey(matches: Matches, onKey?: OnKey, { inFields = false }: GlobalKeyOptions = {}) {
    useKeyDown(matches, onKey, inFields, false);
}

// A key that is the application's only where nothing nearer has a use for it,
// as Space: heard after everything else, and left alone once something has
// prevented its default. Whatever takes such a key must prevent it.
export function useFallbackKey(matches: Matches, onKey: OnKey) {
    useKeyDown(matches, onKey, false, true);
}
