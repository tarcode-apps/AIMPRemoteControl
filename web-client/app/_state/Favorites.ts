'use client';

import type { ItemDetails, SortBy } from '@/app/_api/types';
import { usePersistedState } from '@/app/_hooks/usePersistedState';
import {
    changeFavorites,
    readFavorites,
    subscribeStorage,
    type StoredFavorites,
    type StoredRecord,
} from '@/app/_storage/storage';
import { useSyncExternalStore } from 'react';

// A favorite is a snapshot of a track bound to the playlist it was taken from: it
// plays from that playlist only, and shows the snapshot while it is not there.
export type FavoriteRecord = {
    fileUri: string;
    playlistId: string;
    playlistName: string;
    displayText: string;
    secondLine: string;
    duration: number;
    size: number;
    isUrl: boolean;
    artist: string;
    album: string;
    genre: string;
    year: string;
    folder: string;
};

export type FavoritesGrouping = 'playlist' | 'artist' | 'album' | 'genre' | 'year' | 'folder';

export const favoritesGroupings: readonly FavoritesGrouping[] = [
    'playlist',
    'artist',
    'album',
    'genre',
    'year',
    'folder',
];

const parseGrouping = (stored: unknown) =>
    favoritesGroupings.includes(stored as FavoritesGrouping) ? (stored as FavoritesGrouping) : undefined;

const text = (value: unknown) => (typeof value === 'string' ? value : '');
const number = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : 0);

// Every stored record makes one, a field it lacks an empty one: the places of the
// records are those of the storage, which changes take them by.
function toFavorite(record: StoredRecord): FavoriteRecord {
    return {
        fileUri: record.fileUri,
        playlistId: text(record.playlistId),
        playlistName: text(record.playlistName),
        displayText: text(record.displayText),
        secondLine: text(record.secondLine),
        duration: number(record.duration),
        size: number(record.size),
        isUrl: record.isUrl === true,
        artist: text(record.artist),
        album: text(record.album),
        genre: text(record.genre),
        year: text(record.year),
        folder: text(record.folder),
    };
}

export function toRecord(details: ItemDetails, playlistId: string, playlistName: string): FavoriteRecord {
    return {
        fileUri: details.fileUri,
        playlistId,
        playlistName,
        displayText: details.displayText,
        secondLine: details.secondLine,
        duration: details.duration,
        size: details.size,
        isUrl: details.isUrl,
        artist: details.artist,
        album: details.album,
        genre: details.genre,
        year: details.year,
        folder: details.folder,
    };
}

const noRecords: FavoriteRecord[] = [];
// The records of each stored list, made once for every reader of it.
const recordLists = new WeakMap<readonly StoredRecord[], FavoriteRecord[]>();

function recordsOf(stored: StoredFavorites | null): FavoriteRecord[] {
    if (!stored) return noRecords;
    let records = recordLists.get(stored.records);
    if (!records) {
        records = stored.records.map(toFavorite);
        recordLists.set(stored.records, records);
    }
    return records;
}

// The records as they are now, for code outside React.
export function favoriteRecords(): FavoriteRecord[] {
    return recordsOf(readFavorites());
}

export type FavoritesSortBy = Extract<SortBy, 'title' | 'fileName' | 'duration' | 'artist' | 'inverse' | 'random'>;

export const favoritesSortModes: readonly FavoritesSortBy[] = [
    'title',
    'fileName',
    'duration',
    'artist',
    'inverse',
    'random',
];

const fileName = (fileUri: string) => fileUri.slice(Math.max(fileUri.lastIndexOf('/'), fileUri.lastIndexOf('\\')) + 1);

const compareText = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true });

// The places of the records in the sorted order.
function sortedOrder(records: FavoriteRecord[], by: FavoritesSortBy, descending: boolean): number[] {
    const places = records.map((_, place) => place);
    let compare: (a: FavoriteRecord, b: FavoriteRecord) => number;
    switch (by) {
        case 'inverse':
            return places.reverse();
        case 'random': {
            for (let i = places.length - 1; i > 0; i--) {
                const j = Math.floor(Math.random() * (i + 1));
                [places[i], places[j]] = [places[j], places[i]];
            }
            return places;
        }
        case 'title':
            compare = (a, b) => compareText(a.displayText, b.displayText);
            break;
        case 'fileName':
            compare = (a, b) => compareText(fileName(a.fileUri), fileName(b.fileUri));
            break;
        case 'artist':
            compare = (a, b) => compareText(a.artist, b.artist);
            break;
        case 'duration':
            compare = (a, b) => a.duration - b.duration;
            break;
    }
    places.sort((a, b) => compare(records[a], records[b]));
    return descending ? places.reverse() : places;
}

// The records' files as a set, built once for every reader of the same records.
const fileSets = new WeakMap<FavoriteRecord[], ReadonlySet<string>>();

function filesOf(records: FavoriteRecord[]) {
    let files = fileSets.get(records);
    if (!files) {
        files = new Set(records.map(record => record.fileUri));
        fileSets.set(records, files);
    }
    return files;
}

export function useFavorites() {
    const stored = useSyncExternalStore(subscribeStorage, readFavorites, () => null);
    const records = recordsOf(stored);
    const [grouping, setGrouping] = usePersistedState<FavoritesGrouping>(
        'favorites.grouping',
        'playlist',
        parseGrouping,
    );

    return {
        records,
        grouping,
        // Counts the changes; a drag settles once it moves on.
        revision: stored?.revision ?? 0,
        has: (fileUri: string) => filesOf(records).has(fileUri),
        // Files already there are left as they are.
        add(added: FavoriteRecord[]) {
            changeFavorites({ change: 'add', records: added });
        },
        remove(removed: Iterable<string>) {
            changeFavorites({ change: 'remove', fileUris: [...removed] });
        },
        // The new record takes the old one's place, unless its file is already
        // there, in which case the old one just goes.
        replace(fileUri: string, record: FavoriteRecord) {
            changeFavorites({ change: 'replace', fileUri, record });
        },
        // Moves the records with these files so that the first of them ends up at
        // `target`, keeping their relative order, as the playlist move does. Like
        // the sort, on the list as it is now: it may have changed since the screen
        // showed it.
        move(fileUris: string[], target: number) {
            const moved = new Set(fileUris);
            const places = favoriteRecords().map((record, place) => ({ moved: moved.has(record.fileUri), place }));
            const taken = places.filter(entry => entry.moved).map(entry => entry.place);
            const rest = places.filter(entry => !entry.moved).map(entry => entry.place);
            const at = Math.min(Math.max(target, 0), rest.length);
            changeFavorites({ change: 'order', from: [...rest.slice(0, at), ...taken, ...rest.slice(at)] });
        },
        sort(by: FavoritesSortBy, descending: boolean) {
            changeFavorites({ change: 'order', from: sortedOrder(favoriteRecords(), by, descending) });
        },
        clear() {
            changeFavorites({ change: 'clear' });
        },
        setGrouping,
    };
}

// The favorite being re-linked, by its file: the extended search runs as a picker
// for it, and the chosen track replaces the record.
let relinking: string | null = null;
const relinkListeners = new Set<() => void>();

function setRelinking(fileUri: string | null) {
    relinking = fileUri;
    for (const listener of relinkListeners) listener();
}

function subscribeRelinking(listener: () => void) {
    relinkListeners.add(listener);
    return () => {
        relinkListeners.delete(listener);
    };
}

const startRelink = (fileUri: string) => setRelinking(fileUri);
const finishRelink = () => setRelinking(null);

export function useFavoriteRelink() {
    const current = useSyncExternalStore(
        subscribeRelinking,
        () => relinking,
        () => null,
    );
    return { relinking: current, startRelink, finishRelink };
}
