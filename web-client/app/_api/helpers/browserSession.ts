// The session of a browser with the player: the token the player gave this device,
// kept for the address the page is loaded from, whether the player knows it, and
// whether the player has refused the page. Kept in localStorage and not in a
// cookie, which every port of a host shares. The token goes with every request
// and stays until another takes its place or the user leaves: the player answers
// one it does not know as it answers none, and the one that does not know it may
// be another player that has the address for a while.
export type BrowserSession = { token: string | null; session: boolean; refused: boolean };

const tokenKey = 'access.token';

function stored(): string | null {
    try {
        return localStorage.getItem(tokenKey);
    } catch {
        // No storage: the token lives as long as the page.
        return null;
    }
}

// A token is taken for a session's until the player says otherwise.
const assumed = (token: string | null): BrowserSession => ({ token, session: token !== null, refused: false });

let current: BrowserSession = assumed(typeof window === 'undefined' ? null : stored());
const listeners = new Set<() => void>();

function change(next: BrowserSession) {
    if (next.token === current.token && next.session === current.session && next.refused === current.refused) return;
    current = next;
    for (const listener of listeners) listener();
}

function keep(token: string | null) {
    try {
        if (token === null) localStorage.removeItem(tokenKey);
        else localStorage.setItem(tokenKey, token);
    } catch {
        // Kept in `current` alone.
    }
}

// Another tab of the same address was let in, or left.
if (typeof window !== 'undefined')
    window.addEventListener('storage', event => {
        if (event.key !== tokenKey && event.key !== null) return;
        const token = stored();
        if (token !== current.token) change({ ...assumed(token), refused: token === null && current.refused });
    });

export function browserSession(): BrowserSession {
    return current;
}

export function subscribeBrowserSession(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

export function enterSession(token: string) {
    keep(token);
    change(assumed(token));
}

export function leaveSession() {
    keep(null);
    change({ token: null, session: false, refused: current.refused });
}

// The player answers nobody without a session, and knows none of the page.
export function refuseSession() {
    change({ ...current, session: false, refused: true });
}

// The player told of the page's access: whether it answers as a session.
export function admitSession(session: boolean) {
    change({ ...current, session, refused: false });
}
