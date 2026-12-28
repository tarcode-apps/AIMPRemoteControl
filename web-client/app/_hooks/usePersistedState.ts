import { readSetting, subscribeStorage, writeSetting } from '@/app/_storage/storage';
import { useSyncExternalStore } from 'react';

// The value parsed from each raw one: every subscriber of a key shares it.
const parsed = new Map<string, { raw: string | null; value: unknown }>();

export type Parse<T> = (stored: unknown) => T | undefined;

function parseRaw<T>(key: string, raw: string | null, fallback: T, parse: Parse<T>): T {
    const cached = parsed.get(key);
    if (cached && cached.raw === raw) return cached.value as T;
    let value = fallback;
    if (raw !== null)
        try {
            value = parse(JSON.parse(raw)) ?? fallback;
        } catch {
            value = fallback;
        }
    parsed.set(key, { raw, value });
    return value;
}

// A per-viewer value kept as a setting of the client's storage. It is `fallback`
// on the server, until the settings are known, and when `parse` makes nothing of
// what is stored. `fallback` and `parse` must be the same for every reader of a
// key.
export function usePersistedState<T>(key: string, fallback: T, parse: Parse<T>): [T, (value: T) => void] {
    const raw = useSyncExternalStore(
        subscribeStorage,
        () => readSetting(key),
        () => null,
    );
    return [parseRaw(key, raw, fallback, parse), next => writeSetting(key, JSON.stringify(next))];
}
