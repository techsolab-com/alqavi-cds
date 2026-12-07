/**
 * Sending offline entries and keeping this PC's offline data fresh.
 *
 * syncNow(): when the server is reachable, sends every waiting entry, oldest
 * first, one at a time. Each carries its client_ref, so a resend after a
 * dropped connection returns the first result instead of saving it twice. A
 * sent entry moves to "sent" (kept 60 days for reprints); one the server could
 * not save is kept on the server as a problem for the office (Offline Setup ›
 * Problems) — nothing is lost either way. Only one window sends at a time.
 */
import api from '@/lib/axios';
import { idbAll, idbDel, idbSet } from './db';
import { setSnapshotCache, type Entry } from './local';
import { apiUrl, bumpSeqs, checkServer, emit, getDevice, isOnline, saveDevice } from './state';
import { storedRefresh, updateTokens } from './auth';

const SETTLE_MS = 20000;   // a just-saved bill may still get its card details for a moment

async function token(forceRefresh = false): Promise<string | null> {
    let t = sessionStorage.getItem('accessToken');
    if (t && !forceRefresh) return t;
    const refresh = sessionStorage.getItem('refreshToken') || storedRefresh();
    if (!refresh) return null;
    try {
        const r = await fetch(apiUrl('v1/users/token/refresh/'), {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refresh }),
        });
        if (!r.ok) return null;
        const d = await r.json();
        t = d.access;
        sessionStorage.setItem('accessToken', d.access);
        if (d.refresh) sessionStorage.setItem('refreshToken', d.refresh);
        updateTokens(d.access, d.refresh);
        return t;
    } catch { return null; }
}

async function call(path: string, init: RequestInit = {}): Promise<Response> {
    let t = await token();
    const go = (tk: string | null) => fetch(apiUrl(path), {
        ...init, headers: { 'Content-Type': 'application/json', ...(tk ? { Authorization: `Bearer ${tk}` } : {}), ...(init.headers || {}) },
    });
    let r = await go(t);
    if (r.status === 401) { t = await token(true); r = await go(t); }
    return r;
}

export type SyncState = { running: boolean; last?: number; message?: string; needLogin?: boolean };
let state: SyncState = { running: false };
export const syncState = () => state;
function set(s: Partial<SyncState>) { state = { ...state, ...s }; emit({ sync: state }); }

async function sendAll(): Promise<void> {
    const dev = getDevice();
    if (!dev) return;
    if (!(await checkServer())) return;
    const waiting = (await idbAll<Entry>('queue'))
        .filter((e) => e && e.client_ref)
        .sort((a, b) => a.made_at.localeCompare(b.made_at));
    let sent = 0;
    set({ running: true, message: waiting.length ? `Sending ${waiting.length}…` : '' });
    for (const e of waiting) {
        if (Date.now() - new Date(e.made_at).getTime() < SETTLE_MS) continue;
        let r: Response;
        try {
            r = await call('v1/sales/offline/sync/', {
                method: 'POST',
                body: JSON.stringify({ device: dev.code, client_ref: e.client_ref, kind: e.kind, numbers: e.numbers, payload: e.payload, made_at: e.made_at }),
            });
        } catch {
            await checkServer();
            break;                              // connection gone again — try later
        }
        if (r.status === 401) { set({ needLogin: true, message: 'Sign in again to send the offline entries.' }); break; }
        if (r.status >= 500) break;             // server trouble — try later
        let d: any = {};
        try { d = await r.json(); } catch { /* empty */ }
        if (!r.ok) {                            // refused (unknown PC, no permission …) — keep it, show why
            await idbSet('queue', e.client_ref, { ...e, status: 'blocked', error: d?.detail || `HTTP ${r.status}`, tries: (e.tries || 0) + 1 });
            continue;
        }
        await idbSet('sent', e.client_ref, { ...e, status: 'waiting', sent_at: new Date().toISOString(), server: d });
        await idbDel('queue', e.client_ref);
        sent++;
        emit({ queue: true });
    }
    set({ running: false, last: Date.now(), needLogin: state.needLogin && sent === 0 ? state.needLogin : false, message: sent ? `Sent ${sent}.` : state.message });
    if (sent) await downloadData().catch(() => {});
    await prune();
}

/** Send now (only one window at a time does it). */
export async function syncNow(): Promise<void> {
    if (state.running) return;
    const locks = (navigator as any).locks;
    if (locks?.request) {
        await locks.request('alqavi-offline-sync', { ifAvailable: true }, async (lock: any) => { if (lock) await sendAll(); });
    } else {
        await sendAll();
    }
}

async function prune() {
    const cut = Date.now() - 60 * 864e5;
    for (const e of await idbAll<Entry>('sent')) {
        if (e.sent_at && new Date(e.sent_at).getTime() < cut) await idbDel('sent', e.client_ref);
    }
}

/* ── offline data ── */

// The lists the Sale Invoice / Receipt screens load, fetched through the app's
// own api so the offline layer keeps them exactly as the screens ask for them.
const PAGED = ['/v1/company/customers/', 'v1/company/areas/', 'v1/company/companies/'];
const PLAIN = ['v1/sales/orders/staff_list/', 'v1/sales/trade-cards/', 'v1/company/ledger-accounts/', 'v1/company/account-groups/',
    'v1/sales/vouchers/pending_cheques/', 'v1/products/items/trade_list/', 'v1/sales/trade-permissions/me/',
    'v1/cms/config/get_full_site_state/'];

export async function downloadData(progress?: (msg: string) => void): Promise<void> {
    const dev = getDevice();
    if (!dev || !isOnline()) return;
    progress?.('Checking this PC with the server…');
    const info = await call(`v1/sales/offline/device/${encodeURIComponent(dev.code)}/`);
    if (info.ok) {
        const d = await info.json();
        await saveDevice({ code: d.code, office: d.office, office_name: d.office_name, name: d.name, registered_at: d.registered_at }, d.seqs);
        if (!d.active) throw new Error('This PC was stopped in Offline Setup. Set it up again.');
    }
    progress?.('Downloading products, stock and balances…');
    const r = await call('v1/sales/offline/snapshot/');
    if (!r.ok) throw new Error('Could not download the offline data.');
    const snap = await r.json();
    await idbSet('kv', 'snapshot', snap);
    setSnapshotCache(snap);
    let i = 0;
    for (const p of PLAIN) {
        progress?.(`Downloading lists (${++i}/${PLAIN.length + PAGED.length})…`);
        await api.get(p).catch(() => {});
    }
    for (const p of PAGED) {
        progress?.(`Downloading lists (${++i}/${PLAIN.length + PAGED.length})…`);
        for (let page = 1; page <= 100; page++) {
            const res = await api.get(p, { params: { page, page_size: 100 } }).catch(() => null);
            if (!res || !res.data?.next) break;
        }
    }
    await idbSet('kv', 'downloaded_at', new Date().toISOString());
    emit({ data: true });
    progress?.('');
}

let auto: ReturnType<typeof setInterval> | null = null;
/** In every admin window on a set-up PC: send when online, refresh data every 30 min. */
export function startAutoSync() {
    if (auto || typeof window === 'undefined') return;
    let lastData = 0;
    const tick = async () => {
        if (!getDevice() || !isOnline()) return;
        await syncNow();
        if (Date.now() - lastData > 30 * 60000) { lastData = Date.now(); downloadData().catch(() => {}); }
    };
    auto = setInterval(tick, 30000);
    window.addEventListener('alqavi-offline', (e: any) => { if (e.detail?.online === true) setTimeout(tick, 1500); });
    setTimeout(tick, 4000);
}

/** Register this PC (online). */
export async function registerDevice(office: 'SKD' | 'GLT', name: string) {
    const r = await call('v1/sales/offline/register/', { method: 'POST', body: JSON.stringify({ office, name }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d?.detail || 'Could not set up this PC.');
    await saveDevice({ code: d.code, office: d.office, office_name: d.office_name, name: d.name, registered_at: d.registered_at }, d.seqs);
    return d;
}

export { bumpSeqs };
