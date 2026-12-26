'use client';

/*
 * Dashboard pieces (Trade 1.0 console):
 *   Ribbon        — quick buttons for the daily screens, grouped (Sale, Purchase, Vouchers …)
 *   PeriodBoard   — Today / This Week / … / From-To, the period's figures and three charts
 *                   (Sale by Date, Top 10 Selling Products, Top Suppliers by Purchase)
 *   SidePanel     — Business position, Credit by Saleman, Alerts
 *   StatusBar     — counts at the bottom (over-limit customers, low stock, expiry, cheques, booked)
 * Figures need the Business Summary print right (rpt_balance_sheet), like the old strip.
 */
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import {
    ScanLine, RotateCcw, TrendingUp, ShoppingCart, RefreshCcw, ArrowDownLeft, Wallet, ArrowUpRight, CreditCard,
    Package, CalendarClock, BookOpen, BarChart3, Briefcase, Database, WifiOff, Loader2, RefreshCw, Lock,
} from 'lucide-react';
import api from '@/lib/axios';
import { Words, amountWords } from '@/lib/amountWords';
import { openPopup } from '@/lib/popup';
import { canOpen, loadMyPerms, type MyPerms } from '@/lib/tradePerms';

const BRAND = '#2B2F8F';
const money = (v: number) => Math.round(v || 0).toLocaleString('en-US');
const short = (v: number) => {
    const a = Math.abs(v);
    if (a >= 1e7) return `${(v / 1e7).toFixed(a >= 1e8 ? 0 : 1)} Cr`;
    if (a >= 1e5) return `${(v / 1e5).toFixed(a >= 1e6 ? 0 : 1)} Lac`;
    if (a >= 1e3) return `${(v / 1e3).toFixed(0)}k`;
    return String(Math.round(v));
};

function usePerms() {
    const [p, setP] = useState<MyPerms | null>(null);
    useEffect(() => { loadMyPerms().then(setP); }, []);
    return p;
}

/* ───────────────────────── Ribbon ───────────────────────── */
type RB = { name: string; href: string; icon: any };
const RIBBON: { group: string; color: string; items: RB[] }[] = [
    { group: 'Sale', color: 'text-[#14935C]', items: [
        { name: 'Sale Invoice', href: '/admin/trade/sale-invoice', icon: ScanLine },
        { name: 'Sale Return', href: '/admin/trade/sale-return', icon: RotateCcw },
        { name: 'Sale Records', href: '/admin/trade/sale-records', icon: TrendingUp },
    ] },
    { group: 'Purchase', color: 'text-[#b08900]', items: [
        { name: 'Purchase', href: '/admin/trade/purchase', icon: ShoppingCart },
        { name: 'Purchase Return', href: '/admin/trade/purchase-return', icon: RefreshCcw },
    ] },
    { group: 'Vouchers', color: 'text-[#2F8FD8]', items: [
        { name: 'New Recovery', href: '/admin/trade/receipt-voucher', icon: ArrowDownLeft },
        { name: 'New Payment', href: '/admin/trade/payment-voucher', icon: Wallet },
        { name: 'New Expense', href: '/admin/trade/expense-voucher', icon: ArrowUpRight },
    ] },
    { group: 'Stock', color: 'text-[#2B2F8F]', items: [
        { name: 'Products', href: '/admin/trade/product-detail', icon: Package },
        { name: 'Rates / Expiry', href: '/admin/trade/update-rates', icon: CalendarClock },
    ] },
    { group: 'Accounts', color: 'text-[#7B3FC4]', items: [
        { name: 'Chart of Account', href: '/admin/trade/chart-of-account', icon: BookOpen },
        { name: 'Credit Card', href: '/admin/trade/credit-card', icon: CreditCard },
    ] },
    { group: 'Reports', color: 'text-[#2B2F8F]', items: [
        { name: 'Data Reports', href: '/admin/trade/reports', icon: BarChart3 },
        { name: 'Business Position', href: '/admin/trade/business', icon: Briefcase },
    ] },
    { group: 'Tools', color: 'text-[#E9825A]', items: [
        { name: 'Backup', href: '/admin/trade/backup', icon: Database },
        { name: 'Offline Setup', href: '/admin/trade/offline', icon: WifiOff },
    ] },
];

export function Ribbon() {
    const perms = usePerms();
    return (
        <div className="flex shrink-0 items-stretch gap-0 overflow-x-auto border-b border-[#c9cdf0] bg-gradient-to-b from-white to-[#eef0fb] px-2">
            {RIBBON.map((g) => (
                <div key={g.group} className="flex flex-col border-r border-[#d9dcf3] px-1 last:border-r-0">
                    <div className="flex flex-1 items-stretch">
                        {g.items.map((b) => {
                            const Icon = b.icon;
                            const ok = canOpen(perms, b.href);
                            return (
                                <Link key={b.href} href={b.href} aria-disabled={!ok} title={ok ? b.name : 'No permission'}
                                    onClick={(e) => {
                                        if (!ok) { e.preventDefault(); return; }
                                        if (e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;
                                        e.preventDefault(); openPopup(b.href);
                                    }}
                                    className={`group flex w-[78px] flex-col items-center justify-start gap-1 rounded-md px-1 pb-1 pt-1.5 text-center ${ok ? 'hover:bg-[#2B2F8F]/10' : 'cursor-not-allowed opacity-35'}`}>
                                    <Icon size={24} strokeWidth={1.8} className={`${g.color} transition-transform group-hover:scale-110`} />
                                    <span className="text-[13px] font-semibold leading-[1.1] text-slate-700">{b.name}</span>
                                </Link>
                            );
                        })}
                    </div>
                    <div className="pb-0.5 text-center text-[11.5px] font-bold uppercase tracking-wider text-slate-400">{g.group}</div>
                </div>
            ))}
        </div>
    );
}

/* ───────────────────────── Period ───────────────────────── */
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
function preset(k: string): [string, string] {
    const t = new Date(); t.setHours(0, 0, 0, 0);
    const d = (y: number, m: number, day: number) => new Date(y, m, day);
    const monday = new Date(t); monday.setDate(t.getDate() - ((t.getDay() + 6) % 7));
    switch (k) {
        case 'week': return [iso(monday), iso(t)];
        case 'lastweek': { const s = new Date(monday); s.setDate(s.getDate() - 7); const e = new Date(monday); e.setDate(e.getDate() - 1); return [iso(s), iso(e)]; }
        case 'month': return [iso(d(t.getFullYear(), t.getMonth(), 1)), iso(t)];
        case 'lastmonth': return [iso(d(t.getFullYear(), t.getMonth() - 1, 1)), iso(d(t.getFullYear(), t.getMonth(), 0))];
        case 'year': return [iso(d(t.getFullYear(), 0, 1)), iso(t)];
        default: return [iso(t), iso(t)];
    }
}
const PRESETS = [['today', 'Today'], ['week', 'This Week'], ['lastweek', 'Last Week'], ['month', 'This Month'], ['lastmonth', 'Last Month'], ['year', 'This Year']];

type Period = {
    allowed: boolean; date_from: string; date_to: string; sale: number; gross_sale?: number; bills: number; profit: number; returns: number; recovery: number;
    expenses: number; purchases: number; stock_tp: number; stock_pur: number; low_stock: number; over_limit: number;
    by_date: { date: string; sale: number; profit: number; bills: number }[];
    top_products: { name: string; sale: number; qty: number }[];
    top_suppliers: { name: string; amount: number }[];
};

function ChartCard({ title, children, empty }: { title: string; children: React.ReactNode; empty?: boolean }) {
    return (
        <div className="flex min-h-0 min-w-0 flex-col rounded-xl border border-slate-200 bg-white p-2 shadow-sm">
            <div className="mb-1 shrink-0 text-center text-[15px] font-bold text-slate-700">{title}</div>
            <div className="relative min-h-0 flex-1">
                {empty ? <div className="flex h-full items-center justify-center text-[14px] text-slate-400">No data for this period</div> : children}
            </div>
        </div>
    );
}

const tipStyle = { fontSize: 12, borderRadius: 8, border: '1px solid #e2e8f0', padding: '6px 8px' };

function HBar({ rows, valueKey, label }: { rows: any[]; valueKey: string; label: string }) {
    const data = rows.map((r) => ({ ...r, short: r.name.length > 22 ? `${r.name.slice(0, 21)}…` : r.name }));
    return (
        <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} layout="vertical" margin={{ top: 0, right: 12, bottom: 0, left: 4 }} barCategoryGap={4}>
                <CartesianGrid horizontal={false} stroke="#eef0f4" />
                <XAxis type="number" tickFormatter={short} tick={{ fontSize: 10.5, fill: '#64748b' }} axisLine={false} tickLine={false} />
                <YAxis type="category" dataKey="short" width={138} tick={{ fontSize: 11, fill: '#334155' }} axisLine={false} tickLine={false} interval={0} />
                <Tooltip cursor={{ fill: 'rgba(43,47,143,0.06)' }} contentStyle={tipStyle}
                    labelFormatter={(_, p: any) => p?.[0]?.payload?.name || ''}
                    formatter={(v: any, _n: any, p: any) => [`Rs ${money(Number(v))}${p?.payload?.qty !== undefined ? `  ·  ${money(p.payload.qty)} pcs` : ''}`, label]} />
                <Bar dataKey={valueKey} fill={BRAND} radius={[0, 4, 4, 0]} maxBarSize={14} />
            </BarChart>
        </ResponsiveContainer>
    );
}

export function PeriodBoard({ onData }: { onData?: (d: Period) => void }) {
    const [key, setKey] = useState('today');
    const [[from, to], setRange] = useState<[string, string]>(preset('today'));
    const [d, setD] = useState<Period | null>(null);
    const [busy, setBusy] = useState(false);
    const load = (fresh = false) => {
        setBusy(true);
        api.get('v1/sales/trade-reports/dashboard_period/', { params: { date_from: from, date_to: to, ...(fresh ? { fresh: 1 } : {}) }, timeout: 120000 })
            .then(({ data }) => { setD(data); if (data?.allowed) onData?.(data); }).catch(() => setD(null)).finally(() => setBusy(false));
    };
    useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [from, to]);
    useEffect(() => {
        const f = () => load();
        window.addEventListener('focus', f);
        return () => window.removeEventListener('focus', f);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [from, to]);
    const pick = (k: string) => { setKey(k); setRange(preset(k)); };
    // Up to two months: one bar a day; longer: one bar a month.
    const monthly = (d?.by_date.length || 0) > 62;
    const byDate = useMemo(() => {
        const rows = d?.by_date || [];
        if (rows.length <= 62) return rows.map((x) => ({ ...x, day: x.date.slice(8, 10) + '-' + x.date.slice(5, 7), label: x.date.split('-').reverse().join('-') }));
        const m = new Map<string, { date: string; sale: number; profit: number; bills: number; day: string; label: string }>();
        const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
        for (const x of rows) {
            const k = x.date.slice(0, 7);
            const name = `${MON[+x.date.slice(5, 7) - 1]} ${x.date.slice(2, 4)}`;
            const a = m.get(k) || { date: k, sale: 0, profit: 0, bills: 0, day: name, label: name };
            a.sale += x.sale; a.profit += x.profit; a.bills += x.bills;
            m.set(k, a);
        }
        return Array.from(m.values());
    }, [d]);
    const rep = (cat: string, k: string) => () => openPopup(`/admin/trade/reports?cat=${cat}&report=${k}`);

    if (d && !d.allowed) {
        return (
            <div className="flex flex-1 items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 text-[14px] text-slate-500">
                <Lock size={16} /> Sale and profit figures are shown to logins allowed the Business Summary report.
            </div>
        );
    }
    const tiles = d ? [
        { label: 'Net Sales', value: d.sale, sub: `${d.bills} bills${d.returns ? ` · sale ${short(d.gross_sale ?? d.sale + d.returns)} − returns ${short(d.returns)}` : ''}`, bg: 'from-[#2F8FD8] to-[#1f6fb8]', open: rep('404', 'sale_invoice') },
        { label: 'Profit', words: true, value: d.profit, sub: d.sale ? `${((d.profit / d.sale) * 100).toFixed(1)}% of sale` : '', bg: 'from-[#14935C] to-[#0d7347]', open: rep('414', 'profit_monthly') },
        { label: 'Recovery', value: d.recovery, sub: 'receipts', bg: 'from-[#2B2F8F] to-[#1F2370]', open: rep('406', 'receipts_saleman') },
        { label: 'Expenses', value: d.expenses, sub: 'expense vouchers', bg: 'from-[#d64545] to-[#a92f2f]', open: rep('406', 'expense_date') },
        { label: 'Purchases', value: d.purchases, sub: 'received', bg: 'from-[#e0a800] to-[#b88600]', open: rep('403', 'pur_date') },
        { label: 'Stock Sale Value', value: d.stock_tp, sub: `at pur. rate ${short(d.stock_pur)}`, bg: 'from-[#7B3FC4] to-[#5d2a9c]', open: rep('411', 'company_sale_stock') },
    ] : [];
    return (
        <div className="flex min-h-0 flex-1 flex-col gap-2">
            {/* period filter */}
            <div className="flex shrink-0 flex-wrap items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1">
                <button type="button" onClick={() => load(true)} title="Refresh the figures"
                    className="flex items-center gap-1 rounded-md px-2 py-1 text-[14px] font-semibold text-[#2B2F8F] hover:bg-[#2B2F8F]/10">
                    {busy ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />} Refresh
                </button>
                <span className="mx-1 h-5 w-px bg-slate-300" />
                {PRESETS.map(([k, l]) => (
                    <button key={k} type="button" onClick={() => pick(k)}
                        className={`rounded-md px-2.5 py-1 text-[14px] font-semibold ${key === k ? 'bg-[#2B2F8F] text-white' : 'text-slate-600 hover:bg-slate-200'}`}>{l}</button>
                ))}
                <span className="mx-1 h-5 w-px bg-slate-300" />
                <label className="flex items-center gap-1 text-[14px] font-semibold text-slate-600">From
                    <input type="date" value={from} max={to} onChange={(e) => { if (e.target.value) { setKey('custom'); setRange([e.target.value, to]); } }}
                        className="h-7 rounded border border-slate-300 bg-white px-1 text-[14px]" />
                </label>
                <label className="flex items-center gap-1 text-[14px] font-semibold text-slate-600">To
                    <input type="date" value={to} min={from} onChange={(e) => { if (e.target.value) { setKey('custom'); setRange([from, e.target.value]); } }}
                        className="h-7 rounded border border-slate-300 bg-white px-1 text-[14px]" />
                </label>
            </div>

            {/* figures */}
            <div className="grid shrink-0 grid-cols-3 gap-2 lg:grid-cols-6">
                {(d ? tiles : PRESETS.map(() => null)).map((t, i) => t ? (
                    <button key={t.label} type="button" onClick={t.open} title={`Open the report — ${t.label}`}
                        className={`flex min-w-0 flex-col items-start rounded-xl bg-gradient-to-br ${t.bg} px-3 py-2 text-left text-white shadow-sm transition hover:-translate-y-0.5 hover:shadow-md`}>
                        <span className="w-full truncate text-[13px] font-bold uppercase tracking-wide text-white/80">{t.label} (Rs)</span>
                        <span title={`Rs ${money(t.value)}`} className="w-full truncate text-[19px] font-black tabular-nums leading-tight">{money(t.value)}</span>
                        {t.words && <Words v={t.value} className="w-full" />}
                        <span className="w-full truncate text-[12.5px] font-semibold text-white/75">{t.sub}</span>
                    </button>
                ) : <div key={i} className="h-[70px] animate-pulse rounded-xl bg-slate-100" />)}
            </div>

            {/* charts */}
            <div className="grid min-h-0 flex-1 grid-cols-1 gap-2 lg:grid-cols-[1.35fr_1fr_1fr]">
                <ChartCard title={monthly ? 'Sale by Month' : 'Sale by Date'} empty={!!d && !d.by_date.some((x) => x.sale)}>
                    <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={byDate} margin={{ top: 4, right: 8, bottom: 0, left: 0 }}>
                            <CartesianGrid vertical={false} stroke="#eef0f4" />
                            <XAxis dataKey="day" tick={{ fontSize: 10.5, fill: '#64748b' }} axisLine={{ stroke: '#cbd5e1' }} tickLine={false} minTickGap={8} />
                            <YAxis tickFormatter={short} tick={{ fontSize: 10.5, fill: '#64748b' }} axisLine={false} tickLine={false} width={46} />
                            <Tooltip cursor={{ fill: 'rgba(43,47,143,0.06)' }} contentStyle={tipStyle}
                                labelFormatter={(_, p: any) => { const x = p?.[0]?.payload; return x ? `${x.label} · ${x.bills} bills` : ''; }}
                                formatter={(v: any, _n: any, p: any) => [`Rs ${money(Number(v))}  ·  profit ${money(p?.payload?.profit || 0)} (${amountWords(p?.payload?.profit || 0)})`, 'Sale']} />
                            <Bar dataKey="sale" fill={BRAND} radius={[4, 4, 0, 0]} maxBarSize={22} />
                        </BarChart>
                    </ResponsiveContainer>
                </ChartCard>
                <ChartCard title="Top 10 Selling Products" empty={!!d && !d.top_products.length}>
                    <HBar rows={d?.top_products || []} valueKey="sale" label="Sale" />
                </ChartCard>
                <ChartCard title="Top Suppliers by Purchase" empty={!!d && !d.top_suppliers.length}>
                    <HBar rows={d?.top_suppliers || []} valueKey="amount" label="Purchased" />
                </ChartCard>
            </div>
        </div>
    );
}

/* ───────────────────────── Side panel ───────────────────────── */
type Figs = {
    allowed: boolean; today_sale: number; today_bills: number; today_profit: number; today_recovery: number;
    market_credit: number; payable: number; stock: number; cash: number; worth: number;
    credit_by_saleman: { name: string; amount: number }[];
};

export function SidePanel({ alerts }: { alerts: { label: string; n: number | null | undefined; href: string; tone?: string }[] }) {
    const [tab, setTab] = useState<'business' | 'credit' | 'alerts'>('business');
    const [f, setF] = useState<Figs | null>(null);
    useEffect(() => {
        const load = () => api.get('v1/sales/trade-reports/dashboard/').then(({ data }) => setF(data)).catch(() => setF(null));
        load();
        window.addEventListener('focus', load);
        return () => window.removeEventListener('focus', load);
    }, []);
    const biz = (t: string) => () => openPopup(`/admin/trade/business?tab=${t}`);
    const rep = (k: string, dates = '') => () => openPopup(`/admin/trade/reports?cat=408&report=${k}${dates}`);
    const day = new Date().toISOString().slice(0, 10), forToday = `&from=${day}&to=${day}`;   // these tiles are today's figures
    const rows = f && f.allowed ? [
        { label: 'Market Credit (to receive)', v: f.market_credit, tone: 'text-amber-700', open: biz('credit') },
        { label: 'Payable to Suppliers', v: f.payable, tone: 'text-red-600', open: biz('suppliers') },
        { label: 'Godown Stock (pur. rate)', v: f.stock, tone: 'text-slate-800', open: biz('stock') },
        { label: 'Cash in Hand', v: f.cash, tone: f.cash < 0 ? 'text-red-600' : 'text-emerald-700', open: rep('daily_cash_flow', forToday) },
        { label: 'Business Worth', v: f.worth, tone: 'text-[#2B2F8F]', open: biz('summary') },
        { label: "Today's Sale", v: f.today_sale, sub: `${f.today_bills} bills`, tone: 'text-[#2B2F8F]', open: biz('sale') },
        { label: "Today's Recovery", v: f.today_recovery, tone: 'text-emerald-700', open: rep('daily_cash_flow', forToday) },
        { label: "Today's Profit", words: true, v: f.today_profit, tone: f.today_profit < 0 ? 'text-red-600' : 'text-blue-700', open: biz('sale') },
    ] : [];
    const maxCredit = Math.max(1, ...(f?.credit_by_saleman || []).map((c) => c.amount));
    const tabs: [typeof tab, string][] = [['business', 'Business Summary'], ['credit', 'Credit by Saleman'], ['alerts', 'Alerts']];
    return (
        <div className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
            <div className="flex shrink-0 border-b border-slate-200 bg-slate-50">
                {tabs.map(([k, l]) => (
                    <button key={k} type="button" onClick={() => setTab(k)}
                        className={`flex-1 px-2 py-2 text-[14px] font-bold ${tab === k ? 'border-b-2 border-[#2B2F8F] bg-white text-[#2B2F8F]' : 'text-slate-500 hover:text-slate-700'}`}>{l}</button>
                ))}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-2">
                {tab === 'business' && (f && !f.allowed ? <div className="p-3 text-[14px] text-slate-500">No permission.</div> : (
                    <div className="flex flex-col gap-1">
                        {!f && <Loader2 size={18} className="m-4 animate-spin text-slate-400" />}
                        {rows.map((r) => (
                            <button key={r.label} type="button" onClick={r.open}
                                className="flex items-center justify-between rounded-lg border border-slate-100 px-3 py-2 text-left hover:border-[#2B2F8F]/30 hover:bg-[#2B2F8F]/5">
                                <span className="text-[14px] font-semibold text-slate-600">{r.label}{r.sub ? <span className="ml-1 text-slate-400">({r.sub})</span> : null}</span>
                                <span className={`text-[15px] font-black tabular-nums ${r.tone}`}>{money(r.v)}{r.words && <Words v={r.v} className="max-w-[190px] text-right" />}</span>
                            </button>
                        ))}
                    </div>
                ))}
                {tab === 'credit' && (
                    <div className="flex flex-col gap-1.5">
                        {(f?.credit_by_saleman || []).map((c) => (
                            <button key={c.name} type="button" onClick={rep('credit_saleman')} title={`Rs ${money(c.amount)}`}
                                className="rounded-lg px-2 py-1 text-left hover:bg-slate-50">
                                <div className="flex justify-between text-[14px]"><span className="font-semibold text-slate-700">{c.name}</span><span className="font-bold tabular-nums text-slate-800">{money(c.amount)}</span></div>
                                <div className="mt-1 h-2 rounded bg-slate-100"><div className="h-2 rounded" style={{ width: `${(c.amount / maxCredit) * 100}%`, background: BRAND }} /></div>
                            </button>
                        ))}
                        {f && !f.credit_by_saleman?.length && <div className="p-3 text-[14px] text-slate-400">No credit in the market.</div>}
                        <button type="button" onClick={() => openPopup('/admin/trade/reports?cat=409&report=saleman_aging')}
                            className="mt-1 rounded-md border border-[#2B2F8F]/30 px-2 py-1.5 text-[14px] font-semibold text-[#2B2F8F] hover:bg-[#2B2F8F]/5">Saleman Credit & Aging report</button>
                    </div>
                )}
                {tab === 'alerts' && (
                    <div className="flex flex-col gap-1">
                        {alerts.map((a) => (
                            <button key={a.label} type="button" onClick={() => openPopup(a.href)}
                                className="flex items-center justify-between rounded-lg border border-slate-100 px-3 py-2 text-left hover:bg-slate-50">
                                <span className="text-[14px] font-semibold text-slate-600">{a.label}</span>
                                <span className={`min-w-[30px] rounded-full px-2 text-center text-[14px] font-black ${a.n ? (a.tone || 'bg-red-600 text-white') : 'bg-slate-100 text-slate-400'}`}>{a.n ?? '–'}</span>
                            </button>
                        ))}
                    </div>
                )}
            </div>
        </div>
    );
}

/* ───────────────────────── Status bar ───────────────────────── */
export function StatusBar({ items }: { items: { label: string; n: number | null | undefined; href: string; warn?: boolean }[] }) {
    return (
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-x-1 border-t border-[#c9cdf0] bg-[#eef0fb] px-3 py-1 text-[14px]">
            {items.map((it) => (
                <button key={it.label} type="button" onClick={() => openPopup(it.href)}
                    className="flex items-center gap-1.5 rounded px-2 py-0.5 font-semibold text-slate-600 hover:bg-white">
                    {it.label}:
                    <span className={`rounded px-1.5 font-black ${it.warn && it.n ? 'bg-red-600 text-white' : 'bg-white text-[#2B2F8F]'}`}>{it.n ?? '–'}</span>
                </button>
            ))}
        </div>
    );
}
