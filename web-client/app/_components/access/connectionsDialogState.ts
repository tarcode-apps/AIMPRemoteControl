import { onAppMessage } from '@/app/_utils/androidApp';
import { useSyncExternalStore } from 'react';

// Whether the dialog of the connections is open. One for the page: it opens from
// the card of the player, and from outside the page, where the Android app shows
// it from the notification of a device that waits to be let in.
let open = false;
const listeners = new Set<() => void>();

function set(next: boolean) {
    open = next;
    for (const listener of listeners) listener();
}

export const connectionsDialog = {
    open: () => set(true),
    close: () => set(false),
};

// As the page greets the app, or at once where it has: the dialog shows as soon as
// the page knows the session may manage connections.
onAppMessage('showConnections', connectionsDialog.open);

function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

export function useConnectionsDialogOpen(): boolean {
    return useSyncExternalStore(
        subscribe,
        () => open,
        () => false,
    );
}
