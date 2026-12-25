/**
 * Answers for the Sale Invoice / Receipt screens while the server cannot be
 * reached, from the data downloaded to this PC (the snapshot) minus what was
 * sold / received offline since — so stock and balances stay right on this PC.
 * Also builds the offline entries (with this PC's own numbers) and the data a
 * printed offline invoice shows.
 */
import { idbAll, idbGet, idbPrefix } from './db';
import { getDevice, peekNumber, takeNumbers } from './state';

export type Snapshot = {
    at: string;
    products: any[];
    balances: Record<string, number>;
    accounts?: Record<string, [number, number]>;   // other accounts: [balance, 1 = supplier]
    customers: Record<string, { account: number; acc_id: string; contact: string; credit_limit: number; name: string; address: string; area: string; phone: string; region: 'SKD' | 'GLT' }>;
    staff: Record<string, { name: string; cell: string }>;
    profile: any;
};

export type Entry = {
    client_ref: string;
    kind: 'sale' | 'receipt' | 'payment' | 'purchase';
    numbers: string[];
    made_at: string;
    user: string;
    payload: any;
    summary: string;
    customer?: string;                 // sale: customer id
    owed?: number;                     // sale: what it adds to the customer's balance
    credits?: { account: number; amount: number }[];   // receipt: accounts it credits (cash/cleared only)
    debits?: { account: number; amount: number }[];    // payment: the account paid to; receipt: the cash / bank it went into
    owed_to?: { account: number; amount: number };     // purchase: what is left to pay the supplier
    added?: { product: string; batch: string; units: number; expiry_date: string | null; cost_price: number; selling_price: number; retail_price: number }[];   // purchase: new stock
    stock?: { product: string; batch: string; units: number }[];
    print?: { id: string; invoice_no: string; data: any }[];
    status: 'waiting' | 'blocked';
    error?: string;
    tries?: number;
    // once sent:
    sent_at?: string;
    server?: { status: string; problem?: string; notes?: string; result?: any };
};

let snapCache: Snapshot | null = null;
export async function getSnapshot(): Promise<Snapshot | null> {
    if (!snapCache) snapCache = (await idbGet<Snapshot>('kv', 'snapshot')) || null;
    return snapCache;
}
export function setSnapshotCache(s: Snapshot | null) { snapCache = s; }

const cents = (v: any) => Math.round(Number(v || 0) * 100);
const fromCents = (c: number) => c / 100;
const money = (v: any) => fromCents(cents(v));

/** Entries that the snapshot does not yet include: still waiting, or sent after it was taken. */
async function unseen(): Promise<Entry[]> {
    const snap = await getSnapshot();
    const at = snap ? new Date(snap.at).getTime() : 0;
    const q = await idbAll<Entry>('queue');
    const s = (await idbAll<Entry>('sent')).filter((e) => e.sent_at && new Date(e.sent_at).getTime() > at - 60000
        && e.server?.status === 'done');
    return [...q, ...s];
}

async function adjustedProducts(): Promise<any[]> {
    const snap = await getSnapshot();
    if (!snap) return [];
    const byBatch: Record<string, number> = {}, byProd: Record<string, number> = {};
    const extra: Record<string, any[]> = {};   // stock bought offline: batch offb-<purchase ref>-<line>
    const pending = await unseen();
    for (const e of pending) for (const a of e.added || []) {
        (extra[a.product] = extra[a.product] || []).push({ id: a.batch, expiry_date: a.expiry_date, quantity: a.units, cost_price: a.cost_price, selling_price: a.selling_price, retail_price: a.retail_price });
    }
    for (const e of pending) {
        for (const x of e.stock || []) {
            if (x.batch) byBatch[x.batch] = (byBatch[x.batch] || 0) + x.units;
            byProd[x.product] = (byProd[x.product] || 0) + x.units;
        }
    }
    return snap.products.map((p) => {
        const add = extra[p.id] || [];
        return {
            ...p,
            stock: p.stock + add.reduce((a, b) => a + b.quantity, 0) - (byProd[p.id] || 0),
            batches: [...p.batches, ...add].map((b: any) => ({ ...b, quantity: b.quantity - (byBatch[b.id] || 0) }))
                .filter((b: any) => b.quantity > 0)
                .sort((a: any, b: any) => String(a.expiry_date || '9999').localeCompare(String(b.expiry_date || '9999'))),
        };
    });
}

export async function customerBalance(customer: string | number): Promise<number> {
    const snap = await getSnapshot();
    if (!snap) return 0;
    const id = String(customer);
    let bal = Number(snap.balances[id] || 0);
    const acc = snap.customers[id]?.account;
    for (const e of await unseen()) {
        if (e.kind === 'sale' && String(e.customer) === id) bal += e.owed || 0;
        if (acc) for (const c of e.credits || []) if (c.account === acc) bal -= c.amount;
        if (acc) for (const d of e.debits || []) if (d.account === acc) bal += d.amount;
    }
    return money(bal);
}

/** Balance of a non-customer account (supplier, cash, bank …) with this PC's unsent entries; null if unknown. */
export async function accountBalance(account: string | number): Promise<number | null> {
    const snap = await getSnapshot();
    const row = snap?.accounts?.[String(account)];
    if (!row) return null;
    const id = Number(account), sup = row[1] === 1;
    let bal = Number(row[0] || 0);
    for (const e of await unseen()) {
        for (const d of e.debits || []) if (d.account === id) bal += sup ? -d.amount : d.amount;
        for (const c of e.credits || []) if (c.account === id) bal += sup ? c.amount : -c.amount;
        if (e.owed_to && e.owed_to.account === id) bal += sup ? e.owed_to.amount : -e.owed_to.amount;
    }
    return money(bal);
}

const lc = (s: any) => String(s || '').toLowerCase();
function rank(q: string, name: string, pid: string) {
    const n = lc(name), Q = lc(q);
    if (n.startsWith(Q) || lc(pid).startsWith(Q)) return 0;
    if (n.split(/\s+/).some((w) => w.startsWith(Q))) return 1;
    return 2;
}

/* ───────────── GET answers ───────────── */

export async function answer(path: string, params: Record<string, any>): Promise<{ data: any } | null> {
    const P = path.replace(/^\//, '').replace(/\?.*$/, '');
    const snap = await getSnapshot();

    if (P === 'v1/sales/orders/next_invoice_no/') return { data: { invoice_no: await peekNumber('sale') } };
    if (P === 'v1/sales/vouchers/next_voucher_no/') return { data: { voucher_no: await peekNumber('receipt') } };
    if (P === 'v1/sales/trade-purchases/next_no/') return { data: { purchase_no: await peekNumber('purchase') } };

    const inv = P.match(/^v1\/sales\/orders\/(off-[^/]+)\/trade_invoice\/$/);
    if (inv) {
        const all = [...await idbAll<Entry>('queue'), ...await idbAll<Entry>('sent')];
        for (const e of all) for (const p of e.print || []) if (p.id === inv[1]) {
            // `bill`: every invoice of the bill — printed as one (as the server sends it).
            const parts = e.print || [];
            return { data: { ...p.data, bill: parts.length > 1 ? parts.map((x) => x.data) : [] } };
        }
        return null;
    }
    if (!snap) return null;

    if (P === 'v1/products/items/sale_lookup/') {
        const prods = await adjustedProducts();
        const code = lc(params.code).trim(), q = lc(params.q).trim();
        if (code) return { data: prods.filter((p) => lc(p.code) === code || (p.barcode && lc(p.barcode) === code)).slice(0, 50) };
        if (q) return {
            data: prods.filter((p) => lc(p.name).includes(q) || lc(p.code).includes(q))
                .sort((a, b) => rank(q, a.name, a.code) - rank(q, b.name, b.code) || lc(a.name).localeCompare(lc(b.name))).slice(0, 50),
        };
        return { data: [] };
    }
    if (P === 'v1/products/items/stock_list/') {
        let prods = await adjustedProducts();
        const company = String(params.company || '').trim(), q = lc(params.q).trim(), barcode = lc(params.barcode).trim();
        if (company) prods = prods.filter((p) => p.company_id === company);
        if (q) prods = prods.filter((p) => lc(p.name).includes(q) || lc(p.code).includes(q));
        if (barcode) prods = prods.filter((p) => lc(p.barcode) === barcode || lc(p.code) === barcode);
        const rows: any[] = [];
        for (const p of prods) {
            const base = { product_id: p.id, pid: p.code, category: p.category, name: p.name, barcode: p.barcode, pack: p.packing, company: p.company };
            if (p.batches.length) for (const b of p.batches) rows.push({ ...base, batch_id: b.id, expiry_date: b.expiry_date, qty: b.quantity, tp: b.selling_price || p.selling_price || 0, retail: b.retail_price || p.retail_price || 0 });
            else rows.push({ ...base, batch_id: '', expiry_date: null, qty: Math.max(0, p.stock), tp: p.selling_price || 0, retail: p.retail_price || 0 });
        }
        rows.sort((a, b) => lc(a.name).localeCompare(lc(b.name)) || (a.expiry_date === null ? 1 : 0) - (b.expiry_date === null ? 1 : 0) || String(a.expiry_date || '').localeCompare(String(b.expiry_date || '')));
        if (q) rows.sort((a, b) => rank(q, a.name, a.pid) - rank(q, b.name, b.pid));
        return { data: rows };
    }
    if (P === 'v1/sales/orders/customer_balance/' && params.customer) {
        return { data: { previous_balance: await customerBalance(params.customer), due_date: null } };
    }
    if (P === 'v1/sales/trade-dues/late-bills/' && params.customer) {
        return { data: { balance: await customerBalance(params.customer), late_count: 0, late_amount: 0, opening: 0, oldest_days: 0, bills: [] } };
    }
    if (P === 'v1/sales/vouchers/balance/' && params.account) {
        const cid = Object.keys(snap.customers).find((k) => String(snap.customers[k].account) === String(params.account));
        if (cid) return { data: { balance: await customerBalance(cid) } };
        const b = await accountBalance(params.account);
        if (b !== null) return { data: { balance: b } };
    }
    return null;
}

/* ───────────── offline entries ───────────── */

export class NeedsConfirm extends Error {
    constructor(public code: 'below_cost' | 'over_limit', msg: string) { super(msg); }
}
const fmt0 = (v: number) => Math.round(v).toLocaleString('en-US');

/** Split `total` cents over `weights` like the server's share(): the parts add up exactly. */
function share(totalC: number, weights: number[]): number[] {
    const s = weights.reduce((a, b) => a + b, 0);
    if (!weights.length) return [];
    if (s <= 0) return [totalC, ...weights.slice(1).map(() => 0)];
    const parts = weights.slice(0, -1).map((w) => Math.round(totalC * w / s));
    parts.push(totalC - parts.reduce((a, b) => a + b, 0));
    return parts;
}

const userName = () => {
    try { return JSON.parse(sessionStorage.getItem('cosmetic_distro_user') || 'null')?.username || ''; } catch { return ''; }
};

/** A Sale Invoice bill (the body the screen posts to trade_split) as an offline entry. */
export async function buildSale(ref: string, body: any): Promise<{ entry: Entry; response: any }> {
    const snap = await getSnapshot();
    if (!snap) throw new Error('This PC has no offline data yet — open Offline Setup and download it while online.');
    const prods = await adjustedProducts();
    const byId: Record<string, any> = Object.fromEntries(prods.map((p) => [p.id, p]));
    const items: any[] = body.items || [];
    if (!items.length) throw new Error('Add at least one product.');
    for (const i of items) if (!byId[String(i.id)]) throw new Error('A product on this bill is not in the offline data (added after the last download).');

    // Same checks the server makes; the screen asks and sends again with allow_*.
    if (!body.allow_below_cost) {
        const low = items.filter((i) => {
            const p = byId[String(i.id)], q = Number(i.quantity || 0), cost = Number(p.cost_price || 0);
            return q > 0 && cost > 0 && (Number(i.price || 0) * q - Number(i.discount || 0)) / q + 0.005 < cost;
        });
        if (low.length) throw new NeedsConfirm('below_cost', `${low.length} item(s) are sold below the purchase rate (a loss): ${low.slice(0, 6).map((i) => byId[String(i.id)].name).join('; ')}. Save anyway?`);
    }

    // One invoice per company, in the order the companies first appear (as the server does).
    const groups: { key: string; name: string; items: any[] }[] = [];
    for (const i of items) {
        const p = byId[String(i.id)];
        const key = p.company_id || '';
        let g = groups.find((x) => x.key === key);
        if (!g) { g = { key, name: p.company || '', items: [] }; groups.push(g); }
        g.items.push(i);
    }
    const netsC = groups.map((g) => g.items.reduce((a, i) => a + cents(Number(i.price || 0) * Number(i.quantity || 0)) - cents(i.discount), 0));
    const totalC = netsC.reduce((a, b) => a + b, 0);
    const cashC = cents(body.paid), cardC = cents(body.card);
    if (cashC < 0 || cardC < 0) throw new Error('Amounts cannot be negative.');
    if (cashC + cardC > totalC + 0.5) throw new Error('Paid Cash and Paid by Card are more than the Net Amount.');

    if (!body.allow_over_limit && body.customer) {
        const c = snap.customers[String(body.customer)];
        const limit = Number(c?.credit_limit || 0);
        if (limit > 0) {
            const now = await customerBalance(body.customer);
            const after = now + fromCents(totalC - cashC - cardC);
            if (after > limit + 0.005) throw new NeedsConfirm('over_limit', `This bill takes the customer over the credit limit: limit ${fmt0(limit)}, balance now ${fmt0(now)}, after this bill ${fmt0(after)} (${fmt0(after - limit)} over). Save anyway?`);
        }
    }

    const pays = share(cashC + cardC, netsC);
    let cashes = share(cashC, netsC).map((c, i) => Math.min(c, pays[i]));
    cashes[cashes.length - 1] += cashC - cashes.reduce((a, b) => a + b, 0);
    const cards = pays.map((p, i) => p - cashes[i]);

    const saleDate = body.sale_date || new Date().toISOString().slice(0, 10);
    const numbers = await takeNumbers('sale', groups.length, saleDate);
    const madeAt = new Date().toISOString();
    const billRef = groups.length > 1 ? numbers[0] : '';
    const cust = snap.customers[String(body.customer)];
    const staff = snap.staff[String(body.staff)] || null;
    const parts = groups.length > 1 ? groups.map((g, i) => ({ id: `off-${ref}-${i}`, invoice_no: numbers[i], company: g.name })) : [];

    let prevC = cents(body.prev_balance);
    const invoices: any[] = [], print: Entry['print'] = [], stock: Entry['stock'] = [];
    groups.forEach((g, gi) => {
        const lines = g.items.map((i) => {
            const p = byId[String(i.id)];
            const b = (p.batches || []).find((x: any) => x.id === i.batch_id) || (snap.products.find((x) => x.id === p.id)?.batches || []).find((x: any) => x.id === i.batch_id);
            const qty = Number(i.quantity || 0), bonus = Number(i.bonus_quantity || 0);
            const grossC = cents(Number(i.price || 0) * qty), discC = cents(i.discount), shelfC = cents(i.shelf_discount);
            stock.push({ product: p.id, batch: i.batch_id || '', units: qty + bonus });
            return {
                pid: p.code, name: p.name, expiry_date: b?.expiry_date || null, unit: i.sale_unit || 'PIECE',
                packing: p.packing, carton: p.carton || 0, qty, bonus, tp: Number(i.price || 0),
                retail: Number(b?.retail_price || p.retail_price || 0),
                gross: fromCents(grossC), special: fromCents(discC - shelfC), shelf: fromCents(shelfC), net: fromCents(grossC - discC),
                special_pct: grossC ? Math.round((discC - shelfC) / grossC * 10000) / 100 : 0,
                shelf_pct: grossC ? Math.round(shelfC / grossC * 10000) / 100 : 0,
            };
        });
        const netC = netsC[gi], c = cashes[gi], k = cards[gi];
        const id = `off-${ref}-${gi}`;
        invoices.push({ id, tracking_id: numbers[gi], company: g.name, net: fromCents(netC).toFixed(2), cash: fromCents(c).toFixed(2), card: fromCents(k).toFixed(2) });
        const sum = (f: string) => lines.reduce((a: number, l: any) => a + cents(l[f]), 0);
        print.push({
            id, invoice_no: numbers[gi], data: {
                offline: true, company: g.name, seller: String(body.seller_name || '').trim(), buyer: String(body.buyer_name || '').trim(),
                bill_ref: billRef, parts, id, invoice_no: numbers[gi], date: saleDate, time: madeAt,
                staff: staff?.name || '', staff_cell: staff?.cell || '',
                region: cust?.region === 'SKD' ? { code: 'SKD', name: 'Skardu' } : { code: 'GLT', name: 'Gilgit' },
                profile: snap.profile || {},
                customer: {
                    acc_id: cust?.acc_id || '', contact: cust?.contact || '', name: cust?.name || body.customer_name || '',
                    address: cust?.address || (body.shipping_address !== '-' ? body.shipping_address || '' : ''),
                    area: cust?.area || '', phone: cust?.phone || (body.phone_number !== 'N/A' ? body.phone_number || '' : ''),
                },
                lines,
                totals: {
                    pieces: lines.reduce((a: number, l: any) => a + l.qty, 0), bonus: lines.reduce((a: number, l: any) => a + l.bonus, 0),
                    gross: fromCents(sum('gross')), special: fromCents(sum('special')), shelf: fromCents(sum('shelf')), bill_disc: 0,
                    net: fromCents(netC), prev_balance: fromCents(prevC), total: fromCents(prevC + netC),
                    paid: fromCents(c + k), card_paid: fromCents(k), balance: fromCents(prevC + netC - c - k),
                },
            },
        });
        prevC = prevC + netC - c - k;
    });

    const numbersMap: Record<string, string> = Object.fromEntries(groups.map((g, i) => [g.key, numbers[i]]));
    const bill = { ...body };
    const entry: Entry = {
        client_ref: ref, kind: 'sale', numbers, made_at: madeAt, user: userName(),
        payload: { bill, numbers: numbersMap, made_at: madeAt },
        summary: `${numbers.join(', ')} · ${cust?.name || body.customer_name || ''} · Rs ${fmt0(fromCents(totalC))}`,
        customer: String(body.customer || ''), owed: fromCents(totalC - cashC - cardC), stock, print, status: 'waiting',
    };
    return { entry, response: { bill_ref: billRef, invoices, offline: true } };
}

/** A Receipt Voucher (the body the screen posts to vouchers/) as an offline entry. */
export async function buildReceipt(ref: string, body: any): Promise<{ entry: Entry; response: any }> {
    if (!getDevice()) throw new Error('This PC is not set up for offline work.');
    const lines: any[] = (body.lines || []).filter((l: any) => Number(l.amount) > 0);
    if (!body.receipt_as) throw new Error('Choose the account the money is received in (Receipt as).');
    if (!lines.length) throw new Error('Add at least one Receipt From account with an amount.');
    const date = body.date || new Date().toISOString().slice(0, 10);
    const [no] = await takeNumbers('receipt', 1, date);
    const totalC = lines.reduce((a, l) => a + cents(l.amount), 0);
    const pending = body.chq_status === 'pending';
    const snap = await getSnapshot();
    const names = lines.map((l) => Object.values(snap?.customers || {}).find((c) => c.account === Number(l.account))?.name).filter(Boolean);
    const entry: Entry = {
        client_ref: ref, kind: 'receipt', numbers: [no], made_at: new Date().toISOString(), user: userName(),
        payload: { body },
        summary: `${no} · ${names.join(', ') || 'Receipt'} · Rs ${fmt0(fromCents(totalC))}${pending ? ' (cheque pending)' : ''}`,
        credits: pending ? [] : lines.map((l) => ({ account: Number(l.account), amount: money(l.amount) })),
        debits: pending ? [] : [{ account: Number(body.receipt_as), amount: fromCents(totalC) }],
        status: 'waiting',
    };
    return { entry, response: { id: `off-${ref}`, voucher_no: no, total: fromCents(totalC).toFixed(2), chq_status: body.chq_status || '', offline: true } };
}

/* ── purchase / payment ── */

async function accountName(id: any): Promise<string> {
    // Any saved copy of the Chart of Account list (a plain list or a page of results).
    const kept = await idbPrefix<{ data: any }>('cache', 'v1/company/ledger-accounts/').catch(() => []);
    for (const [, v] of kept) {
        let d: any = v?.data;
        if (typeof d === 'string') { try { d = JSON.parse(d); } catch { d = null; } }   // kept as the raw answer text
        const rows: any[] = Array.isArray(d) ? d : Array.isArray(d?.results) ? d.results : [];
        const a = rows.find((x: any) => String(x.id) === String(id));
        if (a) return a.name || '';
    }
    return '';
}

/** A Purchase (the body the screen posts to trade-purchases/) as an offline entry. */
export async function buildPurchase(ref: string, body: any): Promise<{ entry: Entry; response: any }> {
    const snap = await getSnapshot();
    if (!snap) throw new Error('This PC has no offline data yet — open Offline Setup and download it while online.');
    if (!body.supplier) throw new Error('Find the supplier first.');
    const byId: Record<string, any> = Object.fromEntries(snap.products.map((p) => [p.id, p]));
    const lines: any[] = body.lines || [];
    if (!lines.length) throw new Error('Add at least one product.');
    for (const l of lines) {
        const p = byId[String(l.product)];
        if (!p) throw new Error('A product on this purchase is not in the offline data (added after the last download).');
        const qty = Number(l.qty || 0), bonus = Number(l.bonus || 0), pur = Number(l.pur_rate || 0);
        if (qty <= 0 && bonus <= 0) throw new Error(`Enter a quantity for ${p.name}.`);
        if (qty > 0 && pur <= 0) throw new Error(`Enter the purchase rate for ${p.name}.`);
    }
    const date = String(body.date || new Date().toISOString().slice(0, 10)).slice(0, 10);
    // One purchase per company, in the order the companies first appear (as the server does).
    const groups: { key: string; name: string; idx: number[] }[] = [];
    lines.forEach((l, i) => {
        const p = byId[String(l.product)];
        const key = p.company_id || '';
        let g = groups.find((x) => x.key === key);
        if (!g) { g = { key, name: p.company || '', idx: [] }; groups.push(g); }
        g.idx.push(i);
    });
    const amtsC = groups.map((g) => g.idx.reduce((a, i) => a + cents(Number(lines[i].pur_rate || 0) * Number(lines[i].qty || 0)), 0));
    const addC = cents(body.freight) + cents(body.fare) + cents(body.goods) + cents(body.tax) - cents(body.extra_disc);
    const netC = amtsC.reduce((a, b) => a + b, 0) + addC;
    if (netC < 0) throw new Error('Extra Disc is more than the purchase amount.');
    if (cents(body.paid) > netC) throw new Error('Paid Cash is more than the Net Amount.');
    if (cents(body.paid) + cents(body.card) > netC) throw new Error('Paid Cash and Paid by Card are more than the Net Amount.');
    const addShare = share(addC, amtsC), paidShare = share(cents(body.paid), amtsC), cardShare = share(cents(body.card), amtsC);
    const numbers = await takeNumbers('purchase', groups.length, date);
    const purchases = groups.map((g, i) => {
        const n = amtsC[i] + addShare[i];
        return { id: `off-${ref}-${i}`, purchase_no: numbers[i], voucher_no: '', company: g.name, net: fromCents(n).toFixed(2),
            paid: fromCents(Math.min(paidShare[i], n)).toFixed(2), card: fromCents(cardShare[i]).toFixed(2), card_tax: '0.00' };
    });
    const added = lines.map((l, i) => {
        const p = byId[String(l.product)];
        return { product: p.id, batch: `offb-${ref}-${i}`, units: Number(l.qty || 0) + Number(l.bonus || 0),
            expiry_date: l.expiry_date ? String(l.expiry_date).slice(0, 10) : null, cost_price: Number(l.pur_rate || 0),
            selling_price: Number(l.sale_rate || 0) || Number(p.selling_price || 0), retail_price: Number(l.retail_rate || 0) || Number(p.retail_price || 0) };
    });
    const sup = await accountName(body.supplier);
    const entry: Entry = {
        client_ref: ref, kind: 'purchase', numbers, made_at: new Date().toISOString(), user: userName(),
        payload: { body, numbers: Object.fromEntries(groups.map((g, i) => [g.key, numbers[i]])) },
        summary: `${numbers.join(', ')} · ${sup || 'Supplier'} · Rs ${fmt0(fromCents(netC))}`,
        added, status: 'waiting',
        owed_to: { account: Number(body.supplier), amount: fromCents(Math.max(0, netC - cents(body.paid) - cents(body.card))) },
    };
    return { entry, response: { ...purchases[0], net: fromCents(netC).toFixed(2), bill_ref: groups.length > 1 ? numbers[0] : '', purchases, offline: true } };
}

/** A Payment Voucher (vtype payment) as an offline entry — numbered from the voucher series, like receipts. */
export async function buildPayment(ref: string, body: any): Promise<{ entry: Entry; response: any }> {
    if (!getDevice()) throw new Error('This PC is not set up for offline work.');
    const amt = money(body.amount);
    if (!body.pay_to || !body.pay_from) throw new Error('Choose Payment to and Payment from.');
    if (String(body.pay_to) === String(body.pay_from)) throw new Error('Payment to and Payment from cannot be the same account.');
    if (amt <= 0) throw new Error('Enter the amount.');
    const date = body.date || new Date().toISOString().slice(0, 10);
    const [no] = await takeNumbers('receipt', 1, date);
    const to = await accountName(body.pay_to);
    const entry: Entry = {
        client_ref: ref, kind: 'payment', numbers: [no], made_at: new Date().toISOString(), user: userName(),
        payload: { body: { ...body, vtype: 'payment' } },
        summary: `${no} · Paid to ${to || 'account'} · Rs ${fmt0(amt)}`,
        debits: [{ account: Number(body.pay_to), amount: amt }],
        credits: [{ account: Number(body.pay_from), amount: amt }],
        status: 'waiting',
    };
    return { entry, response: { id: `off-${ref}`, voucher_no: no, total: amt.toFixed(2), offline: true } };
}
