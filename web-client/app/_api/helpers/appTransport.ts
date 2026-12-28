import { onAppMessage, sendToApp } from '@/app/_utils/androidApp';
import { connectionState, setConnectionHandlers, updateConnection } from './connection';
import { AppSaveError, AppUploadError, NetworkError } from './errors';
import { responseError } from './request';
import type { FilePicker, HttpMethod, PickedUpload, PickSource, SharedFiles, Transport } from './transport';

// What the app answers a request with: the player's answer, its body as text or,
// for a file, in base64; or why there is none.
type ResponseMessage = {
    id: number;
    status: number;
    contentType: string | null;
    url: string;
    body?: string;
    base64?: string;
    error?: string;
};

let lastId = 0;
const waiting = new Map<number, (response: ResponseMessage) => void>();

onAppMessage('response', message => {
    const response = message as unknown as ResponseMessage;
    const settle = waiting.get(response.id);
    waiting.delete(response.id);
    settle?.(response);
});

const cancelled = () => new DOMException('The request was cancelled', 'AbortError');
const tooLong: ResponseMessage = { id: 0, status: 413, contentType: null, url: '', body: '' };

function ask(
    request: { method: HttpMethod; path: string; body?: string; file?: boolean },
    signal?: AbortSignal,
): Promise<ResponseMessage> {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) {
            reject(cancelled());
            return;
        }
        const id = ++lastId;
        // The player would refuse a body of this length as well.
        if (!sendToApp({ type: 'request', id, ...request })) {
            resolve(tooLong);
            return;
        }
        const abort = () => {
            waiting.delete(id);
            sendToApp({ type: 'abort', id });
            reject(cancelled());
        };
        signal?.addEventListener('abort', abort, { once: true });
        waiting.set(id, response => {
            signal?.removeEventListener('abort', abort);
            // The app got no answer from the player, or would not ask it.
            if (response.error !== undefined) reject(new Error(`No answer through the app: ${response.error}`));
            else resolve(response);
        });
    });
}

// What the app answers a download with: the player's answer where it refused, the
// status 200 where the app saves the file, or why it does neither.
type DownloadMessage = { id: number; status?: number; contentType?: string | null; body?: string; error?: string };

const downloads = new Map<number, (download: DownloadMessage) => void>();

onAppMessage('download', message => {
    const download = message as unknown as DownloadMessage;
    const settle = downloads.get(download.id);
    downloads.delete(download.id);
    settle?.(download);
});

// The app saves the file of `path` itself, under the player's login, and shows its
// progress; this tells once it has begun, or why it has not.
export function saveThroughApp(path: string): Promise<void> {
    return new Promise((resolve, reject) => {
        const id = ++lastId;
        downloads.set(id, ({ status, contentType, body, error }) => {
            if (error === 'network') reject(new NetworkError(error));
            else if (error === 'denied' || error === 'failed') reject(new AppSaveError(error));
            else if (error !== undefined) reject(new Error(`No download through the app: ${error}`));
            else if (status !== 200) reject(responseError(status ?? 0, contentType ?? null, body ?? ''));
            else resolve();
        });
        sendToApp({ type: 'download', id, path });
    });
}

// What the app answers the device's leaving with: nothing more where the player
// ended the session, the player's status where it refused, or why there is no
// answer. Where the session is ended the app leaves the player, and the page with
// it, so the answer may not come.
type LeaveMessage = { id: number; status?: number; error?: string };

const leaves = new Map<number, (leave: LeaveMessage) => void>();

onAppMessage('leave', message => {
    const leave = message as unknown as LeaveMessage;
    const settle = leaves.get(leave.id);
    leaves.delete(leave.id);
    settle?.(leave);
});

// The app has the player end the device's session, forgets its token and leaves
// the player for its list of players.
export function leaveThroughApp(): Promise<void> {
    return new Promise((resolve, reject) => {
        const id = ++lastId;
        leaves.set(id, ({ status, error }) => {
            if (error === 'network') reject(new NetworkError(error));
            else if (error !== undefined) reject(new Error(`No leaving through the app: ${error}`));
            else if (status !== undefined) reject(responseError(status, null, ''));
            else resolve();
        });
        sendToApp({ type: 'leave', id });
    });
}

// The app asks for the device and shows the request itself; nothing comes back.
export function requestAccessThroughApp() {
    sendToApp({ type: 'requestAccess' });
}

// What the app answers an upload with: how many files go, none where the user
// picked none; or why it sends none.
type UploadMessage = { id: number; files?: number; limit?: number; error?: string };

const picks = new Map<number, (upload: UploadMessage) => void>();

onAppMessage('upload', message => {
    const upload = message as unknown as UploadMessage;
    const settle = picks.get(upload.id);
    picks.delete(upload.id);
    settle?.(upload);
});

// The app has the user pick files, and sends them itself, under the player's login.
function uploadThroughApp(
    path: string,
    playlistId: string | null,
    formats: string[],
    source: PickSource,
): Promise<number> {
    return new Promise((resolve, reject) => {
        const id = ++lastId;
        picks.set(id, ({ files = 0, limit, error }) => {
            if (error === 'too many') reject(new AppUploadError('tooMany', files, limit));
            else if (error === 'empty') reject(new AppUploadError('empty'));
            else if (error === 'failed') reject(new AppUploadError('failed'));
            else if (error !== undefined) reject(new Error(`No upload through the app: ${error}`));
            else resolve(files);
        });
        sendToApp({ type: 'upload', id, path, playlistId, formats, source });
    });
}

type UploadsMessage = {
    uploads: (Omit<PickedUpload, 'error'> & {
        error?: { status?: number; contentType?: string | null; body?: string; reason?: string | null };
    })[];
};

let appUploads: PickedUpload[] = [];
let sharedFiles: SharedFiles | null = null;
const uploadListeners = new Set<() => void>();
const tellUploads = () => {
    for (const listener of uploadListeners) listener();
};

// The app tells of its uploads to the player as the page greets it, and again
// whenever they change.
onAppMessage('uploads', message => {
    appUploads = (message as unknown as UploadsMessage).uploads.map(({ error, ...upload }) => {
        if (!error) return upload;
        const { status, contentType = null, body = '', reason } = error;
        return {
            ...upload,
            // The app's reason is in the words of the device's language.
            error:
                status !== undefined
                    ? responseError(status, contentType, body)
                    : reason
                      ? new Error(reason)
                      : new AppUploadError('failed'),
        };
    });
    tellUploads();
});

// The app tells of the files another app shared as the page greets it, and again
// whenever they change.
onAppMessage('shared', ({ files, name }) => {
    sharedFiles = files ? { files: files as number, name: name as string } : null;
    tellUploads();
});

// The app tells the page to show a playlist from the notification of an upload,
// at once as the page greets it: before the screens listen, the first of them
// hears of it.
let shownPlaylist: string | null = null;
let showListener: ((playlistId: string) => void) | null = null;
onAppMessage('showPlaylist', ({ playlistId }) => {
    if (showListener) showListener(playlistId as string);
    else shownPlaylist = playlistId as string;
});

export const appPicker: FilePicker = {
    pick: uploadThroughApp,
    folders: false,
    uploads: () => appUploads,
    shared: () => sharedFiles,
    subscribe(listener) {
        uploadListeners.add(listener);
        return () => uploadListeners.delete(listener);
    },
    cancel(id) {
        sendToApp({ type: 'cancel', id });
    },
    dropShared() {
        sendToApp({ type: 'dropShared' });
    },
    onShowPlaylist(listener) {
        showListener = listener;
        if (shownPlaylist !== null) {
            listener(shownPlaylist);
            shownPlaylist = null;
        }
        return () => {
            if (showListener === listener) showListener = null;
        };
    },
};

function bytes(base64: string): Uint8Array<ArrayBuffer> {
    const binary = atob(base64);
    const result = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) result[i] = binary.charCodeAt(i);
    return result;
}

export const appTransport: Transport = {
    async send(method, path, body, signal) {
        const { status, contentType, body: text = '' } = await ask({ method, path, body }, signal);
        return { status, contentType, text };
    },

    async load(path, signal) {
        const { status, contentType, url, base64 = '' } = await ask({ method: 'GET', path, file: true }, signal);
        return { status, url, blob: new Blob([bytes(base64)], { type: contentType ?? '' }) };
    },

    // The stream is the app's, open whether the page is there or not, and so are
    // the retries and what the banner is told: the page hears of both.
    listen(names, listener) {
        const wanted = new Set(names);
        const stop = [
            onAppMessage('open', () => listener.opened()),
            onAppMessage('event', ({ name, data }) => {
                if (wanted.has(name as string)) listener.event(name as string, data as string);
            }),
            onAppMessage('connection', ({ online, checking, closed, retryAt }) =>
                updateConnection({
                    online: online as boolean,
                    checking: checking as boolean,
                    closed: closed as boolean,
                    retryAt: retryAt as number | null,
                    lostAt: online ? null : (connectionState().lostAt ?? performance.now()),
                }),
            ),
        ];
        setConnectionHandlers({
            retry: () => sendToApp({ type: 'retry' }),
            // The app makes the requests, and knows of one that found no player.
            failed: () => {},
        });
        sendToApp({ type: 'events', listen: true });

        return () => {
            sendToApp({ type: 'events', listen: false });
            setConnectionHandlers(undefined);
            for (const end of stop) end();
        };
    },

    direct: false,
};
