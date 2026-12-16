"use client";

/*
 * Trade 1.0 — Staff Attendance.
 *
 * A month: one row per staff member, one box per day. Click a box to go
 * P (present) → A (absent) → L (leave) → H (half day) → empty. "All present"
 * fills the chosen day for everyone still empty. Save stores the changed days.
 * Salary for the month = monthly salary ÷ days in the month × (present + leave + ½ half days).
 */

import { useEffect, useMemo, useState } from 'react';
import { Loader2 } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '@/lib/axios';
import { openPopup } from '@/lib/popup';
import { ConfirmBox, EDIT, ACTION_BTN, closeTradeWindow } from '@/components/trade/TradeSaleInvoice';
import TradeWinShell, { num, fmt, today, errText } from '@/components/trade/TradeWinShell';

type Staff = { id: number; name: string; status: string; basic_salary: string };
const NEXT: Record<string, string> = { '': 'P', P: 'A', A: 'L', L: 'H', H: '' };
const TONE: Record<string, string> = {
    P: 'bg-emerald-500 text-white', A: 'bg-red-500 text-white', L: 'bg-sky-500 text-white', H: 'bg-amber-400 text-slate-900', '': 'bg-white text-slate-300',
};
const thisMonth = () => today().slice(0, 7);

export default function TradeAttendance() {
    const [ask, setAsk] = useState<null | { msg: string; yes: () => void }>(null);
    const [month, setMonth] = useState(thisMonth);
    const [days, setDays] = useState(30);
    const [staff, setStaff] = useState<Staff[] | null>(null);
    const [marks, setMarks] = useState<Record<string, Record<string, string>>>({});
    const [orig, setOrig] = useState<Record<string, Record<string, string>>>({});
    const [day, setDay] = useState(() => String(new Date().getDate()));
    const [saving, setSaving] = useState(false);

    const load = (m: string) => {
        setStaff(null);
        api.get('v1/sales/trade-attendance/', { params: { month: m } }).then(({ data }) => {
            setDays(data.days);
            setStaff((data.staff || []).filter((s: Staff) => s.status === 'active' || data.marks[String(s.id)]));
            setMarks(data.marks || {}); setOrig(data.marks || {});
        }).catch(() => { setStaff([]); toast.error('Could not load the attendance.'); });
    };
    useEffect(() => { load(month); }, [month]);

    const [y, mo] = month.split('-').map(Number);
    const isFuture = (d: number) => `${month}-${String(d).padStart(2, '0')}` > today();
    const weekday = (d: number) => new Date(y, mo - 1, d).getDay();   // 5 = Friday
    const get = (sid: number, d: number) => marks[String(sid)]?.[String(d)] || '';
    const set = (sid: number, d: number, v: string) => setMarks((m) => ({ ...m, [String(sid)]: { ...(m[String(sid)] || {}), [String(d)]: v } }));
    const changes = useMemo(() => {
        const out: { date: string; staff: number; status: string }[] = [];
        for (const s of staff || []) for (let d = 1; d <= days; d++) {
            const a = marks[String(s.id)]?.[String(d)] || '', b = orig[String(s.id)]?.[String(d)] || '';
            if (a !== b) out.push({ date: `${month}-${String(d).padStart(2, '0')}`, staff: s.id, status: a });
        }
        return out;
    }, [marks, orig, staff, days, month]);

    const allPresent = () => {
        const d = Number(day);
        if (!d || d > days || isFuture(d)) { toast.error('Pick a day of this month, not in the future.'); return; }
        setMarks((m) => {
            const n = { ...m };
            for (const s of staff || []) if (s.status === 'active' && !(n[String(s.id)]?.[String(d)])) n[String(s.id)] = { ...(n[String(s.id)] || {}), [String(d)]: 'P' };
            return n;
        });
    };
    const save = async () => {
        if (!changes.length || saving) return;
        setSaving(true);
        try {
            const byDate = new Map<string, { staff: number; status: string }[]>();
            for (const c of changes) byDate.set(c.date, [...(byDate.get(c.date) || []), { staff: c.staff, status: c.status }]);
            for (const [date, rows] of Array.from(byDate.entries())) await api.post('v1/sales/trade-attendance/', { date, rows });
            toast.success(`Saved ${changes.length} change(s).`);
            setOrig(marks);
        } catch (err) { toast.error(errText(err)); } finally { setSaving(false); }
    };
    const count = (sid: number, v: string) => { let n = 0; for (let d = 1; d <= days; d++) if (get(sid, d) === v) n++; return n; };
    const earned = (s: Staff) => {
        const b = num(s.basic_salary);
        if (!b) return '';
        const p = count(s.id, 'P'), l = count(s.id, 'L'), h = count(s.id, 'H'), a = count(s.id, 'A');
        if (!(p + l + h + a)) return '';
        return fmt(Math.round((b / days) * (p + l + h / 2)));
    };
    const changeMonth = (v: string) => {
        if (!v) return;
        if (changes.length) setAsk({ msg: 'The changes are not saved. Change the month anyway?', yes: () => setMonth(v) }); else setMonth(v);
    };
    const W = 27;   // day box width

    return (
        <TradeWinShell title="Staff Attendance" width={1360} height={720} bg="#e8edf6">
            <div className="flex shrink-0 flex-wrap items-center gap-3 text-[14px]">
                <span className="font-semibold text-[#1b1f4b]">Month</span>
                <input type="month" value={month} onChange={(e) => changeMonth(e.target.value)} className={`${EDIT} h-8 w-[180px] !text-[13.5px] !font-normal`} />
                <span className="ml-4 font-semibold text-[#1b1f4b]">Day</span>
                <input value={day} onChange={(e) => setDay(e.target.value.replace(/\D/g, '').slice(0, 2))} className={`${EDIT} h-8 w-[56px] text-center !text-[13.5px]`} />
                <button type="button" onClick={allPresent} className={ACTION_BTN}>All present on this day</button>
                <span className="ml-auto flex items-center gap-2 text-[13px]">
                    {(['P', 'A', 'L', 'H'] as const).map((k) => (
                        <span key={k} className="flex items-center gap-1"><span className={`flex h-5 w-5 items-center justify-center rounded text-[11px] font-bold ${TONE[k]}`}>{k}</span>
                            {{ P: 'Present', A: 'Absent', L: 'Leave', H: 'Half day' }[k]}</span>
                    ))}
                    <span className="text-slate-500">· click a box to change</span>
                </span>
            </div>

            <div className="min-h-0 flex-1 overflow-auto rounded border border-slate-500 bg-white">
                <table className="border-collapse text-[13px]">
                    <thead className="sticky top-0 z-10 bg-gradient-to-b from-white to-[#e9e9f1]">
                        <tr>
                            <th className="sticky left-0 z-20 min-w-[150px] border-b border-r border-slate-400 bg-[#f3f3f8] px-2 py-1 text-left">Staff</th>
                            {Array.from({ length: days }, (_, i) => i + 1).map((d) => (
                                <th key={d} style={{ width: W, minWidth: W }}
                                    className={`border-b border-r border-slate-300 py-1 text-center text-[12px] ${weekday(d) === 5 ? 'bg-emerald-50 text-emerald-800' : ''} ${String(d) === day ? 'outline outline-2 -outline-offset-2 outline-[#2B2F8F]' : ''}`}>
                                    {d}
                                </th>
                            ))}
                            {['P', 'A', 'L', 'H', 'Salary', 'Earned'].map((h) => <th key={h} className="border-b border-r border-slate-400 px-2 py-1 text-right">{h}</th>)}
                        </tr>
                    </thead>
                    <tbody>
                        {(staff || []).map((s) => (
                            <tr key={s.id} className="hover:bg-indigo-50/50">
                                <td className="sticky left-0 z-[5] truncate border-b border-r border-slate-300 bg-white px-2 py-1 font-semibold">{s.name}</td>
                                {Array.from({ length: days }, (_, i) => i + 1).map((d) => {
                                    const v = get(s.id, d);
                                    const fut = isFuture(d);
                                    return (
                                        <td key={d} className="border-b border-r border-slate-200 p-[2px] text-center">
                                            <button type="button" disabled={fut} onClick={() => set(s.id, d, NEXT[v])}
                                                className={`h-6 w-full rounded text-[11.5px] font-bold ${fut ? 'cursor-not-allowed bg-slate-50' : TONE[v]} ${!fut && !v ? 'border border-slate-200 hover:bg-slate-100' : ''}`}>
                                                {v}
                                            </button>
                                        </td>
                                    );
                                })}
                                {(['P', 'A', 'L', 'H'] as const).map((k) => <td key={k} className="border-b border-r border-slate-300 px-2 text-right tabular-nums">{count(s.id, k) || ''}</td>)}
                                <td className="border-b border-r border-slate-300 px-2 text-right tabular-nums">{num(s.basic_salary) ? fmt(num(s.basic_salary)) : <span className="text-slate-400">—</span>}</td>
                                <td className="border-b border-r border-slate-300 px-2 text-right font-semibold tabular-nums">{earned(s)}</td>
                            </tr>
                        ))}
                        {staff && !staff.length && <tr><td colSpan={days + 7} className="px-3 py-6 text-center text-slate-500">No active staff. Add them in File › Sale Man.</td></tr>}
                        {!staff && <tr><td colSpan={days + 7} className="px-3 py-6 text-slate-500"><Loader2 size={16} className="mr-2 inline animate-spin" />Loading…</td></tr>}
                    </tbody>
                </table>
            </div>

            <div className="flex shrink-0 items-center gap-3">
                <span className="text-[12.5px] text-slate-600">Salary is set in File › Salesman Targets &amp; Salary. Earned = salary ÷ {days} days × (present + leave + ½ half days).</span>
                <button type="button" onClick={() => openPopup(`/admin/trade/reports?cat=413&report=attendance&from=${month}-01&to=${month}-${String(days).padStart(2, '0')}`)}
                    className={`${ACTION_BTN} ml-auto`}>Attendance Report</button>
                <button type="button" onClick={save} disabled={!changes.length || saving} className={ACTION_BTN}>
                    {saving ? <Loader2 size={14} className="animate-spin" /> : <><span className="underline">S</span>ave{changes.length ? ` (${changes.length})` : ''}</>}
                </button>
                <button type="button" onClick={() => setAsk({ msg: changes.length ? 'The changes are not saved. Do you want to Close the Form ?' : 'Do you want to Close the Form ?', yes: closeTradeWindow })}
                    className={ACTION_BTN}><span className="underline">C</span>lose</button>
            </div>
            {ask && <ConfirmBox msg={ask.msg} onNo={() => setAsk(null)} onYes={() => { const fn = ask.yes; setAsk(null); fn(); }} />}
        </TradeWinShell>
    );
}
