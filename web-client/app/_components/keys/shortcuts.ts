// A key the application acts on, told once: the lists and the screens match
// their events against it, and the menus and the buttons show its label.
export type Shortcut = {
    // A letter or a sign, as `event.code` names its key; any other key by its
    // name (`event.key`).
    code?: string;
    key?: string;
    // Ctrl, or Cmd on a Mac.
    ctrl?: boolean;
    shift?: boolean;
    alt?: boolean;
    // As the player writes its own keys.
    label: string;
};

export const shortcuts = {
    selectAll: { code: 'KeyA', ctrl: true, label: 'Ctrl+A' },
    search: { code: 'Slash', label: '/' },
    extendedSearch: { code: 'KeyF', ctrl: true, label: 'Ctrl+F' },
    findPlaylist: { code: 'KeyK', ctrl: true, label: 'Ctrl+K' },
    close: { key: 'Escape', label: 'Esc' },
    remove: { key: 'Delete', label: 'Del' },
    deleteFromDisk: { key: 'Delete', shift: true, label: 'Shift+Del' },
    enqueue: { code: 'KeyQ', label: 'Q' },
    dequeue: { code: 'KeyQ', alt: true, label: 'Alt+Q' },
    removeNonExistent: { code: 'KeyE', shift: true, label: 'Shift+E' },
    // The menu of what is under the cursor: by the key a keyboard has for it, and
    // by the one every keyboard has.
    menuKey: { key: 'ContextMenu', label: 'Menu' },
    menu: { key: 'F10', shift: true, label: 'Shift+F10' },
    uploadFiles: { key: 'Insert', label: 'Ins' },
    uploadFolder: { key: 'Insert', ctrl: true, label: 'Ctrl+Ins' },
    playPause: { key: ' ', label: 'Space' },
    shuffle: { code: 'KeyS', label: 'S' },
    repeat: { code: 'KeyR', label: 'R' },
} satisfies Record<string, Shortcut>;

type KeyEvent = Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey' | 'repeat'>;

const signCodes = new Map([['/', 'Slash']]);

// A letter or a sign is the one the layout types, wherever its key is, and in a
// layout that types another there the one of the key's place.
function codeOf(event: KeyEvent): string {
    if (/^[a-z]$/i.test(event.key)) return `Key${event.key.toUpperCase()}`;
    return signCodes.get(event.key) ?? event.code;
}

// The key with exactly its modifiers: Shift+Del is not Del. The Shift a layout
// types a sign with is part of the sign.
export function matchesShortcut(event: KeyEvent, shortcut: Shortcut): boolean {
    return (
        (shortcut.code ? codeOf(event) === shortcut.code : event.key === shortcut.key) &&
        (event.ctrlKey || event.metaKey) === (shortcut.ctrl ?? false) &&
        (event.shiftKey && !signCodes.has(event.key)) === (shortcut.shift ?? false) &&
        event.altKey === (shortcut.alt ?? false)
    );
}

export function isMenuKey(event: KeyEvent): boolean {
    return matchesShortcut(event, shortcuts.menuKey) || matchesShortcut(event, shortcuts.menu);
}

// The keys of a list that act on its selection, or without one on the row
// under the cursor.
const rowKeys = ['enqueue', 'dequeue', 'remove', 'deleteFromDisk'] as const;
export type RowKey = (typeof rowKeys)[number];

export function rowKeyOf(event: KeyEvent): RowKey | undefined {
    const key = rowKeys.find(name => matchesShortcut(event, shortcuts[name]));
    // A held key acts once, but for Del, which goes on down the list.
    return event.repeat && key !== 'remove' ? undefined : key;
}

const ariaNames: Record<string, string> = { Ctrl: 'Control', Del: 'Delete', Ins: 'Insert', Esc: 'Escape' };

// For `aria-keyshortcuts`, which takes the names the events give the keys.
export function ariaKeyShortcuts(shortcut: Shortcut): string {
    return shortcut.label
        .split('+')
        .map(part => ariaNames[part] ?? part)
        .join('+');
}
