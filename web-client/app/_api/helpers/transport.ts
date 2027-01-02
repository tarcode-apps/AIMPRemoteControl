import { appFeatures } from '@/app/_utils/androidApp';
import { useSyncExternalStore } from 'react';
import type { UploadFile } from '../types';
import { appPicker, appTransport, leaveThroughApp, requestAccessThroughApp, saveThroughApp } from './appTransport';
import { browserTransport } from './browserTransport';

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export type Answer = { status: number; contentType: string | null; text: string };

// `url` is where the request ended, after the server's redirects.
export type LoadedFile = { status: number; url: string; blob: Blob };

// An upload a transport sends by itself, as its queue on the page shows it; `name`
// is that of the first file, or of the `folder` they are in. A failed one has the
// player's refusal, or the reason the transport tells.
export type PickedUpload = {
    id: number;
    playlistId: string | null;
    name: string;
    folder?: boolean;
    total: number;
    state: 'waiting' | 'sending' | 'failed';
    current: number;
    fileName: string;
    fraction: number;
    error?: unknown;
};

// What a transport that picks files sends: files the user picks, a folder with all
// that is in it, or the files another app shared.
export type PickSource = 'files' | 'folder' | 'shared';

// Files another app shared: how many, and the name of the first.
export type SharedFiles = { files: number; name: string };

// A transport that has the user pick files and sends them itself, in queues of its
// own, which go on while the page is gone.
export type FilePicker = {
    // Sends to `path` of the API what the user picks, among the files of `formats`,
    // the extensions the player takes, or what was shared; `playlistId` is what the
    // uploads are shown with. Resolves to how many files go, none where the user
    // picked none; rejects where none can.
    pick(path: string, playlistId: string | null, formats: string[], source: PickSource): Promise<number>;
    // Whether the user may pick a folder.
    folders: boolean;
    // The uploads, in the order they came.
    uploads(): PickedUpload[];
    // The files shared, which wait for the user to say where they go; null while
    // there are none.
    shared(): SharedFiles | null;
    // Tells of the changes of both.
    subscribe(listener: () => void): () => void;
    // Cancels an upload, or puts a failed one away.
    cancel(id: number): void;
    // The user sends none of the files shared.
    dropShared(): void;
    // Hears the user ask, from outside the page, to see the playlist an upload went
    // to; one asked for before anybody listens is told to the first who does.
    // Returns what ends it.
    onShowPlaylist(listener: (playlistId: string) => void): () => void;
};

// Whether the page has a session of the player, and whether the player has refused
// it for want of one.
export type AccessState = { session: boolean; refused: boolean };

// The page's own access to the player.
export type Access = {
    // The same object until it changes.
    state(): AccessState;
    // Tells of its changes; returns what ends it.
    subscribe(listener: () => void): () => void;
    // The player let the device in, and this is the token of its session.
    enter(token: string): void;
    // Forgets the session, which the player has ended.
    leave(): void;
};

export type EventListener = {
    // The stream is open: at first, and again after each loss.
    opened(): void;
    // An event, its data as the player sent it.
    event(name: string, data: string): void;
};

// The way to the player's API. A browser asks the player itself; in the Android
// app the page asks the app, which holds the login and the one stream of events
// (docs/android-bridge.md). Whichever it is, it also keeps connection.ts told.
export type Transport = {
    // `path` from the root, with its query; `body` is JSON. Rejects when no answer
    // came, and with an AbortError when cancelled.
    send(method: HttpMethod, path: string, body?: string, signal?: AbortSignal): Promise<Answer>;
    // A file of the API, which is an image; the same rejections.
    load(path: string, signal?: AbortSignal): Promise<LoadedFile>;
    // Hears the events of these names for as long as the page lives, through every
    // loss of the player; returns what ends it.
    listen(names: string[], listener: EventListener): () => void;
    // Saves a file of the API among the user's downloads, which show its progress.
    // Resolves once that has begun; rejects with the player's refusal, or why it
    // could not begin. Missing where there is no way to save: an older app.
    save?(path: string): Promise<void>;
    // Sends files the page holds, picked or dropped there, to `path` of the API in
    // one multipart request; `onProgress` gets the bytes sent so far. The same
    // rejections. Missing where the page cannot send files: the Android app.
    sendFiles?(
        path: string,
        files: UploadFile[],
        onProgress: (sent: number) => void,
        signal: AbortSignal,
    ): Promise<Answer>;
    // Missing where the transport sends only what the page holds: a browser, and an
    // older app.
    picker?: FilePicker;
    // Missing where the page has no access of its own to ask for: the Android app,
    // which holds the player's login.
    access?: Access;
    // Has the player end the session of the login the transport holds, and leaves
    // the player: the app does it all itself. Rejects where the player did not end
    // it. Missing where the page ends its own session (a browser), and in an older
    // app.
    leave?(): Promise<void>;
    // Has the app ask the player to let the device in, at the user's word: a player
    // that answers anyone gives a session more than everyone has. The app shows the
    // request and connects anew once it is allowed. Missing in a browser, which asks
    // itself (`access`), and in an older app.
    requestAccess?(): void;
    // Whether an address of the API works where the browser goes by itself, as an
    // image's source or a link; not where the login is the app's, nor while the page
    // has a session, whose token such a request does not carry.
    direct: boolean;
};

// Known once the app has answered the greeting; at once in a browser.
export const transport: Promise<Transport> = appFeatures.then(features => {
    if (!features.includes('api')) return browserTransport;
    return {
        ...appTransport,
        ...(features.includes('download') && { save: saveThroughApp }),
        ...(features.includes('leave') && { leave: leaveThroughApp }),
        ...(features.includes('requestAccess') && { requestAccess: requestAccessThroughApp }),
        ...(features.includes('upload') && {
            picker: {
                ...appPicker,
                folders: features.includes('uploadFolder'),
                // What another app shared is asked about only where the app takes the answer.
                ...(!features.includes('share') && { shared: () => null }),
            },
        }),
    };
});

let known: Transport | undefined;
const listeners = new Set<() => void>();
const tell = () => {
    for (const listener of listeners) listener();
};
void transport.then(found => {
    known = found;
    tell();
    // What a transport can do changes with its session: a new object, with
    // `direct` as it is now, has React look again.
    found.access?.subscribe(() => {
        known = { ...found };
        tell();
    });
});

function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

// The page's access to the player; none where it has none of its own, and until
// the transport is known.
export function useAccessState(): AccessState | undefined {
    return useSyncExternalStore(
        subscribe,
        () => known?.access?.state(),
        () => undefined,
    );
}

// The transport for what the screen offers; none until it is known.
export function useTransport(): Transport | undefined {
    return useSyncExternalStore(
        subscribe,
        () => known,
        () => undefined,
    );
}
