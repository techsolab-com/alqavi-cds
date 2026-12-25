"use client";

/*
 * Trade 1.0 — Business Position › Booker Sale & Profit.
 *
 * Each booker's sale, profit before expenses and profit after expenses, day by day.
 * Expenses are booked for the whole business, so there are two ways to see a
 * booker's part of them (both add up to the same total):
 *   Shared by sale     — each day's expenses split by the bookers' part of the period's sale
 *   In booker's name   — only the vouchers entered with that booker's name on them
 *
 * Print opens the options: which bookers, which columns, summary and / or day by
 * day; what is shown there is exactly what prints (half A4 pages) or goes to PDF.
 */
import { Fragment, useMemo, useState } from 'react';
import { Printer, X } from 'lucide-react';
import PagedReport, { type PSection } from '@/components/trade/PagedReport';
import { Words } from '@/lib/amountWords';

// sale, profit before expenses, cartons, bills, expense shared by sale, expense in his name
type Cell = [number, number, number, number, number, number];
export type Sale = { from: string; to: string; company: string; bookers: { id: string; name: string }[]; days: { date: string; by: Record<string, Cell>; total: Cell }[];
    totals: Record<string, Cell>; grand: Cell; unshared?: number };
type Basis = 'shared' | 'own';

const n0 = (v: number) => (Math.round(v || 0) || 0).toLocaleString('en-US');
const dmy = (iso: string) => iso.slice(0, 10).split('-').reverse().join('-');
const pct = (a: number, b: number) => (b ? (a / b) * 100 : 0);
const expOf = (v: Cell, b: Basis) => (b === 'shared' ? v[4] : v[5]) || 0;
const after = (v: Cell, b: Basis) => v[1] - expOf(v, b);
const some = (v: Cell | undefined, b: Basis) => !!v && !!(v[0] || v[1] || v[2] || v[3] || expOf(v, b));
const CARD = 'rounded-2xl border border-slate-200/80 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.06),0_8px_24px_-12px_rgba(43,47,143,0.18)]';
const COLORS = ['#2B2F8F', '#0e7490', '#7c3aed', '#be185d', '#b45309', '#15803d', '#1d4ed8', '#9f1239'];
const initials = (s: string) => s.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';
const BASIS: { v: Basis; label: string; tip: string }[] = [
    { v: 'shared', label: 'Shared by sale', tip: "All expenses of the business, split among the bookers by their part of the sale" },
    { v: 'own', label: "In booker's name", tip: "Only the expense vouchers entered with that booker's name" },
];

function BasisPick({ value, onChange }: { value: Basis; onChange: (b: Basis) => void }) {
    return (
        <span className="flex items-center gap-1.5 text-[12.5px] font-bold text-slate-600">Expenses
            <span className="flex overflow-hidden rounded-lg border border-slate-300">
                {BASIS.map((b) => (
                    <button key={b.v} type="button" title={b.tip} aria-pressed={value === b.v} onClick={() => onChange(b.v)}
                        className={`h-7 px-2.5 text-[12px] font-bold ${value === b.v ? 'bg-[#2B2F8F] text-white' : 'bg-white text-slate-600 hover:bg-slate-50'}`}>{b.label}</button>
                ))}
            </span>
        </span>
    );
}

export default function BookerSale({ s, printing, setPrinting }: { s: Sale; printing: boolean; setPrinting: (on: boolean) => void }) {
    const [hide, setHide] = useState(false);
    const [words, setWords] = useState(true);
    const [basis, setBasis] = useState<Basis>('shared');
    const [only, setOnly] = useState<string | null>(null);   // printed from one booker's card
    const bookers = s.bookers.filter((b) => some(s.totals[b.id], basis));
    const cols = hide ? 2 : 4;
    const g = s.grand;
    // The colour sits on an inner block: the Trade look makes every cell take its row's colour.
    const money = (v: number, tone: string, x = '') => (
        <td className={`px-2 py-1.5 text-right align-top tabular-nums ${x}`}>
            <div className={tone}>{n0(v)}{words && Math.round(v) !== 0 && <Words v={v} className="ml-auto w-[112px] !text-[9px]" />}</div>
        </td>
    );
    const cell = (v: Cell | undefined, x = '') => {
        const b = `border-b border-slate-200 ${x}`;
        if (!some(v, basis)) return <>{Array.from({ length: cols }, (_, k) => <td key={k} className={`${b} ${k ? '' : 'border-l'}`} />)}</>;
        const c = v!, tone = (n: number, good: string) => (n < 0 ? 'text-red-600' : good);
        return (
            <>
                <td className={`${b} border-l px-2 py-1.5 text-right align-top tabular-nums`}>{n0(c[0])}</td>
                {!hide && money(c[1], tone(c[1], 'text-emerald-700'), b)}
                {!hide && money(after(c, basis), tone(after(c, basis), 'text-[#0b3fa8]'), b)}
                <td className={`${b} px-2 py-1.5 text-right align-top tabular-nums text-slate-500`}>{c[2] ? c[2].toFixed(2) : ''}</td>
            </>
        );
    };
    const big = (label: string, v: string, tone = '', w?: number) => (
        <div className="max-w-[210px]"><div className="text-[11.5px] font-bold uppercase text-indigo-200">{label}</div>
            <div className={`text-[24px] font-black tabular-nums ${tone}`}>{v}</div>{w !== undefined && <Words v={w} className="text-indigo-100" />}</div>
    );
    return (
        <div className="flex flex-col gap-3">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                {bookers.map((b, i) => {
                    const v = s.totals[b.id], net = after(v, basis);
                    return (
                        <div key={b.id} className={`${CARD} flex items-start gap-3 px-4 py-3`}>
                            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[13px] font-black text-white" style={{ background: COLORS[i % COLORS.length] }}>{initials(b.name)}</span>
                            <div className="min-w-0 flex-1">
                                <div className="truncate text-[13.5px] font-bold">{b.name}</div>
                                <div className="text-[18px] font-black tabular-nums text-[#2B2F8F]">{n0(v[0])}</div>
                                {!hide && <>
                                    <div className={`text-[12px] font-bold ${v[1] < 0 ? 'text-red-600' : 'text-emerald-700'}`}>before expenses {n0(v[1])} · {pct(v[1], v[0]).toFixed(1)}%<Words v={v[1]} /></div>
                                    <div className="text-[11.5px] font-semibold text-slate-500">expenses {n0(expOf(v, basis))}</div>
                                    <div className={`text-[12px] font-bold ${net < 0 ? 'text-red-600' : 'text-[#0b3fa8]'}`}>after expenses {n0(net)} · {pct(net, v[0]).toFixed(1)}%<Words v={net} /></div>
                                </>}
                                <div className="text-[11px] font-semibold text-slate-400">{v[3]} bills · {v[2].toFixed(1)} ctn</div>
                            </div>
                            <button type="button" onClick={() => { setOnly(b.id); setPrinting(true); }} title={`Print ${b.name}`} aria-label={`Print ${b.name}`}
                                className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:border-[#2B2F8F] hover:text-[#2B2F8F]"><Printer size={14} /></button>
                        </div>
                    );
                })}
            </div>
            <div className="flex flex-wrap items-start gap-x-8 gap-y-2 rounded-2xl bg-gradient-to-r from-[#2B2F8F] to-[#1f2370] px-5 py-3.5 text-white shadow-md">
                <div><div className="text-[12px] font-bold uppercase tracking-wide text-indigo-200">All salesmen · total</div><div className="text-[12px] font-semibold text-indigo-200">{bookers.length} salesmen · {dmy(s.from)} to {dmy(s.to)}</div></div>
                {big('Total Sale', n0(g[0]))}
                {!hide && <>
                    {big('Profit before exp.', n0(g[1]), g[1] < 0 ? 'text-red-300' : 'text-emerald-300', g[1])}
                    {big('Expenses', n0(expOf(g, basis)), 'text-orange-200')}
                    {big('Profit after exp.', n0(after(g, basis)), after(g, basis) < 0 ? 'text-red-300' : 'text-sky-200', after(g, basis))}
                    {big('Profit %', `${pct(g[1], g[0]).toFixed(1)}%`, 'text-amber-300')}
                </>}
                {big('Bills', n0(g[3]))}
                {big('Cartons', g[2].toFixed(1))}
            </div>
            <div className={`${CARD} overflow-hidden`}>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-slate-100 px-4 py-2.5">
                    <span className="text-[15px] font-black">Har booker ki sale — day by day</span>
                    <span className="flex-1" />
                    {!hide && <BasisPick value={basis} onChange={setBasis} />}
                    {!hide && <label className="flex items-center gap-1.5 text-[12.5px] font-bold text-slate-600"><input type="checkbox" checked={words} onChange={(e) => setWords(e.target.checked)} className="h-4 w-4" /> In words</label>}
                    <label className="flex items-center gap-1.5 text-[12.5px] font-bold text-slate-600"><input type="checkbox" checked={hide} onChange={(e) => setHide(e.target.checked)} className="h-4 w-4" /> Hide profit</label>
                    <span className="text-[12px] font-semibold text-slate-400">returns are taken off on the day they came back</span>
                </div>
                {!hide && (
                    <div className="border-b border-slate-100 bg-slate-50 px-4 py-1.5 text-[12px] font-semibold text-slate-600">
                        {basis === 'shared' ? "Expenses of the whole business are shared among the bookers by their part of the sale in these dates."
                            : 'Only expense vouchers entered in that booker’s name are taken off — rent, salaries etc. count against whoever’s name is on the voucher.'}
                        {s.company ? ' For one company, only its part of the expenses (by sale) is counted.' : ''}
                        {basis === 'shared' && s.unshared ? ` Rs ${n0(s.unshared)} of expenses could not be shared (no sale in these dates).` : ''}
                    </div>
                )}
                {!s.days.length ? <div className="py-14 text-center text-slate-400">No sale in these dates.</div> : (
                    <div className="max-h-[calc(100vh-240px)] overflow-auto">
                        <table className="w-full border-separate border-spacing-0 text-[12.5px]">
                            <thead className="sticky top-0 z-10">
                                <tr className="bg-[#2B2F8F] text-white">
                                    <th rowSpan={2} className="sticky left-0 z-20 bg-[#2B2F8F] px-3 py-2 text-left"><span className="text-white">Date</span></th>
                                    {bookers.map((b) => <th key={b.id} colSpan={cols} className="border-l border-white/20 px-2 py-1.5 text-center"><span className="text-white">{b.name}</span></th>)}
                                    <th colSpan={cols} className="border-l border-white/20 bg-[#1f2370] px-2 py-1.5 text-center"><span className="text-white">Total</span></th>
                                </tr>
                                <tr className="bg-indigo-50 text-[11px] uppercase text-slate-600">
                                    {[...bookers.map((b) => b.id), 'total'].map((k) => (
                                        <Fragment key={k}>
                                            <th className="border-l border-slate-200 px-2 py-1 text-right">Sale</th>
                                            {!hide && <th className="px-2 py-1 text-right" title="Profit before expenses (sale less the cost of the goods)">Profit before exp.</th>}
                                            {!hide && <th className="px-2 py-1 text-right" title="Profit after the expenses of the day">Profit after exp.</th>}
                                            <th className="px-2 py-1 text-right">CTN</th>
                                        </Fragment>
                                    ))}
                                </tr>
                            </thead>
                            <tbody>{s.days.filter((d) => some(d.total, basis)).map((d) => (
                                <tr key={d.date} className="hover:bg-indigo-50/40">
                                    <td className="sticky left-0 whitespace-nowrap border-b border-slate-200 bg-white px-3 py-1.5 align-top font-semibold">{dmy(d.date)}</td>
                                    {bookers.map((b) => <Fragment key={b.id}>{cell(d.by[b.id])}</Fragment>)}
                                    {cell(d.total, 'bg-slate-50 font-bold')}
                                </tr>
                            ))}</tbody>
                            <tfoot className="sticky bottom-0 z-10">
                                <tr className="bg-slate-800 font-black text-white">
                                    <td className="sticky left-0 bg-slate-800 px-3 py-2 align-top">Total</td>
                                    {[...bookers.map((b) => s.totals[b.id]), g].map((v, k) => (
                                        <Fragment key={k}>
                                            <td className="border-l border-white/15 px-2 py-1.5 text-right align-top tabular-nums">{n0(v[0])}</td>
                                            {!hide && money(v[1], v[1] < 0 ? 'text-red-300' : 'text-emerald-300')}
                                            {!hide && money(after(v, basis), after(v, basis) < 0 ? 'text-red-300' : 'text-sky-200')}
                                            <td className="px-2 py-1.5 text-right align-top tabular-nums text-slate-300">{v[2].toFixed(2)}</td>
                                        </Fragment>
                                    ))}
                                </tr>
                            </tfoot>
                        </table>
                    </div>
                )}
            </div>
            {printing && <PrintBookers key={only || 'all'} s={s} only={only} start={basis} noProfit={hide} onClose={() => { setPrinting(false); setOnly(null); }} />}
        </div>
    );
}

/* ───────────────────────── print: which bookers, which columns ───────────────────────── */
type ColKey = 'sale' | 'before' | 'exp' | 'after' | 'pct' | 'pctAfter' | 'ctn' | 'bills';
const COLS: { k: ColKey; label: string; h: string; profit?: boolean; v: (c: Cell, b: Basis) => string }[] = [
    { k: 'sale', label: 'Sale', h: 'Sale', v: (c) => n0(c[0]) },
    { k: 'before', label: 'Profit before expenses', h: 'Profit Before Exp.', profit: true, v: (c) => n0(c[1]) },
    { k: 'exp', label: 'Expenses', h: 'Expenses', profit: true, v: (c, b) => n0(expOf(c, b)) },
    { k: 'after', label: 'Profit after expenses', h: 'Profit After Exp.', profit: true, v: (c, b) => n0(after(c, b)) },
    { k: 'pct', label: 'Profit % before expenses', h: 'Before %', profit: true, v: (c) => (c[0] ? pct(c[1], c[0]).toFixed(1) : '') },
    { k: 'pctAfter', label: 'Profit % after expenses', h: 'After %', profit: true, v: (c, b) => (c[0] ? pct(after(c, b), c[0]).toFixed(1) : '') },
    { k: 'ctn', label: 'Cartons', h: 'CTN', v: (c) => (c[2] ? c[2].toFixed(2) : '') },
    { k: 'bills', label: 'Bills', h: 'Bills', v: (c) => (c[3] ? String(c[3]) : '') },
];
const sum = (vs: Cell[]): Cell => vs.reduce<Cell>((a, v) => a.map((x, i) => x + v[i]) as Cell, [0, 0, 0, 0, 0, 0]);

function PrintBookers({ s, only, start, noProfit, onClose }: { s: Sale; only: string | null; start: Basis; noProfit: boolean; onClose: () => void }) {
    const [basis, setBasis] = useState<Basis>(start);
    const [who, setWho] = useState<Set<string>>(() => new Set(only ? [only] : s.bookers.map((b) => b.id)));
    const [cols, setCols] = useState<Set<ColKey>>(() => new Set<ColKey>(noProfit ? ['sale', 'ctn', 'bills'] : ['sale', 'before', 'exp', 'after']));
    const [summary, setSummary] = useState(true);
    const [daily, setDaily] = useState(!!only);
    const flip = <T,>(set: Set<T>, v: T) => { const n = new Set(set); if (n.has(v)) n.delete(v); else n.add(v); return n; };
    const list = s.bookers.filter((b) => some(s.totals[b.id], basis));
    const sections = useMemo<PSection[]>(() => {
        const people = s.bookers.filter((b) => who.has(b.id) && some(s.totals[b.id], basis));
        const cs = COLS.filter((c) => cols.has(c.k));
        if (!people.length || !cs.length) return [];
        const line = (v: Cell) => cs.map((c) => c.v(v, basis));
        const head = (h: string) => [{ h, a: 'l' as const }, ...cs.map((c) => ({ h: c.h, a: 'r' as const }))];
        const out: PSection[] = [];
        if (summary) out.push({ title: daily ? 'Summary' : undefined, columns: head('Booker'), rows: people.map((b) => ({ c: [b.name, ...line(s.totals[b.id])] })),
            total: people.length > 1 ? ['Total', ...line(sum(people.map((b) => s.totals[b.id])))] : null });
        if (daily) for (const b of people) out.push({ title: `${b.name} — day by day`, columns: head('Date'),
            rows: s.days.filter((d) => some(d.by[b.id], basis)).map((d) => ({ c: [dmy(d.date), ...line(d.by[b.id])] })), total: ['Total', ...line(s.totals[b.id])] });
        return out;
    }, [s, who, cols, summary, daily, basis]);
    const box = 'flex items-center gap-2 rounded px-1.5 py-1 text-[13px] font-semibold text-slate-700 hover:bg-indigo-50';
    const tick = 'h-4 w-4 accent-[#2B2F8F]';
    const h = 'mb-1 mt-3 flex items-center justify-between text-[11.5px] font-black uppercase tracking-wide text-slate-500';
    const link = 'text-[11.5px] font-bold normal-case text-[#2B2F8F] hover:underline';
    const money = cols.has('exp') || cols.has('after') || cols.has('pctAfter');
    return (
        <div className="fixed inset-0 z-50 flex flex-col bg-slate-200" role="dialog" aria-label="Print bookers">
            <div className="flex shrink-0 items-center gap-2 border-b border-slate-300 bg-white py-2 pl-4 pr-[96px]">{/* right: room for the window's own Print button */}
                <span className="flex-1 text-[16px] font-bold text-[#2B2F8F]">Print bookers — choose who and what to print</span>
                <button type="button" onClick={onClose} className="flex h-8 items-center gap-1 border border-slate-300 px-3 text-[13px] font-semibold hover:bg-slate-50"><X size={14} /> Close</button>
            </div>
            <div className="flex min-h-0 flex-1">
                <div className="w-[270px] shrink-0 overflow-y-auto border-r border-slate-300 bg-white px-3 pb-4">
                    <div className={h}>Bookers<span className="flex gap-2">
                        <button type="button" className={link} onClick={() => setWho(new Set(list.map((b) => b.id)))}>All</button>
                        <button type="button" className={link} onClick={() => setWho(new Set())}>None</button></span></div>
                    {list.map((b) => <label key={b.id} className={box}><input type="checkbox" className={tick} checked={who.has(b.id)} onChange={() => setWho(flip(who, b.id))} /> {b.name}</label>)}
                    <div className={h}>Columns</div>
                    {COLS.map((c) => <label key={c.k} className={box}><input type="checkbox" className={tick} checked={cols.has(c.k)} onChange={() => setCols(flip(cols, c.k))} /> {c.label}</label>)}
                    <div className={h}>Pages</div>
                    <label className={box}><input type="checkbox" className={tick} checked={summary} onChange={() => setSummary(!summary)} /> Summary (one line per booker)</label>
                    <label className={box}><input type="checkbox" className={tick} checked={daily} onChange={() => setDaily(!daily)} /> Day by day, each booker</label>
                    {money && <><div className={h}>Expenses</div>{BASIS.map((b) => <label key={b.v} className={box} title={b.tip}><input type="radio" name="print-basis" className={tick} checked={basis === b.v} onChange={() => setBasis(b.v)} /> {b.label}</label>)}</>}
                </div>
                {sections.length ? (
                    <PagedReport className="min-w-0" title="Booker-wise Sale and Profit" file="booker-sale.pdf" sections={sections}
                        subtitle={`${dmy(s.from)} to ${dmy(s.to)}${s.company ? ` · ${s.company}` : ''}${money ? ` · expenses ${basis === 'shared' ? 'shared by sale' : "in booker's name"}` : ''}`}
                        version={[...who, '|', ...cols, '|', summary, daily, basis].join(',')} />
                ) : <div className="m-auto text-[14px] font-semibold text-slate-500">Tick at least one booker, one column, and Summary or Day by day.</div>}
            </div>
        </div>
    );
}
