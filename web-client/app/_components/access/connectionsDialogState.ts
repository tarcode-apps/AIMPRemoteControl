import { onAppMessage } from '@/app/_utils/androidApp';
import { useSyncExternalStore } from 'react';

// Whether the dialog of the connections is open. One for the page: it opens from
// the card of the player, and from outside the page, where the Android app shows
// it from the notification of a device that waits to be let in.
type State = {
    open: boolean;
    // What the app asked to see last: that request, or the list where it names none.
    // A new object each time, as the same may be asked for twice.
    asked?: AskedToShow;
};

export type AskedToShow = { requestId?: string };

const closed: State = { open: false };
let state = closed;
const listeners = new Set<() => void>();

function set(next: State) {
    state = next;
    for (const listener of listeners) listener();
}

export const connectionsDialog = {
    open: () => set({ open: true }),
    close: () => set(closed),
};

// As the page greets the app, or at once where it has: the dialog shows as soon as
// the page knows the session may manage connections.
onAppMessage('showConnections', ({ requestId }) =>
    set({ open: true, asked: { requestId: typeof requestId === 'string' ? requestId : undefined } }),
);

function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

export function useConnectionsDialog(): State {
    return useSyncExternalStore(
        subscribe,
        () => state,
        () => closed,
    );
}
