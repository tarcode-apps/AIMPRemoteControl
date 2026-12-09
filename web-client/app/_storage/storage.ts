import { appFeatures, inApp } from '@/app/_utils/androidApp';
import { appStorage } from './appStorage';
import { browserStorage } from './browserStorage';
import type { FavoritesChange, StoredFavorites } from './favoritesChange';

export type { FavoritesChange, StoredFavorites, StoredRecord } from './favoritesChange';

// Why a change of the favorites was not made: the app had changed them meanwhile
// or refused one before, it refused this one, they would be more than it keeps, or
// the change is longer than a message of the bridge and cannot be cut in parts.
export type FavoritesRefusal = 'changed' | 'refused' | 'too many' | 'too long';

// What is kept for a player outside it: the settings of the client's screens and
// the favorites. A browser keeps them for the address the page is loaded from; in
// the Android app the app keeps them with the player (docs/android-bridge.md, its
// PlayerData), and the page none of its own. Whichever it is, the rest of the
// client reads and changes them here and does not know where they are.
export type PlayerData = {
    // The setting of `key` as it was written; null where there is none.
    setting(key: string): string | null;
    setSetting(key: string, value: string): void;
    // The favorites; null until they are known.
    favorites(): StoredFavorites | null;
    // Makes the change at once, here as where they are kept.
    changeFavorites(change: FavoritesChange): void;
    // Tells of every change of either, whoever made it; returns what ends it.
    subscribe(listener: () => void): () => void;
    // Hears that a change of the favorites was not made after all, and they are as
    // where they are kept has them: of a change of many records a part may have
    // been made. Returns what ends it.
    onFavoritesRefused(listener: (refusal: FavoritesRefusal) => void): () => void;
};

const listeners = new Set<() => void>();
const refusalListeners = new Set<(refusal: FavoritesRefusal) => void>();

function notify() {
    for (const listener of listeners) listener();
}

function notifyRefused(refusal: FavoritesRefusal) {
    for (const listener of refusalListeners) listener(refusal);
}

// In the app, until it has said what it keeps: no setting and no favorites yet.
// The settings written meanwhile go where they are kept once that is known.
const early = new Map<string, string>();
const waiting: PlayerData = {
    setting: key => early.get(key) ?? null,
    setSetting(key, value) {
        early.set(key, value);
        notify();
    },
    favorites: () => null,
    changeFavorites() {},
    subscribe: () => () => {},
    onFavoritesRefused: () => () => {},
};

// The settings of one, the favorites of the other: an app keeps either or both.
function joined(settings: PlayerData, favorites: PlayerData): PlayerData {
    if (settings === favorites) return settings;
    return {
        setting: key => settings.setting(key),
        setSetting: (key, value) => settings.setSetting(key, value),
        favorites: () => favorites.favorites(),
        changeFavorites: change => favorites.changeFavorites(change),
        subscribe(listener) {
            const ends = [settings.subscribe(listener), favorites.subscribe(listener)];
            return () => ends.forEach(end => end());
        },
        onFavoritesRefused: listener => favorites.onFavoritesRefused(listener),
    };
}

let current: PlayerData = waiting;

function choose(storage: PlayerData) {
    current = storage;
    storage.subscribe(notify);
    storage.onFavoritesRefused(notifyRefused);
    for (const [key, value] of early) storage.setSetting(key, value);
    early.clear();
    notify();
}

// A browser's at once, so that the first render after the page loads has them; an
// app's once it has answered the greeting. An app older than these features keeps
// nothing, and the page keeps what it keeps in the web view, as in a browser.
if (!inApp) choose(browserStorage);
else
    void appFeatures.then(features =>
        choose(
            joined(
                features.includes('settings') ? appStorage : browserStorage,
                features.includes('favorites') ? appStorage : browserStorage,
            ),
        ),
    );

export const readSetting = (key: string) => current.setting(key);
export const writeSetting = (key: string, value: string) => current.setSetting(key, value);
export const readFavorites = () => current.favorites();
export const changeFavorites = (change: FavoritesChange) => current.changeFavorites(change);

export function subscribeStorage(listener: () => void) {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}

export function onFavoritesRefused(listener: (refusal: FavoritesRefusal) => void) {
    refusalListeners.add(listener);
    return () => {
        refusalListeners.delete(listener);
    };
}
