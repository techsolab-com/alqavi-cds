/**
 * Offline layer inside the app's axios instance (active only on a PC set up in
 * Trade › Offline Setup — everywhere else nothing changes).
 *
 *  GET   online  → the server; the answer is also kept on the PC.
 *        offline → worked out from the PC's data (products, stock, balances,
 *                  next number, offline invoices) or the last kept answer.
 *  Sale Invoice / Receipt save
 *        online  → the server, tagged with a client ref (X-Client-Ref) so a
 *                  resend can never make a second bill;
 *        offline (or the connection drops while saving) → an entry in the PC's
 *                  queue, numbered from this PC's own series, sent later.
 *  Anything else that changes data → refused while offline, with a clear message.
 */
import axios, { AxiosError, type AxiosInstance, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios';
import { idbGet, idbSet, idbUpdate } from './db';
import { answer, buildPayment, buildPurchase, buildReceipt, buildSale, NeedsConfirm, type Entry } from './local';
import { emit, getDevice, isOnline, markOffline } from './state';

const MAX_CACHE = 3_000_000;   // characters; bigger answers (big reports) are not kept

function pathOf(config: InternalAxiosRequestConfig): string {
    let u = config.url || '';
    const base = config.baseURL || '';
    if (base && u.startsWith(base)) u = u.slice(base.length);
    u = u.replace(/^https?:\/\/[^/]+\/api\//, '');
    return u.replace(/^\//, '').split('?')[0];
}
function paramsOf(config: InternalAxiosRequestConfig): Record<string, any> {
    const out: Record<string, any> = {};
    const q = (config.url || '').split('?')[1];
    if (q) new URLSearchParams(q).forEach((v, k) => { out[k] = v; });
    const p = config.params || {};
    for (const k of Object.keys(p)) if (p[k] !== undefined && p[k] !== null) out[k] = p[k];
    delete out._t;   // cache-buster some screens add — not part of what is asked
    return out;
}
const cacheKey = (path: string, params: Record<string, any>) =>
    path + '?' + Object.keys(params).sort().map((k) => `${k}=${String(params[k])}`).join('&');

function bodyOf(config: InternalAxiosRequestConfig): any {
    const d = config.data;
    if (!d) return {};
    if (typeof d === 'string') { try { return JSON.parse(d); } catch { return {}; } }
    return d;
}
const isNetErr = (e: any) => !axios.isCancel(e) && !e?.response;

function ok(config: InternalAxiosRequestConfig, data: any, status = 200): AxiosResponse {
    return { data, status, statusText: 'OK (offline)', headers: {}, config, request: {} };
}
function fail(config: InternalAxiosRequestConfig, status: number, data: any, code = 'ERR_OFFLINE'): never {
    const res = { data, status, statusText: 'Offline', headers: {}, config, request: {} } as AxiosResponse;
    throw new AxiosError(data?.detail || 'Offline', code, config, {}, res);
}
const OFFLINE_ONLY = 'You are offline. Only Sale Invoice, Receipt Voucher, Payment Voucher and Purchase work without internet — this will work when the internet is back.';

type OffKind = 'sale' | 'receipt' | 'payment' | 'purchase';
function offlineKind(method: string, path: string, body: any): OffKind | null {
    if (method !== 'post') return null;
    if (path === 'v1/sales/orders/trade_split/') return 'sale';
    if (path === 'v1/sales/trade-purchases/') return 'purchase';
    if (path === 'v1/sales/vouchers/' && (!body.vtype || body.vtype === 'receipt')) return 'receipt';
    if (path === 'v1/sales/vouchers/' && body.vtype === 'payment') return 'payment';
    return null;
}
const BUILD = { sale: buildSale, receipt: buildReceipt, payment: buildPayment, purchase: buildPurchase };

async function queueEntry(config: InternalAxiosRequestConfig, kind: OffKind, ref: string, body: any) {
    let built: { entry: Entry; response: any };
    try {
        built = await BUILD[kind](ref, body);
    } catch (e: any) {
        if (e instanceof NeedsConfirm) fail(config, 409, { detail: e.message, confirm: e.code }, 'ERR_BAD_RESPONSE');
        fail(config, 400, { detail: e?.message || 'Could not save offline.' }, 'ERR_BAD_RESPONSE');
    }
    await idbSet('queue', ref, built!.entry);
    emit({ queue: true });
    return ok(config, built!.response, 201);
}

let installed = false;
export function installOffline(api: AxiosInstance) {
    if (installed) return;
    installed = true;
    const real = axios.getAdapter(api.defaults.adapter || axios.defaults.adapter);

    api.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
        const dev = typeof window !== 'undefined' ? getDevice() : null;
        if (!dev) return real(config);
        const method = (config.method || 'get').toLowerCase();
        const path = pathOf(config);
        const params = paramsOf(config);

        /* ── reading ── */
        if (method === 'get') {
            const offId = /\/off-[^/]+\//.test('/' + path);
            if (isOnline() && !offId) {
                try {
                    const res = await real(config);
                    try {
                        const s = typeof res.data === 'string' ? res.data : JSON.stringify(res.data);
                        if (s && s.length < MAX_CACHE) idbSet('cache', cacheKey(path, params), { data: res.data, at: Date.now() }).catch(() => {});
                    } catch { /* not cacheable */ }
                    return res;
                } catch (e: any) {
                    if (!isNetErr(e)) throw e;
                    markOffline();
                }
            }
            const local = await answer(path, params);
            if (local) return ok(config, local.data);
            const kept = await idbGet<{ data: any }>('cache', cacheKey(path, params));
            if (kept) return ok(config, kept.data);
            console.warn('[offline] no copy on this PC for', cacheKey(path, params));
            fail(config, 503, { detail: 'Not available offline (this was not opened on this PC while online).' });
        }

        /* ── writing ── */
        const body = bodyOf(config);

        // Follow-ups of an offline sale: the server does them itself when the bill is sent.
        if (/^v1\/sales\/orders\/off-[^/]+\//.test(path)) fail(config, 503, { detail: 'Will be available once the bill is sent.' });
        if (path === 'v1/payments/installments/' && String(body.source_id || '').startsWith('off-')) return ok(config, { offline: true }, 201);
        if (path === 'v1/sales/trade-cards/payments/' && String(body.order || '').startsWith('off-')) {
            const ref = String(body.order).replace(/^off-/, '').replace(/-\d+$/, '');
            if (await idbGet<Entry>('queue', ref)) {
                await idbUpdate<Entry>('queue', ref, (e) => ({ ...e!, payload: { ...e!.payload, card: { receiver_card: body.receiver_card, date: body.date, staff: body.staff } } }));
            }
            return ok(config, { offline: true }, 201);
        }

        const kind = offlineKind(method, path, body);
        if (kind) {
            const ref = (crypto as any).randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
            if (isOnline()) {
                config.headers.set('X-Client-Ref', ref);
                config.headers.set('X-Offline-Device', dev.code);
                try {
                    return await real(config);
                } catch (e: any) {
                    if (!isNetErr(e)) throw e;
                    // No answer: maybe saved, maybe not. Queue it under the SAME ref —
                    // if the server did save it, sending it later just returns that bill.
                    markOffline();
                }
            }
            return queueEntry(config, kind, ref, body);
        }

        if (!isOnline()) fail(config, 503, { detail: OFFLINE_ONLY });
        try {
            return await real(config);
        } catch (e: any) {
            if (isNetErr(e)) markOffline();
            throw e;
        }
    };
}
