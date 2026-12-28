import { applyFavoritesChange, isStoredRecord, type FavoritesChange, type StoredFavorites } from './favoritesChange';
import type { PlayerData } from './storage';

// The favorites are kept under this key, the settings each under its own.
const favoritesKey = 'favorites.v1';

const listeners = new Set<() => void>();
// The values as last read or written, so that a render does not go to the
// storage, and where the storage is unavailable, the only copy for the page's
// lifetime.
const raws = new Map<string, string | null>();

function notify() {
    for (const listener of listeners) listener();
}

// What another tab of the same address writes.
if (typeof window !== 'undefined')
    window.addEventListener('storage', event => {
        if (event.key === null) raws.clear();
        else raws.delete(event.key);
        notify();
    });

function read(key: string): string | null {
    if (!raws.has(key)) {
        let raw: string | null = null;
        try {
            raw = localStorage.getItem(key);
        } catch {
            // Nothing stored yet; writes keep their copy in `raws`.
        }
        raws.set(key, raw);
    }
    return raws.get(key) ?? null;
}

// Reads the value again where the storage can be read: another tab may have
// written it, and the storage has not told of that yet.
function reread(key: string) {
    try {
        raws.set(key, localStorage.getItem(key));
    } catch {
        // The copy in `raws` is the only one.
    }
}

function write(key: string, raw: string) {
    raws.set(key, raw);
    try {
        localStorage.setItem(key, raw);
    } catch {
        // Kept for this page only.
    }
    notify();
}

const noFavorites: StoredFavorites = { records: [], revision: 0 };
let parsed: { raw: string | null; favorites: StoredFavorites } | undefined;

// A record that is no object with a file, or whose file is there already, is left
// out. The grouping that a client before 3.0 kept beside them is not read, and
// goes with the first change: it is a setting now.
function parseFavorites(raw: string | null): StoredFavorites {
    if (raw === null) return noFavorites;
    let stored: unknown;
    try {
        stored = JSON.parse(raw);
    } catch {
        return noFavorites;
    }
    const { records, revision } = (stored ?? {}) as { records?: unknown; revision?: unknown };
    if (!Array.isArray(records)) return noFavorites;
    const seen = new Set<string>();
    return {
        records: records.filter(record => {
            if (!isStoredRecord(record) || seen.has(record.fileUri)) return false;
            seen.add(record.fileUri);
            return true;
        }),
        revision: typeof revision === 'number' && Number.isInteger(revision) ? revision : 0,
    };
}

function favorites(): StoredFavorites {
    const raw = read(favoritesKey);
    if (parsed?.raw !== raw) parsed = { raw, favorites: parseFavorites(raw) };
    return parsed.favorites;
}

// Each change reads the stored list afresh, so that two in one tick, or one of
// another tab, do not lose each other.
function changeFavorites(change: FavoritesChange) {
    reread(favoritesKey);
    const { records, revision } = favorites();
    const changed = applyFavoritesChange(records, change);
    if (changed !== records) write(favoritesKey, JSON.stringify({ records: changed, revision: revision + 1 }));
}

// What the browser keeps for the address the page is loaded from, in its
// localStorage.
export const browserStorage: PlayerData = {
    setting: read,
    setSetting: write,
    favorites,
    changeFavorites,
    subscribe(listener) {
        listeners.add(listener);
        return () => {
            listeners.delete(listener);
        };
    },
    // Nobody else decides on a change here.
    onFavoritesRefused: () => () => {},
};
