/**
 * This PC's offline identity, its number series, and whether the server can
 * be reached right now.
 *
 * Numbers: every PC set up for offline work has a code (SKD1, GLT2 …) given by
 * the server. Offline it numbers bills from its own series:
 *     sale invoice  S26-SKD1-00045      receipt  V26-SKD1-00012
 * The series is kept in IndexedDB and taken in one transaction, so two windows
 * on the same PC can never take the same number either.
 */
import { idbGet, idbSet, idbUpdate } from './db';

export type Device = { code: string; office: 'SKD' | 'GLT'; office_name: string; name: string; registered_at?: string };
export type Kind = 'sale' | 'receipt' | 'purchase';   // number series: S…, V… (receipts + payments), P…

const LS_DEVICE = 'alqavi_off_device';
const API_URL = (process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000/api').replace(/\/$/, '') + '/';
export const apiUrl = (p: string) => API_URL + p.replace(/^\//, '');

/* ── device ── */
export function getDevice(): Device | null {
    if (typeof window === 'undefined') return null;
    try { return JSON.parse(localStorage.getItem(LS_DEVICE) || 'null'); } catch { return null; }
}
export async function saveDevice(d: Device, seqs?: Partial<Record<Kind, number>>) {
    localStorage.setItem(LS_DEVICE, JSON.stringify(d));
    await idbSet('kv', 'device', d);
    if (seqs) await bumpSeqs(d.code, seqs);
    emit();
}
export async function forgetDevice() {
    localStorage.removeItem(LS_DEVICE);
    await idbSet('kv', 'device', null);
    emit();
}

/* ── number series ── */
type Seqs = { code: string; sale: number; receipt: number; purchase: number };
/** Never go below what the server already has from this PC. */
export async function bumpSeqs(code: string, seqs: Partial<Record<Kind, number>>) {
    await idbUpdate<Seqs>('kv', 'seq', (old) => {
        const s: Seqs = old && old.code === code ? { ...old, purchase: old.purchase || 0 } : { code, sale: 0, receipt: 0, purchase: 0 };
        s.sale = Math.max(s.sale, seqs.sale || 0);
        s.receipt = Math.max(s.receipt, seqs.receipt || 0);
        s.purchase = Math.max(s.purchase, seqs.purchase || 0);
        return s;
    });
}
const yy = (date?: string) => String((date ? new Date(date) : new Date()).getFullYear() % 100).padStart(2, '0');
export const formatNo = (kind: Kind, code: string, seq: number, date?: string) =>
    `${kind === 'sale' ? 'S' : kind === 'purchase' ? 'P' : 'V'}${yy(date)}-${code}-${String(seq).padStart(5, '0')}`;

/** Take `count` new numbers (used — never given out again). */
export async function takeNumbers(kind: Kind, count: number, date?: string): Promise<string[]> {
    const d = getDevice();
    if (!d) throw new Error('This PC is not set up for offline work.');
    let first = 0;
    await idbUpdate<Seqs>('kv', 'seq', (old) => {
        const s: Seqs = old && old.code === d.code ? { ...old, purchase: old.purchase || 0 } : { code: d.code, sale: 0, receipt: 0, purchase: 0 };
        first = (s[kind] || 0) + 1;
        s[kind] += count;
        return s;
    });
    return Array.from({ length: count }, (_, i) => formatNo(kind, d.code, first + i, date));
}
/** The number the next bill will get (only shown — not taken). */
export async function peekNumber(kind: Kind): Promise<string> {
    const d = getDevice();
    if (!d) return '—';
    const s = await idbGet<Seqs>('kv', 'seq');
    return formatNo(kind, d.code, (s && s.code === d.code ? s[kind] || 0 : 0) + 1);
}

/* ── online / offline ── */
let online = true;
let started = false;
let timer: ReturnType<typeof setTimeout> | null = null;

export const isOnline = () => online;

const chan = typeof window !== 'undefined' && 'BroadcastChannel' in window ? new BroadcastChannel('alqavi-offline') : null;
/** Tell every open window (and this one) that something changed. */
export function emit(detail: any = {}) {
    if (typeof window === 'undefined') return;
    window.dispatchEvent(new CustomEvent('alqavi-offline', { detail }));
    try { chan?.postMessage(detail); } catch { /* closed */ }
}
if (chan) chan.onmessage = (e) => window.dispatchEvent(new CustomEvent('alqavi-offline', { detail: { ...e.data, remote: true } }));

export function onChange(fn: (d: any) => void) {
    const h = (e: Event) => fn((e as CustomEvent).detail || {});
    window.addEventListener('alqavi-offline', h);
    return () => window.removeEventListener('alqavi-offline', h);
}

function setOnline(v: boolean) {
    if (v === online) return;
    online = v;
    emit({ online: v });
}

/** Ask the server (a tiny no-login request, 6 s limit). */
export async function checkServer(): Promise<boolean> {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) { setOnline(false); return false; }
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 6000);
    try {
        const r = await fetch(apiUrl('v1/sales/offline/ping/'), { cache: 'no-store', signal: ctl.signal });
        setOnline(r.ok);
        return r.ok;
    } catch {
        setOnline(false);
        return false;
    } finally { clearTimeout(t); }
}

export function markOffline() { setOnline(false); schedule(5000); }

function schedule(ms: number) {
    if (timer) clearTimeout(timer);
    timer = setTimeout(async () => { await checkServer(); schedule(online ? 60000 : 15000); }, ms);
}

/** Start watching the connection (once per window). */
export function startWatching() {
    if (started || typeof window === 'undefined') return;
    started = true;
    window.addEventListener('online', () => schedule(500));
    window.addEventListener('offline', () => setOnline(false));
    schedule(100);
}
