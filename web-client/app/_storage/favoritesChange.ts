// A favorite as the storage keeps it: whatever fields it was given, named by its
// file. No two have the same `fileUri`, compared byte for byte.
export type StoredRecord = { fileUri: string; [field: string]: unknown };

export type StoredFavorites = { records: readonly StoredRecord[]; revision: number };

// A change of the favorites, as the bridge sends it (docs/android-bridge.md); the
// app makes the same of it in playerdata/Favorites.kt.
export type FavoritesChange =
    | { change: 'add'; records: StoredRecord[] }
    | { change: 'remove'; fileUris: string[] }
    | { change: 'replace'; fileUri: string; record: StoredRecord }
    // `from[i]` is the place, in the list before, of the record that comes to `i`.
    | { change: 'order'; from: number[] }
    | { change: 'clear' };

export const isStoredRecord = (value: unknown): value is StoredRecord =>
    typeof value === 'object' && value !== null && typeof (value as StoredRecord).fileUri === 'string';

// The records after the change; the same array where it changes nothing, which
// then needs no writing. An order changes them even when it leaves each in its
// place: a drag waits for the change to settle.
export function applyFavoritesChange(
    records: readonly StoredRecord[],
    change: FavoritesChange,
): readonly StoredRecord[] {
    switch (change.change) {
        case 'add': {
            const known = new Set(records.map(record => record.fileUri));
            const fresh = change.records.filter(record => {
                if (known.has(record.fileUri)) return false;
                known.add(record.fileUri);
                return true;
            });
            return fresh.length ? [...records, ...fresh] : records;
        }
        case 'remove': {
            const gone = new Set(change.fileUris);
            const kept = records.filter(record => !gone.has(record.fileUri));
            return kept.length === records.length ? records : kept;
        }
        case 'replace': {
            const { fileUri, record } = change;
            if (!records.some(known => known.fileUri === fileUri)) return records;
            const duplicate = record.fileUri !== fileUri && records.some(known => known.fileUri === record.fileUri);
            return records.flatMap(known => (known.fileUri === fileUri ? (duplicate ? [] : [record]) : [known]));
        }
        case 'order': {
            const { from } = change;
            if (!isPermutation(from, records.length)) return records;
            return from.map(place => records[place]);
        }
        case 'clear':
            return records.length ? [] : records;
    }
}

// Whether `from` names every place of a list of `size` once.
function isPermutation(from: number[], size: number): boolean {
    if (from.length !== size) return false;
    const seen = new Set<number>();
    for (const place of from) {
        if (!Number.isInteger(place) || place < 0 || place >= size || seen.has(place)) return false;
        seen.add(place);
    }
    return true;
}
