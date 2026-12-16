"use client";

/*
 * Trade 1.0 — Delivery.
 *
 * The bills of a day (or dates) with the boy who took them to the shop. Tick bills to
 * set their delivery boy, or mark them Delivered / Not delivered when he comes back.
 * Goods brought back are entered as a Sale Return against the bill — the window then
 * shows the bill as Returned / Part returned by itself.
 */

import { useEffect, useMemo, useState } from 'react';
import { Loader2 } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '@/lib/axios';
import { openPopup } from '@/lib/popup';
import { ConfirmBox, EDIT, ACTION_BTN, COA_SELECT, closeTradeWindow } from '@/components/trade/TradeSaleInvoice';
import TradeWinShell, { TH, TD, num, fmt, today, dmy, errText } from '@/components/trade/TradeWinShell';

type Row = {
    id: string; invoice: string; date: string; acc_id: string; shop: string; area: string; pcs: number; amount: string;
    staff: number | null; boy: string; saleman: string; status: string; state: string; ret_pcs: number; ret_amount: string; returns: string;
};
const IN = `${EDIT} h-8 !text-[13.5px] !font-normal`;
const SEL = `${COA_SELECT} h-8 !text-[13.5px] !font-normal`;
const TONE: Record<string, string> = {
    Delivered: 'bg-emerald-100 text-emerald-800', Sent: 'bg-amber-100 text-amber-900', 'Not delivered': 'bg-red-100 text-red-800',
    Returned: 'bg-red-100 text-red-800', 'Part returned': 'bg-orange-100 text-orange-800',
};

export default function TradeDelivery() {
    const [ask, setAsk] = useState<null | { msg: string; yes: () => void }>(null);
    const [staff, setStaff] = useState<{ id: string; name: string }[]>([]);
    const [from, setFrom] = useState(today);
    const [to, setTo] = useState(today);
    const [boy, setBoy] = useState('');
    const [rows, setRows] = useState<Row[] | null>(null);
    const [sel, setSel] = useState<Set<string>>(new Set());
    const [setTo_, setSetTo] = useState('');
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        api.get('v1/sales/orders/staff_list/').then(({ data }) => setStaff((data || []).filter((x: any) => x.status === 'active')
            .map((x: any) => ({ id: String(x.id), name: x.name })))).catch(() => setStaff([]));
    }, []);
    const load = () => {
        setRows(null);
        api.get('v1/sales/trade-delivery/', { params: { date_from: from, date_to: to, ...(boy ? { staff: boy } : {}) } })
            .then(({ data }) => { setRows(data); setSel(new Set()); })
            .catch((err) => { setRows([]); toast.error(errText(err, 'Could not load the bills.')); });
    };
    useEffect(() => { load(); }, [from, to, boy]); // eslint-disable-line react-hooks/exhaustive-deps

    const ticked = (rows || []).filter((r) => sel.has(r.id));
    const toggle = (id: string) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
    const all = !!rows?.length && rows.every((r) => sel.has(r.id));
    const post = async (url: string, body: any, done: string) => {
        if (!ticked.length) { toast.error('Tick the bills first.'); return; }
        setBusy(true);
        try { const { data } = await api.post(url, { orders: ticked.map((r) => r.id), ...body }); toast.success(`${data.updated} bill(s) ${done}.`); load(); }
        catch (err) { toast.error(errText(err)); } finally { setBusy(false); }
    };
    const assign = () => {
        const name = staff.find((s) => s.id === setTo_)?.name;
        setAsk({
            msg: setTo_ ? `Set ${name} as the delivery boy on ${ticked.length} bill(s)?` : `Remove the delivery boy from ${ticked.length} bill(s)?`,
            yes: () => post('v1/sales/trade-delivery/assign/', { staff: setTo_ || null }, setTo_ ? `given to ${name}` : 'cleared'),
        });
    };
    const mark = (status: string, label: string) => post('v1/sales/trade-delivery/mark/', { status }, label);

    const sums = useMemo(() => {
        const r = rows || [];
        const by = (st: string) => r.filter((x) => x.state === st).length;
        return {
            bills: r.length, pcs: r.reduce((s, x) => s + x.pcs, 0), amount: r.reduce((s, x) => s + num(x.amount), 0),
            back: r.reduce((s, x) => s + num(x.ret_amount), 0), delivered: by('Delivered'), sent: by('Sent'),
            returned: by('Returned') + by('Part returned') + by('Not delivered'),
        };
    }, [rows]);

    return (
        <TradeWinShell title="Delivery" width={1280} height={740} bg="#e2ecf5">
            <div className="flex shrink-0 flex-wrap items-center gap-3 rounded-md border border-[#9db6d8] bg-white/50 px-4 py-2.5 text-[14px]">
                <span className="font-semibold text-[#1b1f4b]">From</span>
                <input type="date" value={from} max={today()} onChange={(e) => e.target.value && setFrom(e.target.value)} className={`${IN} w-[160px]`} />
                <span className="font-semibold text-[#1b1f4b]">To</span>
                <input type="date" value={to} max={today()} onChange={(e) => e.target.value && setTo(e.target.value)} className={`${IN} w-[160px]`} />
                <span className="ml-3 font-semibold text-[#1b1f4b]">Delivery Boy</span>
                <select value={boy} onChange={(e) => setBoy(e.target.value)} className={`${SEL} !w-[220px]`}>
                    <option value="">All bills</option>
                    <option value="none">— No boy set —</option>
                    {staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
                <button type="button" onClick={() => openPopup(`/admin/trade/reports?cat=413&report=delivery_report&from=${from}&to=${to}`)} className={`${ACTION_BTN} ml-auto`}>Delivery Report</button>
            </div>

            <div className="min-h-0 flex-1 overflow-auto rounded border border-slate-500 bg-white">
                <table className="w-full table-fixed border-collapse text-[13.5px]">
                    <colgroup>
                        <col style={{ width: 34 }} /><col style={{ width: 104 }} /><col style={{ width: 130 }} /><col /><col style={{ width: 120 }} />
                        <col style={{ width: 60 }} /><col style={{ width: 100 }} /><col style={{ width: 130 }} /><col style={{ width: 120 }} /><col style={{ width: 150 }} />
                    </colgroup>
                    <thead className="sticky top-0 z-10 bg-gradient-to-b from-white to-[#e9e9f1] text-left">
                        <tr>
                            <th className={TH}><input type="checkbox" checked={all} onChange={() => setSel(all ? new Set() : new Set((rows || []).map((r) => r.id)))} className="h-4 w-4" /></th>
                            {['Date', 'Invoice', 'Shop', 'Area', 'Pcs', 'Amount', 'Delivery Boy', 'Status', 'Returned'].map((h, i) =>
                                <th key={h} className={`${TH} ${i === 4 || i === 5 ? 'text-right' : ''}`}>{h}</th>)}
                        </tr>
                    </thead>
                    <tbody>
                        {(rows || []).map((r) => (
                            <tr key={r.id} onClick={() => toggle(r.id)} className={`cursor-pointer tabular-nums ${sel.has(r.id) ? 'bg-indigo-100' : 'hover:bg-indigo-50'}`}>
                                <td className={TD}><input type="checkbox" checked={sel.has(r.id)} readOnly className="h-4 w-4" /></td>
                                <td className={TD}>{dmy(r.date)}</td>
                                <td className={`${TD} font-mono`}>{r.invoice}</td>
                                <td className={TD} title={`${r.acc_id} ${r.shop}`}>{r.shop}</td>
                                <td className={TD}>{r.area}</td>
                                <td className={`${TD} text-right`}>{r.pcs}</td>
                                <td className={`${TD} text-right`}>{fmt(num(r.amount))}</td>
                                <td className={TD}>{r.boy || <span className="text-slate-400">not set</span>}</td>
                                <td className={TD}><span className={`rounded px-2 py-0.5 text-[12.5px] font-semibold ${TONE[r.state] || ''}`}>{r.state}</span></td>
                                <td className={TD} title={r.returns}>{num(r.ret_amount) ? `${r.ret_pcs} pcs · ${fmt(num(r.ret_amount))}` : ''}</td>
                            </tr>
                        ))}
                        {rows && !rows.length && <tr><td colSpan={10} className="px-3 py-6 text-center text-slate-500">No bills in these dates.</td></tr>}
                        {!rows && <tr><td colSpan={10} className="px-3 py-6 text-center text-slate-500"><Loader2 size={16} className="mr-2 inline animate-spin" />Loading…</td></tr>}
                    </tbody>
                </table>
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-x-5 gap-y-1 text-[13.5px] text-slate-700">
                <span><b>{sums.bills}</b> bills · <b>{sums.pcs}</b> pcs · <b>{fmt(sums.amount)}</b></span>
                <span className="text-emerald-700">Delivered <b>{sums.delivered}</b></span>
                <span className="text-amber-800">Not reported <b>{sums.sent}</b></span>
                <span className="text-red-700">Returned / not delivered <b>{sums.returned}</b>{sums.back ? ` (${fmt(sums.back)})` : ''}</span>
                <span className="ml-auto text-[12.5px] text-slate-500">Goods brought back: make a Sale Return on the bill — it shows here as Returned.</span>
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-2 rounded-md border border-[#9db6d8] bg-white/50 px-3 py-2">
                <span className="text-[13.5px] font-semibold text-[#1b1f4b]">{ticked.length} ticked:</span>
                <select value={setTo_} onChange={(e) => setSetTo(e.target.value)} className={`${SEL} !w-[200px]`}>
                    <option value="">(no boy)</option>
                    {staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
                <button type="button" disabled={busy || !ticked.length} onClick={assign} className={ACTION_BTN}>Set Delivery Boy</button>
                <span className="mx-1 h-6 w-px bg-slate-300" />
                <button type="button" disabled={busy || !ticked.length} onClick={() => mark('delivered', 'marked Delivered')}
                    className={`${ACTION_BTN} !border-emerald-400 !from-[#e6fbe9] !to-[#bfeec8]`}>Delivered</button>
                <button type="button" disabled={busy || !ticked.length} onClick={() => mark('not_delivered', 'marked Not delivered')}
                    className={`${ACTION_BTN} !border-red-300 !from-[#ffecec] !to-[#ffcaca]`}>Not delivered</button>
                <button type="button" disabled={busy || !ticked.length} onClick={() => mark('', 'set back to Sent')} className={ACTION_BTN}>Clear</button>
                <button type="button" onClick={() => setAsk({ msg: 'Do you want to Close the Form ?', yes: closeTradeWindow })} className={`${ACTION_BTN} ml-auto`}><span className="underline">C</span>lose</button>
            </div>
            {ask && <ConfirmBox msg={ask.msg} onNo={() => setAsk(null)} onYes={() => { const fn = ask.yes; setAsk(null); fn(); }} />}
        </TradeWinShell>
    );
}
