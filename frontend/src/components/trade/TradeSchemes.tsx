"use client";

/*
 * Trade 1.0 — Schemes & Discounts.
 *
 * Three kinds of offer:
 *   Bonus      buy N, get M free (e.g. 12 + 1) on a product, a company or a category;
 *   Discount   a % off on a product / company / category (optionally from a minimum quantity);
 *   Bill slab  a % off the whole bill once it reaches an amount.
 * Each can be limited to one customer class and to a date range. The Sale Invoice
 * fills the bonus / discount by itself when a matching product is added.
 */

import { useEffect, useMemo, useState } from 'react';
import { Loader2 } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '@/lib/axios';
import { ConfirmBox, FIELD, EDIT, ACTION_BTN, COA_SELECT, closeTradeWindow } from '@/components/trade/TradeSaleInvoice';
import { useCompanies } from '@/components/trade/useCompanies';
import TradeWinShell, { Grid, dmy, errText, CUSTOMER_CLASSES } from '@/components/trade/TradeWinShell';

type Scheme = {
    id: number; name: string; kind: 'bonus' | 'discount' | 'slab'; on: string; offer: string;
    product: string | null; product_name: string; product_code: string; company: string | null; category: string | null;
    customer_class: string; buy_qty: number; free_qty: number; disc_pct: string; min_qty: number; min_amount: string;
    date_from: string | null; date_to: string | null; active: boolean;
};
type Prod = { id: string; pid: string; name: string; company: string };
type Scope = 'product' | 'company' | 'category' | 'all';

const IN = `${EDIT} h-8 w-full !text-[13px] !font-normal`;
const SEL = `${COA_SELECT} h-8 w-full !text-[13px] !font-normal`;
const lbl = 'whitespace-nowrap text-[13.5px] text-[#1b1f4b]';
const EMPTY = {
    id: 0, kind: 'bonus' as Scheme['kind'], name: '', scope: 'product' as Scope, product: null as Prod | null, company: '', category: '',
    buy: '12', free: '1', disc: '', minQty: '', minAmount: '', cls: '', from: '', to: '', active: true,
};

export default function TradeSchemes() {
    const [ask, setAsk] = useState<null | { msg: string; yes: () => void }>(null);
    const companies = useCompanies();
    const [categories, setCategories] = useState<{ id: string; name: string }[]>([]);
    const [products, setProducts] = useState<Prod[]>([]);
    const [list, setList] = useState<Scheme[] | null>(null);
    const [f, setF] = useState(EMPTY);
    const [q, setQ] = useState('');
    const [saving, setSaving] = useState(false);
    const set = (patch: Partial<typeof EMPTY>) => setF((x) => ({ ...x, ...patch }));

    const load = () => api.get('v1/sales/trade-schemes/').then(({ data }) => setList(data)).catch(() => setList([]));
    useEffect(() => {
        load();
        api.get('v1/products/items/trade_list/').then(({ data }) => setProducts((data || []).map((p: any) => ({ id: p.id, pid: p.pid, name: p.name, company: p.company }))))
            .catch(() => setProducts([]));
        (async () => {
            const all: any[] = [];
            try {
                for (let page = 1; page <= 20; page++) {
                    const { data } = await api.get('v1/products/categories/', { params: { page, page_size: 100 } });
                    if (Array.isArray(data)) { all.push(...data); break; }
                    all.push(...(data.results || []));
                    if (!data.next) break;
                }
            } catch { /* empty list */ }
            setCategories(all.map((c) => ({ id: String(c.id), name: String(c.name) })).sort((a, b) => a.name.localeCompare(b.name)));
        })();
    }, []);

    const matches = useMemo(() => {
        const s = q.trim().toLowerCase();
        if (!s || (f.product && q === `${f.product.pid} ${f.product.name}`)) return [];
        return products.filter((p) => p.pid.toLowerCase() === s || p.name.toLowerCase().includes(s) || p.pid.toLowerCase().startsWith(s)).slice(0, 8);
    }, [q, products, f.product]);

    const edit = (s: Scheme) => {
        const prod = s.product ? (products.find((p) => p.id === s.product) || { id: s.product, pid: s.product_code, name: s.product_name, company: '' }) : null;
        setF({
            id: s.id, kind: s.kind, name: s.name, scope: s.product ? 'product' : s.company ? 'company' : s.category ? 'category' : 'all',
            product: prod, company: s.company || '', category: s.category || '',
            buy: String(s.buy_qty || ''), free: String(s.free_qty || ''), disc: s.disc_pct === '0' ? '' : s.disc_pct,
            minQty: s.min_qty ? String(s.min_qty) : '', minAmount: s.min_amount === '0' ? '' : s.min_amount,
            cls: s.customer_class, from: s.date_from || '', to: s.date_to || '', active: s.active,
        });
        setQ(prod ? `${prod.pid} ${prod.name}` : '');
    };
    const fresh = () => { setF(EMPTY); setQ(''); };

    const save = async () => {
        if (saving) return;
        if (f.kind !== 'slab' && f.scope === 'product' && !f.product) { toast.error('Pick the product.'); return; }
        if (f.kind !== 'slab' && f.scope === 'company' && !f.company) { toast.error('Pick the company.'); return; }
        if (f.kind !== 'slab' && f.scope === 'category' && !f.category) { toast.error('Pick the category.'); return; }
        const body = {
            kind: f.kind, name: f.name, customer_class: f.cls, active: f.active, date_from: f.from || null, date_to: f.to || null,
            product: f.kind !== 'slab' && f.scope === 'product' ? f.product?.id : null,
            company: f.kind !== 'slab' && f.scope === 'company' ? f.company : null,
            category: f.kind !== 'slab' && f.scope === 'category' ? f.category : null,
            buy_qty: f.buy, free_qty: f.free, disc_pct: f.disc, min_qty: f.minQty, min_amount: f.minAmount,
        };
        setSaving(true);
        try {
            if (f.id) await api.patch(`v1/sales/trade-schemes/${f.id}/`, body);
            else await api.post('v1/sales/trade-schemes/', body);
            toast.success(f.id ? 'Scheme updated.' : 'Scheme saved.');
            fresh(); load();
        } catch (err) { toast.error(errText(err), { duration: 7000 }); } finally { setSaving(false); }
    };
    const remove = () => f.id && setAsk({
        msg: 'Delete this scheme? Invoices already made keep their bonus / discount.',
        yes: async () => {
            try { await api.delete(`v1/sales/trade-schemes/${f.id}/`); toast.success('Scheme deleted.'); fresh(); load(); }
            catch (err) { toast.error(errText(err, 'Could not delete.')); }
        },
    });

    const running = (s: Scheme) => {
        const t = new Date().toISOString().slice(0, 10);
        if (!s.active) return 'Off';
        if (s.date_from && s.date_from > t) return 'Starts ' + dmy(s.date_from);
        if (s.date_to && s.date_to < t) return 'Ended';
        return 'Running';
    };
    const selIdx = list ? list.findIndex((s) => s.id === f.id) : -1;

    return (
        <TradeWinShell title="Schemes & Discounts" width={1120} height={680}>
            <fieldset className="shrink-0 rounded-md border border-[#9da1d8] bg-white/40 px-5 pb-4 pt-0">
                <legend className="px-1 text-[19px] font-semibold text-[#1f2bd6]">{f.id ? 'Edit Scheme' : 'New Scheme'}</legend>
                <div className="grid grid-cols-[120px_minmax(0,1fr)_120px_minmax(0,1fr)] items-center gap-x-4 gap-y-2.5">
                    <span className={lbl}>Scheme Type</span>
                    <div className="flex gap-1">
                        {([['bonus', 'Bonus (12 + 1)'], ['discount', 'Discount %'], ['slab', 'Bill Slab']] as const).map(([k, t]) => (
                            <button key={k} type="button" onClick={() => set({ kind: k })}
                                className={`h-8 flex-1 rounded border text-[12.5px] ${f.kind === k ? 'border-[#3b3f8f] bg-[#3b3f8f] text-white' : 'border-slate-400 bg-white hover:bg-indigo-50'}`}>{t}</button>
                        ))}
                    </div>
                    <span className={lbl}>Name <span className="text-slate-400">(optional)</span></span>
                    <input value={f.name} maxLength={120} onChange={(e) => set({ name: e.target.value })} placeholder="e.g. Eid offer" className={IN} />

                    {f.kind !== 'slab' && <>
                        <span className={lbl}>Applies to</span>
                        <div className="flex gap-3 text-[13px]">
                            {([['product', 'One product'], ['company', 'A company'], ['category', 'A category'], ['all', 'All products']] as const).map(([k, t]) => (
                                <label key={k} className="flex items-center gap-1.5"><input type="radio" checked={f.scope === k} onChange={() => set({ scope: k })} className="accent-[#3b3f8f]" />{t}</label>
                            ))}
                        </div>
                        <span className={lbl}>{f.scope === 'product' ? 'Product' : f.scope === 'company' ? 'Company' : f.scope === 'category' ? 'Category' : ''}</span>
                        <div className="relative">
                            {f.scope === 'product' && <>
                                <input value={q} onChange={(e) => { setQ(e.target.value); set({ product: null }); }} placeholder="Type PID or name" className={IN} />
                                {matches.length > 0 && (
                                    <div className="absolute left-0 right-0 top-9 z-20 max-h-56 overflow-auto rounded border border-slate-400 bg-white shadow-lg">
                                        {matches.map((p) => (
                                            <button key={p.id} type="button" onClick={() => { set({ product: p }); setQ(`${p.pid} ${p.name}`); }}
                                                className="flex w-full gap-2 px-2 py-1 text-left text-[12.5px] hover:bg-indigo-50">
                                                <span className="w-14 shrink-0 font-mono text-slate-500">{p.pid}</span><span className="flex-1 truncate">{p.name}</span>
                                                <span className="truncate text-slate-400">{p.company}</span>
                                            </button>
                                        ))}
                                    </div>
                                )}
                            </>}
                            {f.scope === 'company' && (
                                <select value={f.company} onChange={(e) => set({ company: e.target.value })} className={SEL}>
                                    <option value="">Select company</option>
                                    {companies.map((c) => <option key={c.id} value={String(c.id)}>{c.name}</option>)}
                                </select>
                            )}
                            {f.scope === 'category' && (
                                <select value={f.category} onChange={(e) => set({ category: e.target.value })} className={SEL}>
                                    <option value="">Select category</option>
                                    {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                                </select>
                            )}
                        </div>
                    </>}

                    {f.kind === 'bonus' && <>
                        <span className={lbl}>Buy (pcs)</span>
                        <input value={f.buy} onChange={(e) => set({ buy: e.target.value.replace(/\D/g, '') })} className={`${IN} max-w-[120px] text-right`} />
                        <span className={lbl}>Free (pcs)</span>
                        <input value={f.free} onChange={(e) => set({ free: e.target.value.replace(/\D/g, '') })} className={`${IN} max-w-[120px] text-right`} />
                    </>}
                    {f.kind === 'discount' && <>
                        <span className={lbl}>Discount %</span>
                        <input value={f.disc} onChange={(e) => set({ disc: e.target.value.replace(/[^\d.]/g, '') })} className={`${IN} max-w-[120px] text-right`} />
                        <span className={lbl}>From qty <span className="text-slate-400">(optional)</span></span>
                        <input value={f.minQty} onChange={(e) => set({ minQty: e.target.value.replace(/\D/g, '') })} placeholder="any qty" className={`${IN} max-w-[120px] text-right`} />
                    </>}
                    {f.kind === 'slab' && <>
                        <span className={lbl}>Bill from (Rs)</span>
                        <input value={f.minAmount} onChange={(e) => set({ minAmount: e.target.value.replace(/[^\d.]/g, '') })} placeholder="e.g. 50000" className={`${IN} max-w-[160px] text-right`} />
                        <span className={lbl}>Discount %</span>
                        <input value={f.disc} onChange={(e) => set({ disc: e.target.value.replace(/[^\d.]/g, '') })} className={`${IN} max-w-[120px] text-right`} />
                    </>}

                    <span className={lbl}>Customer Class</span>
                    <select value={f.cls} onChange={(e) => set({ cls: e.target.value })} className={`${SEL} max-w-[260px]`}>
                        <option value="">All customers</option>
                        {CUSTOMER_CLASSES.map((c) => <option key={c} value={c}>{c} only</option>)}
                    </select>
                    <span className={lbl}>Dates <span className="text-slate-400">(optional)</span></span>
                    <div className="flex items-center gap-2 text-[13px]">
                        <input type="date" value={f.from} onChange={(e) => set({ from: e.target.value })} className={IN} />
                        <span>to</span>
                        <input type="date" value={f.to} onChange={(e) => set({ to: e.target.value })} className={IN} />
                    </div>
                    <span />
                    <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" checked={f.active} onChange={(e) => set({ active: e.target.checked })} className="h-4 w-4 accent-[#3b3f8f]" />Active</label>
                    <span />
                    <div className="flex justify-end gap-2">
                        <button type="button" onClick={save} disabled={saving} className={ACTION_BTN}>
                            {saving ? <Loader2 size={14} className="animate-spin" /> : f.id ? 'Update' : <><span className="underline">S</span>ave</>}
                        </button>
                        {f.id > 0 && <button type="button" onClick={remove} className={ACTION_BTN}>Delete</button>}
                        <button type="button" onClick={fresh} className={ACTION_BTN}><span className="underline">N</span>ew</button>
                    </div>
                </div>
            </fieldset>

            <Grid head={['Name', 'Applies to', 'Offer', 'Customers', 'From', 'To', 'Status']} widths={[15, 27, 22, 10, 8, 8, 10]}
                empty={list === null ? 'Loading…' : 'No schemes yet. Fill the form above and press Save.'}
                selected={selIdx} onRow={(i) => list && edit(list[i])}
                rows={(list || []).map((s) => [s.name || '—', s.on, s.offer, s.customer_class || 'All', dmy(s.date_from), dmy(s.date_to), running(s)])} />

            <div className="flex shrink-0 items-center justify-between">
                <span className={`${FIELD} !border-0 !bg-transparent text-[12px] !font-normal text-slate-600`}>Click a scheme to edit it. The Sale Invoice fills bonus / discount by itself; the user can still change it.</span>
                <button type="button" onClick={() => setAsk({ msg: 'Do you want to Close the Form ?', yes: closeTradeWindow })} className={ACTION_BTN}><span className="underline">C</span>lose</button>
            </div>
            {ask && <ConfirmBox msg={ask.msg} onNo={() => setAsk(null)} onYes={() => { const fn = ask.yes; setAsk(null); fn(); }} />}
        </TradeWinShell>
    );
}
