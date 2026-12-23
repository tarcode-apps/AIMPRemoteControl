import {
    admitSession,
    browserSession,
    enterSession,
    leaveSession,
    refuseSession,
    subscribeBrowserSession,
    type BrowserSession,
} from './browserSession';
import { connectionState, setConnectionHandlers, startQueries, updateConnection } from './connection';
import { ApiError, HttpError, NetworkError } from './errors';
import { responseError } from './request';
import type { AccessState, Answer, EventListener, HttpMethod, Transport } from './transport';

const eventsPath = '/api/v1/events';
const accessPath = '/api/v1/access';
const ticketsPath = '/api/v1/access/tickets';

const bearer = (token: string | null): Record<string, string> =>
    token === null ? {} : { Authorization: `Bearer ${token}` };

// Asks with the token the page keeps, where it has one. The player answers a
// token it does not know as it answers none, so a refusal is of a player that
// answers the devices it let in, of which the page is none: the page offers to
// ask for that, and keeps its token.
async function asSession(ask: (headers: Record<string, string>) => Promise<Response>): Promise<Response> {
    const response = await ask(bearer(browserSession().token));
    if (response.status === 401) refuseSession();
    return response;
}

async function send(method: HttpMethod, path: string, body?: string, signal?: AbortSignal): Promise<Answer> {
    const response = await asSession(headers =>
        fetch(path, {
            method,
            headers: {
                Accept: 'application/json',
                ...(body !== undefined && { 'Content-Type': 'application/json' }),
                ...headers,
            },
            body,
            signal,
            cache: 'no-store',
        }),
    );
    return {
        status: response.status,
        contentType: response.headers.get('Content-Type'),
        text: await response.text(),
    };
}

// A ticket for a request the browser makes by itself, which carries no token of
// the page: the stream of events, a link to a file. None without a session, which
// needs none.
async function ticketFor(path: string, signal?: AbortSignal): Promise<string | null> {
    if (!browserSession().session) return null;
    const { status, contentType, text } = await send('POST', ticketsPath, JSON.stringify({ path }), signal);
    if (status === 200) return (JSON.parse(text) as { ticket: string }).ticket;
    const error = responseError(status, contentType, text);
    // The session went meanwhile, and the player answered as it answers anyone: an
    // open one has no ticket for that, and asks for none.
    if (error instanceof ApiError && error.code === 'sessionNotFound') {
        admitSession(false);
        return null;
    }
    throw error;
}

const withTicket = (path: string, ticket: string | null) =>
    ticket === null ? path : `${path}${path.includes('?') ? '&' : '?'}ticket=${ticket}`;

// Where to open the stream of events. A request the page can read goes first,
// since an EventSource does not tell a refusal from a loss: it rejects when the
// player lets the page in no further, as when there is no player. Its answer
// tells whether the player knows the token of the page, which the page cannot
// tell by itself.
async function streamAddress(signal: AbortSignal): Promise<string> {
    const { status, text } = await send('GET', accessPath, undefined, signal);
    if (status !== 200) throw new HttpError(status);
    const session = (JSON.parse(text) as { session: unknown }).session !== null;
    admitSession(session);
    return session ? withTicket(eventsPath, await ticketFor(eventsPath, signal)) : eventsPath;
}

// The server pings after 30 s without events; a stream silent for longer than
// two of those is dead, whatever the browser says of it: a sleeping mobile
// loses its connections without a word.
const silenceLimit = 75_000;
// The first retry as the server's `retry:` hint, which only the browser's own
// reconnection obeys; each failure in a row doubles it, up to the cap.
const firstRetryDelay = 3000;
const maxRetryDelay = 30_000;
// A stream that drops and opens again within this is no news to the user.
const lossGrace = 2500;
// Back from the background, a mobile takes a few seconds to bring its network
// up again: for this long a failure is no loss yet, and the stream is retried
// often, so that it is back as soon as the network is.
const wakeWindow = 5000;
const wakeRetryDelay = 500;
// A timer this late slept with the page.
const sleepSlack = 1000;

// The Android app keeps a stream of its own by the same rules: PlayerConnection.kt.
function listen(names: string[], listener: EventListener): () => void {
    let source: EventSource | undefined;
    // The request before the stream, while it is under way.
    let opening: AbortController | undefined;
    let session = browserSession();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let heardAt = 0;
    let failures = 0;
    let lossTimer: ReturnType<typeof setTimeout> | undefined;
    let wakeUntil = 0;

    const wake = () => {
        wakeUntil = Date.now() + wakeWindow;
    };
    const waking = () => Date.now() < wakeUntil;
    // Timers stand still while a mobile sleeps, and those due fire as it wakes,
    // before or after the page hears it is visible again.
    const after = (delay: number, action: () => void) => {
        const due = Date.now() + delay;
        return setTimeout(() => {
            if (Date.now() > due + sleepSlack) wake();
            action();
        }, delay);
    };

    const goOffline = (closed = false) => {
        clearTimeout(lossTimer);
        lossTimer = undefined;
        if (connectionState().online)
            updateConnection({ online: false, checking: false, closed, lostAt: performance.now() });
    };
    // Shows the loss once `delay` and the wake window are both over.
    const armLoss = (delay: number) => {
        lossTimer = after(Math.max(delay, wakeUntil - Date.now()), () => {
            lossTimer = undefined;
            if (waking()) armLoss(0);
            else goOffline();
        });
    };
    const lost = () => {
        if (!connectionState().online || lossTimer !== undefined) return;
        armLoss(lossGrace);
        updateConnection({ checking: true });
    };

    const close = () => {
        opening?.abort();
        opening = undefined;
        source?.close();
        source = undefined;
    };

    const reconnect = (delay: number) => {
        close();
        clearTimeout(timer);
        timer = after(delay, connect);
        lost();
        updateConnection({ retryAt: delay > 0 ? Date.now() + delay : null });
    };

    const heard = () => {
        heardAt = Date.now();
        clearTimeout(timer);
        timer = after(silenceLimit, () => reconnect(0));
    };

    const retryLater = () =>
        reconnect(waking() ? wakeRetryDelay : Math.min(firstRetryDelay * 2 ** failures++, maxRetryDelay));

    // A player that is not there is no refusal, whatever it said before.
    const refusal = (error: unknown) =>
        (error instanceof HttpError || error instanceof ApiError) && error.status === 401;

    // The player is there, and answers no further without a session: there is no
    // stream to keep, and no loss to show.
    const park = () => {
        close();
        clearTimeout(timer);
        clearTimeout(lossTimer);
        lossTimer = undefined;
        failures = 0;
        updateConnection({ online: true, checking: false, closed: false, retryAt: null, lostAt: null });
        startQueries();
    };

    const connect = () => {
        const attempt = new AbortController();
        opening = attempt;
        heard();
        updateConnection({ retryAt: null });
        streamAddress(attempt.signal).then(
            address => {
                if (attempt.signal.aborted) return;
                opening = undefined;
                open(address);
            },
            error => {
                if (attempt.signal.aborted) return;
                if (refusal(error)) park();
                else retryLater();
            },
        );
    };

    const open = (address: string) => {
        source = new EventSource(address);
        const on = (name: string, handler: (data: string) => void) =>
            source!.addEventListener(name, (event: MessageEvent<string>) => {
                heard();
                handler(event.data);
            });

        source.onopen = () => {
            heard();
            failures = 0;
            clearTimeout(lossTimer);
            lossTimer = undefined;
            updateConnection({ online: true, checking: false, closed: false, retryAt: null, lostAt: null });
            listener.opened();
        };
        // The browser reopens a dropped stream by itself, but gives up for good on
        // an answer that is no stream, such as a proxy's 500 while the player
        // restarts; one path for both.
        source.onerror = retryLater;
        on('ping', () => {});
        on('shutdown', () => goOffline(true));
        for (const name of names) on(name, data => listener.event(name, data));
    };

    // By the clock, which does not sleep with the page: a retry still waiting
    // out its delay is not worth the wait once the page is back.
    const checkSilence = () => {
        if ((!source && !opening) || Date.now() - heardAt > silenceLimit) reconnect(0);
    };
    const onVisibilityChange = () => {
        if (document.visibilityState !== 'visible') return;
        wake();
        checkSilence();
    };
    // A refused page keeps no stream, and asks again when the user comes back to
    // it: the player may know its token by then, as when another player had the
    // address for a while.
    const onFocus = () => {
        if (browserSession().refused) checkSilence();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('focus', onFocus);
    window.addEventListener('online', checkSilence);
    setConnectionHandlers({
        retry: () => reconnect(0),
        // Once the loss is shown, the retries go on by their own clock; just
        // awake, it waits for the wake window.
        failed: () => {
            if (!connectionState().online) return;
            if (!waking()) goOffline();
            reconnect(0);
        },
    });
    // The stream is of the token it was opened with: another one opens it anew.
    // What the player tells of the token is told to the attempt under way, which
    // goes on.
    const endSession = subscribeBrowserSession(() => {
        const was = session;
        session = browserSession();
        if (session.refused) park();
        else if (session.token !== was.token) reconnect(0);
    });
    connect();

    return () => {
        endSession();
        opening?.abort();
        setConnectionHandlers(undefined);
        document.removeEventListener('visibilitychange', onVisibilityChange);
        window.removeEventListener('focus', onFocus);
        window.removeEventListener('online', checkSilence);
        clearTimeout(timer);
        clearTimeout(lossTimer);
        source?.close();
    };
}

let accessOf: BrowserSession | undefined;
let access: AccessState = { session: false, refused: false };

// The same object until the session changes, as React asks of a snapshot.
function accessState(): AccessState {
    const session = browserSession();
    if (accessOf !== session) {
        accessOf = session;
        access = { session: session.session, refused: session.refused };
    }
    return access;
}

export const browserTransport: Transport = {
    send,

    async load(path, signal) {
        const response = await asSession(headers => fetch(path, { headers, signal }));
        return { status: response.status, url: response.url || path, blob: await response.blob() };
    },

    listen,

    // The browser's download manager saves the file, keeping nothing in memory, but
    // does not tell why a download failed: the answer is looked at first, and dropped
    // once it starts well. The link carries no token, so a session takes a ticket for
    // it, and the request looked at is then the one the link makes.
    async save(path) {
        const controller = new AbortController();
        const options = { signal: controller.signal, cache: 'no-store' } as const;
        let address: string;
        let response: Response;
        try {
            const ticket = await ticketFor(path);
            address = withTicket(path, ticket);
            response =
                ticket === null
                    ? await asSession(headers => fetch(path, { ...options, headers }))
                    : await fetch(address, options);
        } catch (cause) {
            if (cause instanceof ApiError || cause instanceof HttpError) throw cause;
            throw new NetworkError(cause);
        }
        if (!response.ok) {
            throw responseError(response.status, response.headers.get('Content-Type'), await response.text());
        }
        controller.abort();
        const link = document.createElement('a');
        link.href = address;
        link.download = '';
        document.body.append(link);
        link.click();
        link.remove();
    },

    // By XMLHttpRequest, which tells how much of the body went, as fetch does not.
    sendFiles(path, files, onProgress, signal) {
        const cancelled = () => new DOMException('The upload was cancelled', 'AbortError');
        if (signal.aborted) return Promise.reject(cancelled());
        return new Promise((resolve, reject) => {
            const xhr = new XMLHttpRequest();
            const abort = () => xhr.abort();
            const settle = (outcome: () => void) => {
                signal.removeEventListener('abort', abort);
                outcome();
            };
            xhr.open('POST', path);
            for (const [name, value] of Object.entries(bearer(browserSession().token)))
                xhr.setRequestHeader(name, value);
            xhr.upload.onprogress = event => onProgress(event.loaded);
            xhr.onload = () =>
                settle(() => {
                    if (xhr.status === 401) refuseSession();
                    resolve({
                        status: xhr.status,
                        contentType: xhr.getResponseHeader('Content-Type'),
                        text: xhr.responseText,
                    });
                });
            xhr.onerror = () => settle(() => reject(new NetworkError(undefined)));
            xhr.onabort = () => settle(() => reject(cancelled()));
            signal.addEventListener('abort', abort);
            const form = new FormData();
            for (const { file, path: name } of files) form.append('file', file, name);
            xhr.send(form);
        });
    },

    access: {
        state: accessState,
        subscribe: subscribeBrowserSession,
        enter: enterSession,
        leave: leaveSession,
    },

    get direct() {
        return !browserSession().session;
    },
};
