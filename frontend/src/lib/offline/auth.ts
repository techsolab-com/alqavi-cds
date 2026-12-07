/**
 * Signing in on a set-up PC when the server cannot be reached.
 *
 * After every normal sign-in on a set-up PC, the user's password is kept as a
 * salted PBKDF2 hash (never the password itself), with the user's details and
 * login tokens. With no internet, the same username + password open the system
 * from that. The tokens let the PC send its offline entries when the internet
 * is back (refresh token lives 30 days).
 */
const LS = 'alqavi_off_creds';
type Cred = { salt: string; hash: string; user: any; access: string; refresh: string; at: number };

const b64 = (u: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(u as ArrayBuffer)));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function derive(password: string, salt: Uint8Array): Promise<string> {
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: salt as BufferSource, iterations: 150000, hash: 'SHA-256' }, key, 256);
    return b64(bits);
}

function all(): Record<string, Cred> {
    try { return JSON.parse(localStorage.getItem(LS) || '{}') || {}; } catch { return {}; }
}
function put(m: Record<string, Cred>) { localStorage.setItem(LS, JSON.stringify(m)); }
const k = (u: string) => String(u || '').trim().toLowerCase();

export async function rememberLogin(username: string, password: string, user: any, access: string, refresh: string) {
    if (!crypto?.subtle) return;   // needs https (or localhost)
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const hash = await derive(password, salt);
    const m = all();
    const names = [username, user?.username, user?.email].filter(Boolean).map(k);
    const c: Cred = { salt: b64(salt), hash, user, access, refresh, at: Date.now() };
    for (const n of names) m[n] = c;
    put(m);
}

export async function offlineLogin(username: string, password: string): Promise<Cred | null> {
    const c = all()[k(username)];
    if (!c || !crypto?.subtle) return null;
    return (await derive(password, unb64(c.salt))) === c.hash ? c : null;
}

/** Keep the newest tokens (the server rotates the refresh token on every refresh). */
export function updateTokens(access: string, refresh?: string) {
    let user: any = null;
    try { user = JSON.parse(sessionStorage.getItem('cosmetic_distro_user') || 'null'); } catch { /* none */ }
    if (!user) return;
    const m = all();
    let changed = false;
    for (const n of Object.keys(m)) {
        if (m[n].user?.username === user.username) { m[n] = { ...m[n], access, refresh: refresh || m[n].refresh }; changed = true; }
    }
    if (changed) put(m);
}

export function storedRefresh(): string | null {
    let user: any = null;
    try { user = JSON.parse(sessionStorage.getItem('cosmetic_distro_user') || 'null'); } catch { /* none */ }
    const m = all();
    const c = Object.values(m).find((x) => x.user?.username === user?.username);
    return c?.refresh || null;
}
