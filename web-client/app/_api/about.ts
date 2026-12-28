import { useSyncExternalStore } from 'react';

// Who the player is, as the event stream says it on connecting and again when the
// player is renamed; kept apart from the queries, which a reconnection refetches.
export type About = {
    name: string;
    aimpVersion: string;
    pluginVersion: string;
    // A newer release of the plugin that its update check has found, null for none.
    pluginUpdate: PluginUpdate | null;
    // Whom the player answers: anyone in the network, or the devices it let in.
    access: AccessMode;
    // What the player can do that an older one cannot.
    features: {
        groupShuffle: boolean;
        thumbnailsSetting: boolean;
        groupAutoCollapse: boolean;
        playlistTempo: boolean;
    };
};

export type AccessMode = 'open' | 'approval';

// `published` is the day it came out, YYYY-MM-DD in UTC, null where GitHub did not say.
export type PluginUpdate = { version: string; published: string | null };

let current: About | undefined;
const listeners = new Set<() => void>();

export function receiveAbout(about: About) {
    current = about;
    for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

export function useAbout(): About | undefined {
    return useSyncExternalStore(
        subscribe,
        () => current,
        () => undefined,
    );
}

// What leaving or a revoked session means: none of the player's control in the
// approval mode, the permissions everyone has in the open one. Until the player
// tells, the approval mode, whose texts promise the less.
export function useAccessMode(): AccessMode {
    return useAbout()?.access ?? 'approval';
}
