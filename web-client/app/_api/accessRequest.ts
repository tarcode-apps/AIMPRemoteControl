import { useSyncExternalStore } from 'react';
import { accessRequestAnswer, askForAccess, withdrawAccessRequest, type AccessRequestAnswer } from './access';
import { ApiError, isConnectionError } from './helpers/errors';
import { transport } from './helpers/transport';

// The device as the player sees it, which is what its request is known by to who
// allows it.
export type WaitingRequest = { name: string; address: string; host: string | null; hasManagers: boolean };

// The request of this device to be let in. It is one for the page, whatever shows
// it: the screen of a page the player refused, or a dialog of a page that asks for
// more than everyone has.
export type AccessRequestState =
    | { step: 'idle' }
    // The user is about to ask, in the dialog.
    | { step: 'form' }
    | { step: 'sending'; name: string }
    | ({ step: 'waiting' } & WaitingRequest)
    | { step: 'declined'; name: string }
    // Gone without an answer: it waited its ten minutes, or newer ones pushed it
    // out of the player's list.
    | { step: 'expired'; name: string }
    | { step: 'failed'; name: string; error: unknown };

type Pending = WaitingRequest & { secret: string };

// Kept beside the token, for every tab of the address: a mobile browser that
// reloads the page while its owner walks to the player goes on with the same
// request, and two tabs make one row in the player's list.
const pendingKey = 'access.request';
// The player holds no connection open for a request.
const pollInterval = 2000;

const idle: AccessRequestState = { step: 'idle' };
let state: AccessRequestState = idle;
let pending: Pending | undefined;
let polling: AbortController | undefined;
let pollTimer: ReturnType<typeof setTimeout> | undefined;
let pollNow: (() => void) | undefined;
const listeners = new Set<() => void>();

// Read through a call, so that what was learned of it before an await is not taken for what it is after.
const now = () => state;

function set(next: AccessRequestState) {
    state = next;
    for (const listener of listeners) listener();
}

function readPending(): Pending | undefined {
    try {
        const kept = JSON.parse(localStorage.getItem(pendingKey) ?? 'null') as Partial<Pending> | null;
        if (typeof kept?.secret !== 'string' || typeof kept.name !== 'string' || typeof kept.address !== 'string')
            return undefined;
        return {
            secret: kept.secret,
            name: kept.name,
            address: kept.address,
            host: typeof kept.host === 'string' ? kept.host : null,
            hasManagers: kept.hasManagers === true,
        };
    } catch {
        return undefined;
    }
}

function keepPending(next: Pending | undefined) {
    try {
        if (next) localStorage.setItem(pendingKey, JSON.stringify(next));
        else localStorage.removeItem(pendingKey);
    } catch {
        // No storage: the request lives as long as the page.
    }
}

function stopPolling() {
    polling?.abort();
    polling = undefined;
    clearTimeout(pollTimer);
    pollTimer = undefined;
    pollNow = undefined;
}

function finish(next: AccessRequestState) {
    stopPolling();
    pending = undefined;
    keepPending(undefined);
    set(next);
}

function shown({ name, address, host, hasManagers }: Pending): AccessRequestState {
    return { step: 'waiting', name, address, host, hasManagers };
}

function wait(request: Pending) {
    stopPolling();
    pending = request;
    set(shown(request));
    const attempt = new AbortController();
    polling = attempt;
    const { secret, name } = request;

    // The timer is known only while it waits: a poll under way is not begun again.
    const later = () => {
        pollTimer = setTimeout(() => {
            pollTimer = undefined;
            void poll();
        }, pollInterval);
    };
    const poll = async () => {
        let answer: AccessRequestAnswer;
        try {
            answer = await accessRequestAnswer(secret, attempt.signal);
        } catch (error) {
            if (attempt.signal.aborted) return;
            if (error instanceof ApiError && error.code === 'accessRequestNotFound') {
                // Another tab of the address may have heard the answer, which is told once.
                if (readPending()?.secret === secret) finish({ step: 'expired', name });
                else finish(idle);
            }
            // Without the player the request waits on, and the connection banner
            // says why.
            else if (isConnectionError(error)) later();
            else finish({ step: 'failed', name, error });
            return;
        }
        if (attempt.signal.aborted) return;
        switch (answer.state) {
            case 'pending':
                if (answer.hasManagers !== request.hasManagers) {
                    request = { ...request, hasManagers: answer.hasManagers };
                    pending = request;
                    keepPending(request);
                    set(shown(request));
                }
                later();
                return;
            case 'allowed': {
                const { token } = answer;
                const { access } = await transport;
                finish(idle);
                access?.enter(token);
                return;
            }
            case 'declined':
                finish({ step: 'declined', name });
                return;
            default:
                finish({
                    step: 'failed',
                    name,
                    error: new Error(`Unknown state of a request for access: ${(answer as { state: string }).state}`),
                });
        }
    };
    pollNow = () => {
        clearTimeout(pollTimer);
        pollTimer = undefined;
        void poll();
    };
    void poll();
}

if (typeof window !== 'undefined') {
    const kept = readPending();
    if (kept) wait(kept);
    // Another tab of the address asked, or its request was answered or taken back.
    window.addEventListener('storage', event => {
        if (event.key !== pendingKey && event.key !== null) return;
        const theirs = readPending();
        if (theirs && theirs.secret !== pending?.secret) wait(theirs);
        else if (!theirs && pending) {
            stopPolling();
            pending = undefined;
            set(idle);
        }
    });
    // The timers of a page out of sight run late: back in sight, it asks at once.
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && pollTimer !== undefined) pollNow?.();
    });
}

export const accessRequest = {
    // Shows the dialog that asks.
    open() {
        if (state.step === 'idle') set({ step: 'form' });
    },

    // Asks the player to let the device in under this name.
    async ask(name: string) {
        if (state.step === 'sending' || state.step === 'waiting') return;
        const sending: AccessRequestState = { step: 'sending', name };
        set(sending);
        try {
            const { secret, name: kept, address, host, hasManagers } = await askForAccess(name);
            const made = { secret, name: kept, address, host, hasManagers };
            if (now() !== sending) {
                // Taken back while it was on its way; left in the player's list, it
                // goes by itself in ten minutes.
                void withdrawAccessRequest(secret).catch(() => {});
                return;
            }
            keepPending(made);
            wait(made);
        } catch (error) {
            if (now() === sending) set({ step: 'failed', name, error });
        }
    },

    // Takes the request back, and closes what asked.
    cancel() {
        const secret = pending?.secret;
        finish(idle);
        // A request the player did not hear taken back goes by itself in ten minutes.
        if (secret !== undefined) void withdrawAccessRequest(secret).catch(() => {});
    },
};

function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

export function useAccessRequest(): AccessRequestState {
    return useSyncExternalStore(
        subscribe,
        () => state,
        () => idle,
    );
}
