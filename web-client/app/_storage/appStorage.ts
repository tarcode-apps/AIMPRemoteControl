import { onAppMessage, sendToApp } from '@/app/_utils/androidApp';
import { applyFavoritesChange, isStoredRecord, type FavoritesChange, type StoredFavorites } from './favoritesChange';
import type { FavoritesRefusal, PlayerData } from './storage';

const listeners = new Set<() => void>();
const refusalListeners = new Set<(refusal: FavoritesRefusal) => void>();

function notify() {
    for (const listener of listeners) listener();
}

function refuse(refusal: FavoritesRefusal) {
    for (const listener of refusalListeners) listener(refusal);
}

// The settings as the app told them, with what the page has changed since; null
// until they are told. What is changed before that waits for them.
let settings: Map<string, string> | null = null;
const early = new Map<string, string>();

onAppMessage('settings', message => {
    const values = message.values;
    if (typeof values !== 'object' || values === null) throw new Error('The app told no settings the contract has');
    settings = new Map(
        Object.entries(values).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
    );
    for (const [key, value] of early) setSetting(key, value);
    early.clear();
    notify();
});

function setSetting(key: string, value: string) {
    if (!settings) early.set(key, value);
    else {
        settings.set(key, value);
        // Longer than the app keeps, it is this page's alone.
        sendToApp({ type: 'setting', key, value });
    }
    notify();
}

// The favorites as the app told them, with the changes made since, which the app
// has been sent and makes in the same order; null until they are told.
let favorites: StoredFavorites | null = null;

// The app keeps no more of them than this, in characters as text.
const maxFavoritesLength = 4 * 1024 * 1024;

onAppMessage('favorites', message => {
    const { records, revision, error } = message;
    if (!Array.isArray(records) || !records.every(isStoredRecord) || typeof revision !== 'number')
        throw new Error('The app told no favorites the contract has');
    favorites = { records, revision };
    notify();
    switch (error) {
        case undefined:
            break;
        case 'changed':
        case 'refused':
        case 'too many':
            refuse(error);
            break;
        default:
            throw new Error(
                `The app refused a change of the favorites for a reason the contract has not: ${String(error)}`,
            );
    }
});

// The change in two, made one after the other, for one too long for a message:
// what adds or removes many records. Null for one that cannot be cut.
function halves(change: FavoritesChange): FavoritesChange[] | null {
    if (change.change === 'add' && change.records.length > 1) {
        const half = change.records.length >> 1;
        return [
            { change: 'add', records: change.records.slice(0, half) },
            { change: 'add', records: change.records.slice(half) },
        ];
    }
    if (change.change === 'remove' && change.fileUris.length > 1) {
        const half = change.fileUris.length >> 1;
        return [
            { change: 'remove', fileUris: change.fileUris.slice(0, half) },
            { change: 'remove', fileUris: change.fileUris.slice(half) },
        ];
    }
    return null;
}

// False where the change, or a part of it, was not sent.
function changeFavorites(change: FavoritesChange): boolean {
    if (!favorites) return false;
    const { records, revision } = favorites;
    const changed = applyFavoritesChange(records, change);
    if (changed === records) return true;
    if (!sendToApp({ type: 'favorites', revision, ...change })) {
        // Records the app would refuse in the end are not sent in part.
        if (changed.length > records.length && JSON.stringify(changed).length > maxFavoritesLength) {
            refuse('too many');
            return false;
        }
        const parts = halves(change);
        if (!parts) {
            refuse('too long');
            return false;
        }
        return parts.every(changeFavorites);
    }
    favorites = { records: changed, revision: revision + 1 };
    notify();
    return true;
}

// What the Android app keeps for the page, with the player it is connected to.
export const appStorage: PlayerData = {
    setting: key => settings?.get(key) ?? early.get(key) ?? null,
    setSetting,
    favorites: () => favorites,
    changeFavorites(change) {
        changeFavorites(change);
    },
    subscribe(listener) {
        listeners.add(listener);
        return () => {
            listeners.delete(listener);
        };
    },
    onFavoritesRefused(listener) {
        refusalListeners.add(listener);
        return () => {
            refusalListeners.delete(listener);
        };
    },
};
