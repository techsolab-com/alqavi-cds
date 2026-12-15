"use client";

/*
 * Trade 1.0 — Salesman Targets, Salary & Commission.
 *
 * One row per salesman: the month's sale target, the basic salary and the
 * commission % on net sale. The reports "Target vs Achievement" and
 * "Salary Sheet" work these out for the month.
 */

import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '@/lib/axios';
import { openPopup } from '@/lib/popup';
import { ConfirmBox, EDIT, ACTION_BTN, closeTradeWindow } from '@/components/trade/TradeSaleInvoice';
import TradeWinShell, { TH, TD, num, fmt, errText } from '@/components/trade/TradeWinShell';

type Row = { staff: number; name: string; status: string; target: string; basic_salary: string; commission_pct: string };
const IN = `${EDIT} h-7 w-full text-right !text-[13px] !font-normal`;
const thisMonth = () => new Date().toISOString().slice(0, 7);

export default function TradeTargets() {
    const [ask, setAsk] = useState<null | { msg: string; yes: () => void }>(null);
    const [month, setMonth] = useState(thisMonth);
    const [rows, setRows] = useState<Row[] | null>(null);
    const [dirty, setDirty] = useState(false);
    const [saving, setSaving] = useState(false);

    const load = (m: string) => {
        setRows(null);
        api.get('v1/sales/trade-targets/', { params: { month: m } })
            .then(({ data }) => { setRows((data.rows || []).filter((r: Row) => r.status === 'active' || num(r.target) || num(r.basic_salary))); setDirty(false); })
            .catch(() => setRows([]));
    };
    useEffect(() => { load(month); }, [month]);

    const change = (i: number, k: keyof Row, v: string) => { setRows((rs) => rs && rs.map((r, j) => (j === i ? { ...r, [k]: v.replace(/[^\d.]/g, '') } : r))); setDirty(true); };
    const save = async () => {
        if (!rows || saving) return;
        setSaving(true);
        try {
            await api.post('v1/sales/trade-targets/', { month, rows: rows.map((r) => ({ staff: r.staff, target: r.target, basic_salary: r.basic_salary, commission_pct: r.commission_pct })) });
            toast.success('Saved.'); setDirty(false);
        } catch (err) { toast.error(errText(err), { duration: 7000 }); } finally { setSaving(false); }
    };
    const report = (key: string) => {
        const [y, m] = month.split('-').map(Number);
        const last = new Date(y, m, 0).getDate();
        openPopup(`/admin/trade/reports?cat=413&report=${key}&from=${month}-01&to=${month}-${String(last).padStart(2, '0')}`);
    };
    const total = (k: keyof Row) => (rows || []).reduce((s, r) => s + num(r[k]), 0);

    return (
        <TradeWinShell title="Salesman Targets & Salary" width={980} height={640} bg="#e3e9f7">
            <div className="flex shrink-0 items-center gap-3">
                <span className="text-[14px] text-[#1b1f4b]">Month</span>
                <input type="month" value={month} onChange={(e) => {
                    const v = e.target.value; if (!v) return;
                    if (dirty) setAsk({ msg: 'The changes are not saved. Change the month anyway?', yes: () => setMonth(v) }); else setMonth(v);
                }} className={`${EDIT} h-8 w-[180px] !text-[13px] !font-normal`} />
                <span className="ml-auto text-[12px] text-slate-600">Target is for the month. Salary and commission stay until you change them.</span>
            </div>

            <div className="min-h-0 flex-1 overflow-auto rounded border border-slate-500 bg-white">
                <table className="w-full table-fixed border-collapse text-[13px]">
                    <colgroup><col style={{ width: '40%' }} /><col /><col /><col /></colgroup>
                    <thead className="sticky top-0 bg-gradient-to-b from-white to-[#e9e9f1] text-left">
                        <tr><th className={TH}>Salesman</th><th className={`${TH} text-right`}>Sale Target (Rs)</th><th className={`${TH} text-right`}>Basic Salary (Rs)</th><th className={`${TH} text-right`}>Commission % on net sale</th></tr>
                    </thead>
                    <tbody>
                        {(rows || []).map((r, i) => (
                            <tr key={r.staff} className="hover:bg-indigo-50">
                                <td className={TD}>{r.name}{r.status !== 'active' && <span className="ml-2 text-[11px] text-slate-400">(inactive)</span>}</td>
                                {(['target', 'basic_salary', 'commission_pct'] as const).map((k) => (
                                    <td key={k} className="border-b border-r border-slate-300 px-1 py-0.5">
                                        <input value={r[k] || ''} onChange={(e) => change(i, k, e.target.value)} placeholder={k === 'target' ? 'no target' : ''} className={IN} />
                                    </td>
                                ))}
                            </tr>
                        ))}
                        {rows && !rows.length && <tr><td colSpan={4} className="px-3 py-4 text-center text-slate-500">No active salesmen. Add them in File › Sale Man.</td></tr>}
                        {!rows && <tr><td colSpan={4} className="px-3 py-4 text-center text-slate-500">Loading…</td></tr>}
                    </tbody>
                    {rows && rows.length > 0 && (
                        <tfoot className="sticky bottom-0 bg-[#e9e9f1] font-semibold">
                            <tr><td className={TD}>Total</td><td className={`${TD} text-right`}>{fmt(total('target'))}</td><td className={`${TD} text-right`}>{fmt(total('basic_salary'))}</td><td className={TD} /></tr>
                        </tfoot>
                    )}
                </table>
            </div>

            <div className="flex shrink-0 items-center justify-end gap-3">
                <button type="button" onClick={() => report('target_achievement')} className={`${ACTION_BTN} mr-0`}>Target vs Achievement</button>
                <button type="button" onClick={() => report('salary_sheet')} className={`${ACTION_BTN} mr-auto`}>Salary Sheet</button>
                <button type="button" onClick={save} disabled={!rows || saving} className={ACTION_BTN}>
                    {saving ? <Loader2 size={14} className="animate-spin" /> : <><span className="underline">S</span>ave</>}
                </button>
                <button type="button" onClick={() => setAsk({ msg: dirty ? 'The changes are not saved. Do you want to Close the Form ?' : 'Do you want to Close the Form ?', yes: closeTradeWindow })}
                    className={ACTION_BTN}><span className="underline">C</span>ancel</button>
            </div>
            {ask && <ConfirmBox msg={ask.msg} onNo={() => setAsk(null)} onYes={() => { const fn = ask.yes; setAsk(null); fn(); }} />}
        </TradeWinShell>
    );
}
