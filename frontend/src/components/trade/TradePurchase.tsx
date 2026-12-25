"use client";

/*
 * Trade 1.0 — Purchase Product.
 *
 * Top: Find Product (same window as in Sale) / PID, Exp Date, product and
 * company; Qty(Ctn) / Qty(U) / Total Units / Bonus(U) / Purchase Value /
 * Pur.Rate / Retail Rate / S.R % / Sale Rate / %Profit Retail / %Profit TP /
 * Sub Total / Stock / Packing. Middle: Find Supp (supplier accounts, Find
 * Account window with Add New → Chart of Account), Date, Bill.No, Extra Disc,
 * Freight (city to city), Fare, Goods, Extra Tax Amt, Paid Cash, Staff, Show
 * Previous Purchase History.
 * Grid of lines; history grid below. Right: Amt purchase / Amt Bonus / Net
 * Amount / Balance, Add / Remove, Total Products, Purchase.Inv, Voucher No,
 * Save / View / Cancel. Saving adds a stock batch per line.
 *
 * S.R % is the sale rate's discount on the retail rate:
 *   Sale Rate = Retail Rate × (1 − S.R % / 100).
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, PackagePlus, History, List, Plus, Trash2, RotateCcw, Save, X } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '@/lib/axios';
import { Words } from '@/lib/amountWords';
import { pn, tip } from '@/lib/productName';
import { openPopup } from '@/lib/popup';
import {
    Modal, ConfirmBox, ReadBox, LABEL, FIELD, EDIT, ACTION_BTN, COA_SELECT, closeTradeWindow, ReturnFindProductWindow,
    Panel, ROW_LABEL, BAND_BTN, BAR_BTN,
} from '@/components/trade/TradeSaleInvoice';
import { FindAccountWindow, type Acc } from '@/components/trade/TradeReceiptVoucher';
import FitStage from '@/components/trade/FitStage';
import { PrintChoiceButton, useOwnPrint } from '@/components/trade/WindowPrintButton';

const num = (v: any) => { const n = parseFloat(v); return isFinite(n) ? n : 0; };
const r2 = (n: number) => Math.round(n * 100) / 100;
const fmt = (n: number) => r2(n).toLocaleString('en-US', { maximumFractionDigits: 2 });
const today = () => new Date().toISOString().slice(0, 10);
const plusYear = () => { const d = new Date(); d.setFullYear(d.getFullYear() + 1); return d.toISOString().slice(0, 10); };
const dmy = (iso: string | null) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('-') : '');
const isSupplierAcc = (a: Acc) => a.group === 2201;

type Prod = { id: string; code: string; name: string; company: string; packing: number; carton: number; stock: number;
    cost_price: number; selling_price: number; retail_price: number; expiry_apply?: boolean };
type Line = { product: Prod; qty: number; bonus: number; expiry: string | null; pur: number; sale: number; retail: number };
const EMPTY = { qtyC: '', qtyU: '', bonus: '', value: '', pur: '', retail: '', sr: '', sale: '' };

const SMALL = `${EDIT} w-full px-1.5 text-right`;
const RO = `${FIELD} flex w-full items-center justify-end border-[#e6b98a] bg-[#ffe3c7] px-1.5 text-slate-900`;

export default function TradePurchase() {
    const [ask, setAsk] = useState<null | { msg: string; yes: () => void }>(null);
    const askClose = (fn: () => void, msg = 'Do you want to Close the Form ?') => setAsk({ msg, yes: fn });
    useEffect(() => { document.title = 'AL-QAVI TRADERS  Trade 1.0  ( Purchase Product )'; }, []);

    const [accounts, setAccounts] = useState<Acc[] | null>(null);
    const loadAccounts = () => api.get('v1/company/ledger-accounts/').then(({ data }) => setAccounts(data)).catch(() => setAccounts([]));
    const [companies, setCompanies] = useState<any[]>([]);
    useEffect(() => {
        loadAccounts();
        (async () => {
            const all: any[] = [];
            try {
                for (let page = 1; page <= 20; page++) {
                    const { data } = await api.get('v1/company/companies/', { params: { page, page_size: 100 } });
                    if (Array.isArray(data)) { all.push(...data); break; }
                    all.push(...(data.results || []));
                    if (!data.next) break;
                }
            } catch { /* optional filter */ }
            setCompanies(all.sort((a, b) => String(a.name).localeCompare(String(b.name))));
        })();
        const f = () => loadAccounts();
        window.addEventListener('focus', f);
        return () => window.removeEventListener('focus', f);
    }, []);
    const supAccounts = useMemo(() => (accounts ? accounts.filter(isSupplierAcc) : null), [accounts]);
    const [staff, setStaff] = useState<{ id: string; name: string }[]>([]);
    useEffect(() => {
        api.get('v1/sales/orders/staff_list/').then(({ data }) => setStaff((data || []).filter((x: any) => x.status === 'active')
            .map((x: any) => ({ id: String(x.id), name: x.name })))).catch(() => setStaff([]));
    }, []);

    const [purNo, setPurNo] = useState('…');
    const loadNo = () => api.get('v1/sales/trade-purchases/next_no/').then(({ data }) => setPurNo(data.purchase_no)).catch(() => setPurNo('—'));
    useEffect(() => { loadNo(); }, []);
    const [voucherNo, setVoucherNo] = useState('');
    // Last purchase saved here — Print › Invoice prints it when nothing new is entered.
    const [lastId, setLastId] = useState<number | null>(null);
    useOwnPrint();

    // ── entry row ──
    const [code, setCode] = useState('');
    const [prod, setProd] = useState<Prod | null>(null);
    const [expOn, setExpOn] = useState(false);
    const [exp, setExp] = useState(plusYear);
    const [e, setE] = useState({ ...EMPTY });
    const codeRef = useRef<HTMLInputElement>(null);
    const qtyCRef = useRef<HTMLInputElement>(null);
    const perCarton = prod ? (prod.carton || prod.packing || 1) : 1;
    const units = num(e.qtyC) * perCarton + num(e.qtyU);
    const pur = num(e.pur), retail = num(e.retail), sale = num(e.sale);
    const sub = units * pur;
    const profitRetail = pur > 0 && retail > 0 ? ((retail - pur) / pur) * 100 : 0;
    const profitTP = pur > 0 && sale > 0 ? ((sale - pur) / pur) * 100 : 0;
    const setF = (k: keyof typeof EMPTY) => (ev: React.ChangeEvent<HTMLInputElement>) => {
        const v = ev.target.value.replace(/[^\d.]/g, '');
        setE((x) => {
            const n = { ...x, [k]: v };
            const u = num(k === 'qtyC' ? v : n.qtyC) * perCarton + num(k === 'qtyU' ? v : n.qtyU);
            if (k === 'value' && u > 0) n.pur = String(r2(num(v) / u));
            if (k === 'pur' || k === 'qtyC' || k === 'qtyU') n.value = u > 0 && num(n.pur) > 0 ? String(r2(u * num(n.pur))) : n.value;
            if (k === 'sr' && num(n.retail) > 0) n.sale = String(r2(num(n.retail) * (1 - num(v) / 100)));
            if (k === 'retail' && n.sr !== '') n.sale = String(r2(num(v) * (1 - num(n.sr) / 100)));
            if (k === 'sale' && num(n.retail) > 0) n.sr = String(r2((1 - num(v) / num(n.retail)) * 100));
            return n;
        });
    };
    const next = (id: string) => (ev: React.KeyboardEvent) => {
        if (ev.key !== 'Enter') return;
        ev.preventDefault();
        if (id === 'add') { addLine(); return; }
        (document.getElementById(id) as HTMLInputElement | null)?.focus();
    };

    const loadProduct = async (codeOrId: string) => {
        try {
            const { data } = await api.get('v1/products/items/sale_lookup/', { params: { code: codeOrId } });
            const p: Prod | undefined = data[0];
            if (!p) { toast.error('Product not found.'); return; }
            setProd(p); setCode(p.code);
            setE({ ...EMPTY, pur: p.cost_price ? String(r2(num(p.cost_price))) : '', retail: p.retail_price ? String(r2(num(p.retail_price))) : '',
                sale: p.selling_price ? String(r2(num(p.selling_price))) : '',
                sr: num(p.retail_price) > 0 && num(p.selling_price) > 0 ? String(r2((1 - num(p.selling_price) / num(p.retail_price)) * 100)) : '' });
            setExpOn(!!p.expiry_apply); setExp(plusYear());
            loadHistory({ product: p.id });
            setFocusQty((n) => n + 1);
        } catch { toast.error('Could not load the product.'); }
    };
    const [findProd, setFindProd] = useState(false);
    // Focus the first quantity box once the loaded product is on screen.
    const [focusQty, setFocusQty] = useState(0);
    useEffect(() => {
        if (!focusQty || !prod) return;
        const id = prod.carton > 0 ? 'pf-qtyc' : 'pf-qtyu';
        requestAnimationFrame(() => (document.getElementById(id) as HTMLInputElement | null)?.focus());
    }, [focusQty, prod]);

    // ── supplier / bill ──
    const [supCode, setSupCode] = useState('');
    const [sup, setSup] = useState<Acc | null>(null);
    const [supBal, setSupBal] = useState(0);
    const [date, setDate] = useState(today);
    const [billNo, setBillNo] = useState('');
    const [extraDisc, setExtraDisc] = useState('');
    const [freight, setFreight] = useState('');
    const [fare, setFare] = useState('');
    const [goods, setGoods] = useState('');
    const [tax, setTax] = useState('');
    const [paid, setPaid] = useState('');
    // Paid by card (a company credit card): amount, the card's account (credited) and the card tax %.
    const [cardAmt, setCardAmt] = useState('');
    const [cardAcc, setCardAcc] = useState('');
    const [cardPct, setCardPct] = useState('1.5');
    // Seller / Buyer: free names on the purchase.
    const [sellerName, setSellerName] = useState('');
    const [buyerName, setBuyerName] = useState('');
    const [staffId, setStaffId] = useState('');
    const [finder, setFinder] = useState<null | { target: 'sup' | 'view'; q: string }>(null);
    const [vSup, setVSup] = useState<Acc | null>(null);
    const [vSupCode, setVSupCode] = useState('');
    const pickSup = async (a: Acc, target: 'sup' | 'view') => {
        setFinder(null);
        if (target === 'view') { setVSup(a); setVSupCode(a.acc_id); return; }
        setSup(a); setSupCode(a.acc_id);
        try { const { data } = await api.get('v1/sales/vouchers/balance/', { params: { account: a.id } }); setSupBal(num(data.balance)); } catch { setSupBal(0); }
    };
    const resolveSup = (target: 'sup' | 'view') => {
        const c = (target === 'sup' ? supCode : vSupCode).trim();
        const hit = c ? (supAccounts || []).find((a) => a.acc_id === c) : null;
        if (hit) pickSup(hit, target); else setFinder({ target, q: /^\d+$/.test(c) ? '' : c });
    };

    // ── lines ──
    const [lines, setLines] = useState<Line[]>([]);
    const [sel, setSel] = useState(-1);
    const addLine = () => {
        if (!prod) { toast.error('Find the product first.'); codeRef.current?.focus(); return; }
        const qty = Math.round(units), bonus = Math.round(num(e.bonus));
        if (qty <= 0 && bonus <= 0) { toast.error('Enter the quantity.'); qtyCRef.current?.focus(); return; }
        if (qty > 0 && pur <= 0) { toast.error('Enter the purchase rate.'); return; }
        if (expOn && !exp) { toast.error('Choose the expiry date.'); return; }
        setLines((ls) => [...ls, { product: prod, qty, bonus, expiry: expOn ? exp : null, pur, sale, retail }]);
        setProd(null); setCode(''); setE({ ...EMPTY }); setSel(-1);
        setTimeout(() => codeRef.current?.focus(), 0);
    };
    const removeLine = () => {
        if (sel < 0) { toast.error('Select a line in the grid to remove.'); return; }
        setLines((ls) => ls.filter((_, i) => i !== sel)); setSel(-1);
    };
    const amtPurchase = lines.reduce((s, l) => s + l.qty * l.pur, 0);
    const amtBonus = lines.reduce((s, l) => s + l.bonus * l.pur, 0);
    const net = amtPurchase - num(extraDisc) + num(freight) + num(fare) + num(goods) + num(tax);
    const balance = supBal + net - num(paid) - num(cardAmt);
    // Expected profit at the Sale Rate: paid units AND the company's free bonus units are
    // sold, only the paid units cost money. Bill total: the sale value less the Net Amount
    // (so Extra Disc lowers the cost and Freight / Fare / Goods / Tax raise it).
    const lineProfit = (l: Line) => (l.sale > 0 ? l.sale * (l.qty + l.bonus) - l.pur * l.qty : null);
    const saleValue = lines.reduce((s, l) => s + (l.sale > 0 ? l.sale * (l.qty + l.bonus) : l.pur * l.qty), 0);
    const bonusProfit = lines.reduce((s, l) => s + (l.sale > 0 ? l.sale * l.bonus : 0), 0);
    const billProfit = lines.length ? saleValue - net : 0;
    const billProfitPct = net > 0 ? (billProfit / net) * 100 : 0;
    const noSaleRate = lines.filter((l) => !(l.sale > 0)).length;
    const cardAccounts = useMemo(() => (accounts || []).filter((a) => /card/i.test(a.name) && a.status !== 'inactive'), [accounts]);
    // The bill is saved as one purchase per company.
    const billCompanies = Array.from(new Set(lines.map((l) => l.product.company || '(No company)')));
    const totalPieces = lines.reduce((s, l) => s + l.qty, 0);
    const totalBonus = lines.reduce((s, l) => s + l.bonus, 0);
    const cartonsOf = (l: Line) => (l.product.carton > 0 ? Math.floor(l.qty / l.product.carton) : 0);

    // ── history (bottom grid) ──
    const [history, setHistory] = useState<any[]>([]);
    const [histLabel, setHistLabel] = useState('');
    const loadHistory = async (q: { product?: string; supplier?: number }) => {
        try {
            if (q.product) { const { data } = await api.get('v1/sales/trade-purchases/product_history/', { params: { product: q.product } }); setHistory(data); setHistLabel('this product'); }
            else if (q.supplier) { const { data } = await api.get('v1/sales/trade-purchases/', { params: { supplier: q.supplier } }); setHistory(data); setHistLabel('this supplier'); }
        } catch { setHistory([]); }
    };
    const showHistory = () => {
        if (prod) loadHistory({ product: prod.id });
        else if (sup) loadHistory({ supplier: sup.id });
        else toast.error('Find a product or a supplier first.');
    };

    // ── save ──
    const missing = [!sup && 'the supplier', !lines.length && 'a product line'].filter(Boolean) as string[];
    const resetForm = () => {
        setLines([]); setSel(-1); setProd(null); setCode(''); setE({ ...EMPTY }); setSup(null); setSupCode(''); setSupBal(0);
        setBillNo(''); setExtraDisc(''); setFreight(''); setFare(''); setGoods(''); setTax(''); setPaid(''); setStaffId(''); setDate(today()); setHistory([]); loadNo();
        setCardAmt(''); setCardAcc(''); setSellerName(''); setBuyerName('');
    };
    const [saving, setSaving] = useState(false);
    const printInvoice = (prices = true) => {
        if (lines.length) { save(true, prices); return; }
        if (lastId) { openPopup(`/admin/trade/purchase-invoice/${lastId}?print=1${prices ? '' : '&prices=0'}`); return; }
        toast.error('Save a purchase first (or enter one and choose Print › Invoice).');
    };
    const save = (print = false, prices = true) => {
        if (saving) return;
        if (missing.length) { toast.error(`Add ${missing.join(' and ')}.`); return; }
        if (num(paid) > net + 0.001) { toast.error('Paid Cash is more than the Net Amount.'); return; }
        if (num(paid) + num(cardAmt) > net + 0.001) { toast.error('Paid Cash and Paid by Card are more than the Net Amount.'); return; }
        if (num(cardAmt) > 0 && !cardAcc) { toast.error('Choose the credit card the purchase is paid with.'); return; }
        setAsk({
            msg: billCompanies.length > 1
                ? `Save this purchase from ${sup!.name} for ${fmt(net)} as ${billCompanies.length} purchases, one per company (${billCompanies.join(', ')}) ?`
                : `Save Purchase ${purNo} from ${sup!.name} for ${fmt(net)} ?`,
            yes: async () => {
                // Open the print window now (inside the click), or the browser blocks it.
                const win = print ? window.open('', 'trade:purchase-print', 'popup=yes,width=1000,height=820') : null;
                win?.document.write('<p style="font:14px sans-serif;padding:24px">Saving purchase…</p>');
                setSaving(true);
                try {
                    const { data } = await api.post('v1/sales/trade-purchases/', {
                        supplier: sup!.id, date, bill_no: billNo.trim(), extra_disc: num(extraDisc), freight: num(freight), fare: num(fare), goods: num(goods), tax: num(tax),
                        paid: num(paid), staff: staffId || null,
                        card: num(cardAmt), card_acc: num(cardAmt) > 0 ? cardAcc : null, card_tax_pct: num(cardPct),
                        seller_name: sellerName.trim(), buyer_name: buyerName.trim(),
                        lines: lines.map((l) => ({ product: l.product.id, qty: l.qty, bonus: l.bonus, expiry_date: l.expiry,
                            pur_rate: l.pur, sale_rate: l.sale, retail_rate: l.retail })),
                    });
                    const parts: any[] = data.purchases || [];
                    toast.success(parts.length > 1
                        ? `Saved as ${parts.length} purchases, one per company: ${parts.map((x) => `${x.purchase_no} (${x.company || 'No company'})`).join(', ')}.`
                        : `Purchase ${data.purchase_no} saved${data.voucher_no ? ` — Voucher ${data.voucher_no}` : ''}.`, { duration: parts.length > 1 ? 8000 : 4000 });
                    const offlineSaved = String(data.id || '').startsWith('off-');
                    if (offlineSaved) toast('Saved on this PC (no internet). It is sent by itself when the internet is back — print it after that from View.', { duration: 8000, icon: '📴' });
                    setLastId(offlineSaved ? null : data.id);
                    if (print && offlineSaved) win?.close();
                    if (print && !offlineSaved) {
                        const url = `/admin/trade/purchase-invoice/${data.id}?print=1${prices ? '' : '&prices=0'}`;
                        if (win && !win.closed) win.location.href = url; else openPopup(url);
                    }
                    setVoucherNo(data.voucher_no || '');
                    resetForm();
                } catch (err: any) {
                    win?.close();
                    const d = err?.response?.data;
                    toast.error(String(d?.detail || (d && Object.values(d)[0]) || 'Could not save the purchase.'), { duration: 7000 });
                } finally { setSaving(false); }
            },
        });
    };

    // ── View Purchase Detail ──
    const [view, setView] = useState<null | { rows: any[] | null; filter: boolean }>(null);
    const [vNo, setVNo] = useState('');
    const [vFromOn, setVFromOn] = useState(false); const [vFrom, setVFrom] = useState(today);
    const [vToOn, setVToOn] = useState(false); const [vTo, setVTo] = useState(today);
    const runView = async () => {
        setView({ rows: null, filter: false });
        try {
            const params: any = {};
            if (vNo.trim()) params.purchase_no = vNo.trim();
            if (vSup) params.supplier = vSup.id;
            if (vFromOn) params.date_from = vFrom;
            if (vToOn) params.date_to = vTo;
            const { data } = await api.get('v1/sales/trade-purchases/', { params });
            setView({ rows: data, filter: false });
        } catch { toast.error('Could not load purchases.'); setView({ rows: [], filter: false }); }
    };
    const vRows = view?.rows || [];

    const closeWindow = () => askClose(closeTradeWindow, lines.length ? 'The purchase is not saved. Do you want to Close the Form ?' : undefined);
    const lbl = 'whitespace-nowrap text-[13px] font-bold text-[#1b1f4b]';
    const findBtn = 'h-8 shrink-0 rounded-md border-2 border-[#5c4a2a] bg-gradient-to-b from-[#fff1d6] to-[#f3d9a8] px-2.5 text-[13px] font-black text-[#3b2a10] shadow-sm hover:from-[#ffe7bd] active:translate-y-px';

    return (
        <div className="h-screen overflow-hidden bg-[#c9c9f9] font-sans text-slate-900">
            <FitStage width={1360} height={740} className="flex flex-col overflow-hidden">
            <div className="flex shrink-0 items-center gap-2 trade-titlebar border-b px-3 py-1.5">
                <span className="flex h-5 w-5 items-center justify-center rounded bg-emerald-600 text-[10px] font-black text-white">AQ</span>
                <span className="text-[13px] font-semibold text-slate-800">AL-QAVI TRADERS&nbsp;&nbsp;&nbsp;Trade 1.0&nbsp;&nbsp;( Purchase Product )</span>
            </div>

            <div className="flex min-h-0 flex-1 flex-col gap-1.5 px-2.5 pb-2 pt-1.5">
                {/* Title band */}
                <div className="flex h-[46px] shrink-0 items-center gap-3 rounded-md bg-gradient-to-r from-[#17469c] via-[#1f5bbf] to-[#2c74d6] px-3 shadow-sm">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded bg-white/95 text-[#17469c]"><PackagePlus size={20} strokeWidth={2.4} /></span>
                    <h1 className="shrink-0 text-[24px] font-black leading-none tracking-tight text-white">New Purchase Invoice</h1>
                    <span className="flex min-w-0 flex-1 items-center gap-2">
                        {voucherNo && <span className="shrink-0 rounded bg-black px-2 py-0.5 font-mono text-[14px] font-bold text-[#3cff5a]" title="Voucher of the last purchase saved">Voucher {voucherNo}</span>}
                        {billCompanies.length > 1 && <span className="min-w-0 truncate rounded bg-amber-100 px-2 py-0.5 text-[13px] font-semibold text-amber-900" title={billCompanies.join(', ')}>Saves as {billCompanies.length} purchases (one per company)</span>}
                    </span>
                    <button type="button" onClick={showHistory} className={BAND_BTN} title="Previous purchases of the product (or supplier)"><History size={15} /> Previous Purchase History</button>
                    <button type="button" onClick={() => setView({ rows: null, filter: true })} className={BAND_BTN}><List size={15} /> <span><span className="underline">V</span>iew</span></button>
                </div>

                {/* Supplier Information */}
                <Panel title="Supplier Information">
                    <div className="grid grid-cols-[92px_minmax(0,1.9fr)_96px_minmax(0,1fr)_92px_minmax(0,1fr)_92px_minmax(0,1fr)] items-center gap-x-2 gap-y-1">
                        <span className={ROW_LABEL}>Supplier</span>
                        <div className="flex min-w-0 items-center gap-1.5">
                            <button type="button" onClick={() => setFinder({ target: 'sup', q: '' })} className={findBtn}>Find</button>
                            <input value={supCode} onChange={(ev) => { setSupCode(ev.target.value); if (sup) setSup(null); }}
                                onKeyDown={(ev) => { if (ev.key === 'Enter') { ev.preventDefault(); resolveSup('sup'); } }} placeholder="Supplier ID" className={`${EDIT} w-[118px] shrink-0`} aria-label="Supplier ID" />
                            <ReadBox value={sup ? sup.name : ''} className="min-w-0 flex-1 !text-[15px] !font-bold" />
                        </div>
                        <span className={ROW_LABEL}>Purchase #</span>
                        <div className="flex h-8 items-center justify-center rounded-md border border-emerald-400 bg-[#c8fbc8] font-mono text-[17px] font-black tracking-wide text-[#1f2bd6]">{purNo}</div>
                        <span className={ROW_LABEL}>Date</span>
                        <input type="date" value={date} max={today()} onChange={(ev) => ev.target.value && setDate(ev.target.value)} className={`${EDIT} w-full`} aria-label="Purchase date" />
                        <span className={ROW_LABEL}>Bill No</span>
                        <input value={billNo} onChange={(ev) => setBillNo(ev.target.value)} maxLength={50} className={`${EDIT} w-full`} aria-label="Bill No" />

                        <span className={ROW_LABEL}>Extra Disc</span>
                        <input value={extraDisc} onChange={(ev) => setExtraDisc(ev.target.value.replace(/[^\d.]/g, ''))} className={`${EDIT} w-full text-right`} aria-label="Extra discount" />
                        <span className={ROW_LABEL} title="Freight (city to city)">Freight</span>
                        <input value={freight} onChange={(ev) => setFreight(ev.target.value.replace(/[^\d.]/g, ''))} title="Freight (city to city)" className={`${EDIT} w-full text-right`} aria-label="Freight" />
                        <span className={ROW_LABEL}>Fare</span>
                        <input value={fare} onChange={(ev) => setFare(ev.target.value.replace(/[^\d.]/g, ''))} className={`${EDIT} w-full text-right`} aria-label="Fare" />
                        <span className={ROW_LABEL}>Goods</span>
                        <input value={goods} onChange={(ev) => setGoods(ev.target.value.replace(/[^\d.]/g, ''))} className={`${EDIT} w-full text-right`} aria-label="Goods" />

                        <span className={ROW_LABEL}>Extra Tax</span>
                        <input value={tax} onChange={(ev) => setTax(ev.target.value.replace(/[^\d.]/g, ''))} className={`${EDIT} w-full text-right`} aria-label="Extra tax amount" />
                        <span className={ROW_LABEL}>Staff</span>
                        <select value={staffId} onChange={(ev) => setStaffId(ev.target.value)} className={`${COA_SELECT} !h-8 !w-full !text-[14px] !font-semibold`} aria-label="Staff">
                            <option value="">Select any one</option>
                            {staff.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                        </select>
                        <span className={ROW_LABEL}>Seller</span>
                        <input value={sellerName} onChange={(ev) => setSellerName(ev.target.value)} maxLength={150} placeholder="Who sold" className={`${EDIT} w-full`} aria-label="Seller" />
                        <span className={ROW_LABEL}>Buyer</span>
                        <input value={buyerName} onChange={(ev) => setBuyerName(ev.target.value)} maxLength={150} placeholder="Who bought" className={`${EDIT} w-full`} aria-label="Buyer" />
                    </div>
                </Panel>

                {/* Product Info | Purchase Totals */}
                <div className="grid shrink-0 grid-cols-[minmax(0,1fr)_470px] gap-2">
                    <Panel title="Product Info">
                        <div className="grid grid-cols-[100px_minmax(0,1fr)_92px_minmax(0,1fr)_92px_minmax(0,1.15fr)_108px_minmax(0,1fr)] items-center gap-x-2 gap-y-1">
                            <span className={ROW_LABEL}>Product</span>
                            <div className="col-span-5 flex min-w-0 items-center gap-1.5">
                                <button type="button" onClick={() => setFindProd(true)} className={findBtn}>Find</button>
                                <input ref={codeRef} value={code} onChange={(ev) => { setCode(ev.target.value); if (prod) setProd(null); }}
                                    onKeyDown={(ev) => { if (ev.key === 'Enter') { ev.preventDefault(); if (code.trim()) loadProduct(code.trim()); else setFindProd(true); } }}
                                    placeholder="PID / bar code" className={`${EDIT} w-[150px] shrink-0`} aria-label="Product code" />
                                <ReadBox value={pn(prod?.name)} className="min-w-0 flex-1 !text-[15px] !font-bold" />
                            </div>
                            <span className={ROW_LABEL}>Company</span>
                            <ReadBox value={prod?.company || ''} className="min-w-0" />

                            <span className={ROW_LABEL}>Qty (Ctn)</span>
                            <input id="pf-qtyc" ref={qtyCRef} value={e.qtyC} onChange={setF('qtyC')} onKeyDown={next('pf-qtyu')} disabled={!prod || !(prod.carton > 0)}
                                title={prod && !(prod.carton > 0) ? 'No carton size set (Product Detail › Carton)' : `${perCarton} pcs per carton`} className={`${SMALL} disabled:opacity-50`} aria-label="Quantity in cartons" />
                            <span className={ROW_LABEL}>Pur. Rate</span>
                            <input id="pf-pur" value={e.pur} onChange={setF('pur')} onKeyDown={next('pf-retail')} className={SMALL} aria-label="Purchase rate" />
                            <span className={ROW_LABEL}>Total Units</span>
                            <div className={RO}>{units ? fmt(units) : ''}</div>
                            <span className={ROW_LABEL}>Sub Total</span>
                            <div className={`${RO} !border-rose-300 !bg-[#ffc9c2] !font-black`}>{sub ? fmt(sub) : ''}</div>

                            <span className={ROW_LABEL}>Qty (U)</span>
                            <input id="pf-qtyu" value={e.qtyU} onChange={setF('qtyU')} onKeyDown={next('pf-bonus')} className={SMALL} aria-label="Quantity in units" />
                            <span className={ROW_LABEL}>Retail Rate</span>
                            <input id="pf-retail" value={e.retail} onChange={setF('retail')} onKeyDown={next('pf-sr')} className={SMALL} aria-label="Retail rate" />
                            <span className={ROW_LABEL}>Packing</span>
                            <div className={RO}>{prod ? `${prod.packing}${prod.carton ? ` / ${prod.carton}` : ''}` : ''}</div>
                            <span className={ROW_LABEL}>% Profit Retail</span>
                            <div className={`${RO} !border-indigo-300 !bg-[#c9d3ff]`}>{profitRetail ? `${fmt(profitRetail)}%` : ''}</div>

                            <span className={ROW_LABEL}>Bonus (U)</span>
                            <input id="pf-bonus" value={e.bonus} onChange={setF('bonus')} onKeyDown={next('pf-pur')} className={SMALL} aria-label="Bonus units" />
                            <span className={ROW_LABEL} title="Sale rate's discount on the retail rate">S.R %</span>
                            <input id="pf-sr" value={e.sr} onChange={setF('sr')} onKeyDown={next('pf-sale')} className={SMALL} aria-label="S.R percent" />
                            <span className={ROW_LABEL}>Stock</span>
                            <div className={`${RO} !border-emerald-400 !bg-[#bdf0b4] !font-bold`}>{prod ? fmt(num(prod.stock)) : ''}</div>
                            <span className={ROW_LABEL}>% Profit TP</span>
                            <div className={`${RO} !border-indigo-300 !bg-[#c9d3ff]`}>{profitTP ? `${fmt(profitTP)}%` : ''}</div>

                            <span className={ROW_LABEL} title="The whole value of the line — the Pur. Rate is worked out from it">Pur. Value</span>
                            <input id="pf-value" value={e.value} onChange={setF('value')} onKeyDown={next('pf-retail')} className={SMALL} aria-label="Purchase value" />
                            <span className={ROW_LABEL}>Sale Rate</span>
                            <input id="pf-sale" value={e.sale} onChange={setF('sale')} onKeyDown={next('add')} className={SMALL} aria-label="Sale rate" />
                            <label className={`${ROW_LABEL} flex cursor-pointer items-center gap-1.5`}>
                                <input type="checkbox" checked={expOn} onChange={(ev) => setExpOn(ev.target.checked)} title="Product has an expiry date" className="h-4 w-4 accent-[#3b3f8f]" />
                                Exp Date
                            </label>
                            <input type="date" value={exp} disabled={!expOn} onChange={(ev) => ev.target.value && setExp(ev.target.value)} aria-label="Expiry date"
                                className={`${FIELD} col-span-3 w-full ${expOn ? 'border-cyan-300 bg-[#d5fbff]' : 'border-slate-300 bg-[#ececf3] text-slate-500'}`} />
                        </div>
                    </Panel>

                    <Panel title="Purchase Totals" right={noSaleRate > 0 ? <span className="truncate text-[12px] font-bold normal-case text-red-700">{noSaleRate} line(s) without a Sale Rate — counted at cost</span> : undefined}>
                        <div className="grid grid-cols-[104px_minmax(0,1fr)_100px_minmax(0,1fr)] items-center gap-x-2 gap-y-1">
                            <span className={ROW_LABEL}>Amt Purchase</span>
                            <ReadBox value={fmt(amtPurchase)} className="justify-end !font-bold" />
                            <span className={ROW_LABEL}>Amt Bonus</span>
                            <ReadBox value={fmt(amtBonus)} className="justify-end !font-bold" />
                            <span className={`${ROW_LABEL} !text-[#9b1c1c]`}>Net Amount</span>
                            <ReadBox value={fmt(net)} className="justify-end !border-rose-300 !bg-[#ffc9c2] !text-[16px] !font-black" />
                            <span className={ROW_LABEL}>Balance</span>
                            <ReadBox value={sup ? fmt(balance) : fmt(net - num(paid) - num(cardAmt))} className="justify-end !border-amber-400 !bg-[#fff1a8] !text-[16px] !font-black" />
                            {/* Expected profit when it is sold at the Sale Rate — the free bonus included. */}
                            <span className={`${ROW_LABEL} !text-[#0b3fa8]`} title={`Sale value at the Sale Rate (bonus units included) ${fmt(saleValue)} less the Net Amount ${fmt(net)}`}>
                                Profit{billProfit && net > 0 ? ` (${fmt(billProfitPct)}%)` : ''}
                            </span>
                            <ReadBox value={fmt(billProfit)} className={`justify-end !border-indigo-300 !bg-[#c9d3ff] !font-black ${billProfit < 0 ? '!text-red-700' : '!text-[#0b3fa8]'}`} />
                            <span className={ROW_LABEL}>incl. Bonus</span>
                            <ReadBox value={fmt(bonusProfit > 0 ? bonusProfit : 0)} className="justify-end !border-indigo-300 !bg-[#c9d3ff] !font-bold !text-[#0b3fa8]" />
                            {lines.length > 0 && Math.round(billProfit) !== 0 && <div className="col-span-full -mt-0.5 truncate text-[10px] font-semibold leading-tight text-[#0b3fa8]">Profit: <Words inline v={billProfit} /></div>}
                            <span className={ROW_LABEL}>Paid Cash</span>
                            <input value={paid} onChange={(ev) => setPaid(ev.target.value.replace(/[^\d.]/g, ''))} placeholder="0" className={`${EDIT} w-full text-right`} aria-label="Paid cash" />
                            <span className={ROW_LABEL} title="Part of the bill paid with a company credit card">Paid by Card</span>
                            <input value={cardAmt} onChange={(ev) => setCardAmt(ev.target.value.replace(/[^\d.]/g, ''))} placeholder="0" title="Part of the bill paid with a company credit card" className={`${EDIT} w-full text-right`} aria-label="Paid by card" />
                            <span className={ROW_LABEL}>Card</span>
                            <select value={cardAcc} onChange={(ev) => setCardAcc(ev.target.value)} disabled={!cardAccounts.length} aria-label="Card (paid with)"
                                title={cardAccounts.length ? 'The card account is credited; the card tax goes to the Credit Card Profit & Loss' : 'No account with "Card" in its name in the Chart of Account'}
                                className={`${COA_SELECT} !h-8 !w-full !text-[13px] !font-semibold ${num(cardAmt) > 0 ? '' : 'opacity-70'}`}>
                                <option value="">{cardAccounts.length ? 'Select any one' : 'No card accounts'}</option>
                                {cardAccounts.map((a) => <option key={a.id} value={a.id}>{a.acc_id} {a.name}</option>)}
                            </select>
                            <span className={ROW_LABEL} title="Bank's tax on the card payment">Card Tax %</span>
                            <input value={cardPct} onChange={(ev) => setCardPct(ev.target.value.replace(/[^\d.]/g, ''))} title="Bank's tax on the card payment" className={`${EDIT} w-full text-right`} aria-label="Card tax percent" />
                        </div>
                    </Panel>
                </div>

                {/* Action buttons */}
                <div className="flex shrink-0 items-center gap-1.5 rounded-md border-2 border-[#8c2a2a] bg-[#f4e9e9] p-1">
                    <button type="button" onClick={addLine} disabled={!prod} className={BAR_BTN}><Plus size={17} className="text-emerald-700" /> <span><span className="underline">A</span>dd Item</span></button>
                    <button type="button" onClick={removeLine} disabled={sel < 0} className={BAR_BTN}><Trash2 size={15} className="text-red-700" /> <span><span className="underline">R</span>emove Selected</span></button>
                    <span className="mx-1 min-w-0 flex-1 truncate text-center text-[13px] font-bold text-slate-700" title={billCompanies.join(', ')}>
                        {lines.length ? `Total Products = ${fmt(totalPieces)}${totalBonus ? ` (+${fmt(totalBonus)} bonus)` : ''}` : ''}
                        {billCompanies.length === 1 ? `  ·  ${billCompanies[0]}` : ''}
                        {missing.length > 0 && <span className="font-semibold text-slate-500">{lines.length ? '  ·  ' : ''}To save, add {missing.join(' and ')}.</span>}
                    </span>
                    <button type="button" onClick={resetForm} className={BAR_BTN} title="Clear the form for a new purchase"><RotateCcw size={15} className="text-slate-700" /> New</button>
                    <button type="button" onClick={() => save()} disabled={saving || missing.length > 0} className={`${BAR_BTN} !border-emerald-700 !from-[#e4fbe4] !to-[#b9efb9]`}>
                        {saving ? <Loader2 size={15} className="animate-spin" /> : <><Save size={15} className="text-emerald-800" /> <span><span className="underline">S</span>ave</span></>}
                    </button>
                    <PrintChoiceButton className={BAR_BTN} choices={[
                        { label: 'Invoice — with prices', onClick: () => printInvoice(true), disabled: saving || (!lastId && missing.length > 0),
                          hint: lines.length ? 'Save and print the purchase invoice' : 'Print the last purchase saved' },
                        { label: 'Invoice — without prices', onClick: () => printInvoice(false), disabled: saving || (!lastId && missing.length > 0),
                          hint: 'Products, quantities, bonus and expiry only' },
                    ]} />
                    <button type="button" onClick={closeWindow} className={BAR_BTN}><X size={15} className="text-red-700" /> <span><span className="underline">C</span>lose</span></button>
                </div>

                {/* Lines */}
                <div className="min-h-0 flex-[3] overflow-auto rounded-md border border-slate-500 bg-[#c4c8d6] shadow-inner">
                    <table className="w-full table-fixed border-collapse bg-white text-[13.5px]">
                        <colgroup>{[4, 6.5, 20, 5.5, 5, 6.5, 5.5, 8.5, 7.5, 7.5, 7.5, 8.5, 7.5].map((w, i) => <col key={i} style={{ width: `${w}%` }} />)}</colgroup>
                        <thead className="sticky top-0 bg-gradient-to-b from-[#e8f0ff] to-[#c9d9f5] text-left text-[#0f2a5c]">
                            <tr>{['SNo', 'PID', 'Product Name', 'Carton', 'Pack', 'Qty(U)', 'Bonus', 'Exp.Date', 'Pur.Rate', 'Sale Rate', 'Retail.Rate', 'Sub Total', 'Profit'].map((h) => <th key={h} title={h === 'Profit' ? 'Sale Rate × (Qty + Bonus) − Pur.Rate × Qty' : undefined} className={`whitespace-nowrap border-b border-r border-slate-400 px-1.5 py-1.5 font-bold ${h === 'Profit' ? 'text-[#0b5fd6]' : ''}`}>{h}</th>)}</tr>
                        </thead>
                        <tbody>
                            {lines.map((l, i) => (
                                <tr key={i} onClick={() => setSel(i)} className={`cursor-pointer tabular-nums ${sel === i ? 'bg-[#2f5bd3] text-white' : i % 2 ? 'bg-[#f6f7ff] hover:bg-indigo-50' : 'hover:bg-indigo-50'}`}>
                                    {[i + 1, l.product.code, pn(l.product.name), cartonsOf(l) || '', l.product.packing, fmt(l.qty), l.bonus || '', dmy(l.expiry),
                                      fmt(l.pur), fmt(l.sale), fmt(l.retail), fmt(l.qty * l.pur), lineProfit(l) === null ? '—' : fmt(lineProfit(l)!)].map((v, k) => (
                                        <td key={k} title={tip(v)} className={`overflow-hidden text-ellipsis whitespace-nowrap border-b border-r border-slate-300 px-1.5 py-1 ${k === 2 ? 'font-bold' : ''} ${k >= 3 && k !== 7 ? 'text-right' : ''} ${k === 12 && sel !== i ? `font-bold ${(lineProfit(l) ?? 0) < 0 ? 'text-red-600' : 'text-[#0b5fd6]'}` : k === 12 ? 'font-bold' : ''}`}>{v}</td>
                                    ))}
                                </tr>
                            ))}
                            {!lines.length && <tr><td colSpan={13} className="px-3 py-3 text-center text-slate-500">Find the product, enter quantity and rates, press Add Item.</td></tr>}
                        </tbody>
                    </table>
                </div>

                {/* Previous purchase history */}
                <div className="min-h-0 flex-[2] overflow-auto rounded-md border border-slate-500 bg-[#c4c8d6]">
                    <table className="w-full table-fixed border-collapse bg-[#ffffcf] text-[13px]">
                        <colgroup>{[10, 8.5, 18, 6.5, 20, 6, 6, 8.5, 8, 8.5].map((w, i) => <col key={i} style={{ width: `${w}%` }} />)}</colgroup>
                        <thead className="sticky top-0 bg-[#ffe1b8] text-left">
                            <tr>{['Pur.Inv', 'Date', 'Supplier', 'PID', 'Product Name', 'Qty', 'Bonus', 'Exp.Date', 'Pur.Rate', 'Sale Rate'].map((h) => <th key={h} className="whitespace-nowrap border-b border-r border-slate-400 px-1.5 py-1 font-bold">{h}</th>)}</tr>
                        </thead>
                        <tbody>
                            {history.map((h, i) => (
                                <tr key={i} className="tabular-nums">
                                    {[h.purchase_no, dmy(h.date), h.supplier, h.pid, pn(h.name), fmt(num(h.qty)), num(h.bonus) || '', dmy(h.expiry_date), fmt(num(h.pur_rate)), fmt(num(h.sale_rate))].map((v, k) => (
                                        <td key={k} title={tip(v)} className={`overflow-hidden text-ellipsis whitespace-nowrap border-b border-r border-slate-300 px-1.5 py-0.5 ${k >= 5 && k !== 7 ? 'text-right' : ''}`}>{v}</td>
                                    ))}
                                </tr>
                            ))}
                            {!history.length && <tr><td colSpan={10} className="px-3 py-2 text-center text-slate-600">Previous purchases of the product (or supplier) show here{history.length === 0 ? ' — Previous Purchase History' : ''}.</td></tr>}
                        </tbody>
                    </table>
                </div>
                {history.length > 0 && <div className="-mt-1 shrink-0 text-[12.5px] font-semibold text-[#1f2bd6]">Previous purchases of {histLabel}: {history.length} line(s)</div>}
            </div>

            </FitStage>

            {findProd && (
                <ReturnFindProductWindow companies={companies} askClose={askClose}
                    onPick={(r) => { setFindProd(false); loadProduct(r.pid); }} onClose={() => setFindProd(false)}
                    onAddNew={() => openPopup('/admin/trade/product-detail')} />
            )}

            {finder && (
                <FindAccountWindow accounts={supAccounts} cashOnly={false} initial={finder.q} askClose={askClose}
                    onPick={(a) => pickSup(a, finder.target)} onClose={() => setFinder(null)}
                    onAddNew={() => openPopup('/admin/trade/chart-of-account')} />
            )}

            {view && (
                <Modal title="Purchase Product" onClose={() => askClose(() => setView(null))} full>
                    <div className="relative flex min-h-0 flex-1 flex-col gap-2 bg-[#c9c9f9] p-3">
                        <div className="min-h-0 flex-1 overflow-auto rounded border border-slate-500 bg-[#8a8a8a]">
                            <table className="w-full min-w-[1150px] table-fixed border-collapse bg-white text-[12px]">
                                <colgroup>{[9, 7.5, 7, 15, 6, 19, 5.5, 5, 7.5, 7, 7, 8.5].map((w, i) => <col key={i} style={{ width: `${w}%` }} />)}</colgroup>
                                <thead className="sticky top-0 z-10 bg-gradient-to-b from-white to-[#e9e9f1] text-left">
                                    <tr>{['Pur.Inv', 'Date', 'Bill.No', 'Supplier', 'PID', 'Product Name', 'Qty', 'Bonus', 'Exp.Date', 'Pur.Rate', 'Sale Rate', 'Sub Total'].map((h) => <th key={h} className="whitespace-nowrap border-b border-r border-slate-400 px-1.5 py-1.5 font-semibold">{h}</th>)}</tr>
                                </thead>
                                <tbody>
                                    {vRows.map((r, i) => (
                                        <tr key={i} className={`tabular-nums ${i > 0 && vRows[i - 1].purchase_no !== r.purchase_no ? 'border-t-2 border-t-slate-400' : ''}`}>
                                            {[r.purchase_no, dmy(r.date), r.bill_no, r.supplier, r.pid, pn(r.name), fmt(num(r.qty)), num(r.bonus) || '', dmy(r.expiry_date), fmt(num(r.pur_rate)), fmt(num(r.sale_rate)), fmt(num(r.sub_total))].map((v, k) => (
                                                <td key={k} title={tip(v)} className={`overflow-hidden text-ellipsis whitespace-nowrap border-b border-r border-slate-300 px-1.5 py-1 ${k >= 6 && k !== 8 ? 'text-right' : ''}`}>{v}</td>
                                            ))}
                                        </tr>
                                    ))}
                                    {view.rows && !vRows.length && <tr><td colSpan={12} className="px-3 py-6 text-center text-slate-500">No purchases for this search.</td></tr>}
                                    {!view.rows && !view.filter && <tr><td colSpan={12} className="px-3 py-6 text-center text-slate-500">Loading…</td></tr>}
                                </tbody>
                            </table>
                        </div>
                        <div className="flex shrink-0 flex-wrap items-center gap-3">
                            <ReadBox value={<span className="text-[#1f2bd6]">Total Records = {vRows.length}</span>} className="w-[220px]" />
                            <span className={`${LABEL} text-[15px]`}>Total</span>
                            <div className={`${FIELD} flex h-9 w-[180px] items-center justify-end border-sky-300 bg-[#c9f6ff] font-bold`}>{fmt(vRows.reduce((s, r) => s + num(r.sub_total), 0))}</div>
                            <span className="flex-1" />
                            <button type="button" onClick={() => setView({ rows: view.rows, filter: true })} className={ACTION_BTN}>Search</button>
                            <button type="button" onClick={() => { setView(null); resetForm(); }} className={ACTION_BTN}><span>Add <span className="underline">N</span>ew</span></button>
                            <button type="button" onClick={() => askClose(() => setView(null))} className={ACTION_BTN}><span className="underline">C</span>ancel</button>
                        </div>

                        {view.filter && (
                            <div className="absolute inset-0 flex items-center justify-center bg-slate-900/20">
                                <fieldset className="w-[620px] rounded-md border-2 border-[#1f2bd6] bg-[#e4e4fb] px-6 pb-5 pt-1 shadow-xl">
                                    <legend className="px-2 text-[16px] font-bold text-[#1f2bd6]">View Purchase Detail</legend>
                                    <div className="grid grid-cols-[130px_auto_1fr] items-center gap-x-3 gap-y-3">
                                        <span className={`${LABEL} text-[15px]`}>Pur.Inv ID</span><span />
                                        <input autoFocus value={vNo} onChange={(ev) => setVNo(ev.target.value)} onKeyDown={(ev) => { if (ev.key === 'Enter') runView(); }}
                                            placeholder="All" className={`${EDIT} w-full`} />
                                        <button type="button" onClick={() => setFinder({ target: 'view', q: '' })} className={findBtn}>Find Supp</button>
                                        <span />
                                        <div className="flex gap-2">
                                            <input value={vSupCode} onChange={(ev) => { setVSupCode(ev.target.value); if (vSup) setVSup(null); }}
                                                onKeyDown={(ev) => { if (ev.key === 'Enter') { ev.preventDefault(); resolveSup('view'); } }} placeholder="Any supplier" className={`${EDIT} w-[130px]`} />
                                            <ReadBox value={vSup ? vSup.name : ''} className="flex-1" />
                                        </div>
                                        <span className={`${LABEL} text-[15px]`}>From Date</span>
                                        <input type="checkbox" checked={vFromOn} onChange={(ev) => setVFromOn(ev.target.checked)} className="h-4 w-4 accent-[#3b3f8f]" />
                                        <input type="date" value={vFrom} disabled={!vFromOn} onChange={(ev) => ev.target.value && setVFrom(ev.target.value)}
                                            className={`${FIELD} w-full ${vFromOn ? 'border-emerald-300 bg-[#e3fbe3]' : 'border-slate-300 bg-[#ececf3] text-slate-500'}`} />
                                        <span className={`${LABEL} text-[15px]`}>To Date</span>
                                        <input type="checkbox" checked={vToOn} onChange={(ev) => setVToOn(ev.target.checked)} className="h-4 w-4 accent-[#3b3f8f]" />
                                        <input type="date" value={vTo} disabled={!vToOn} onChange={(ev) => ev.target.value && setVTo(ev.target.value)}
                                            className={`${FIELD} w-full ${vToOn ? 'border-emerald-300 bg-[#e3fbe3]' : 'border-slate-300 bg-[#ececf3] text-slate-500'}`} />
                                    </div>
                                    <div className="mt-4 flex justify-end gap-2">
                                        {view.rows && <button type="button" onClick={() => setView({ rows: view.rows, filter: false })} className={ACTION_BTN}>Back</button>}
                                        <button type="button" onClick={runView} className={ACTION_BTN}><span className="underline">O</span>K</button>
                                    </div>
                                </fieldset>
                            </div>
                        )}
                    </div>
                </Modal>
            )}

            {ask && <ConfirmBox msg={ask.msg} onNo={() => setAsk(null)} onYes={() => { const fn = ask.yes; setAsk(null); fn(); }} />}
        </div>
    );
}
