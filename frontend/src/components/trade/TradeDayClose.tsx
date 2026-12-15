"use client";

/*
 * Trade 1.0 — Day Close (cash count).
 *
 * Pick the day: the window shows the morning cash (the last close's counted cash,
 * plus any days in between), the cash that came in and went out that day, and what
 * should be in the drawer. Count the notes; the window shows the short / excess.
 * Posting the difference to Cash Short / Excess (58010002) is optional.
 * Only the latest close can be re-opened.
 */

import { useEffect, useMemo, useState } from 'react';
import { Loader2 } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '@/lib/axios';
import { ConfirmBox, ReadBox, EDIT, ACTION_BTN, closeTradeWindow } from '@/components/trade/TradeSaleInvoice';
import TradeWinShell, { Grid, num, fmt, today, dmy, errText } from '@/components/trade/TradeWinShell';

const NOTES = ['5000', '1000', '500', '100', '50', '20', '10'];
type Figures = { date: string; opening: string; opening_from: string; first: boolean; cash_in: string; cash_out: string; expected: string; closed: Close | null };
type Close = { id: number; date: string; opening: string; cash_in: string; cash_out: string; expected: string; counted: string; difference: string; notes: Record<string, any>; voucher_no: string; detail: string; by: string };

const IN = `${EDIT} h-8 w-full !text-[13px] !font-normal`;
const lbl = 'whitespace-nowrap text-[13.5px] text-[#1b1f4b]';
const BOX = 'h-8 w-full justify-end !text-[14px]';

export default function TradeDayClose() {
    const [ask, setAsk] = useState<null | { msg: string; yes: () => void }>(null);
    const [date, setDate] = useState(today);
    const [fig, setFig] = useState<Figures | null>(null);
    const [loading, setLoading] = useState(false);
    const [count, setCount] = useState<Record<string, string>>({});
    const [coins, setCoins] = useState('');
    const [opening, setOpening] = useState('');
    const [post, setPost] = useState(false);
    const [detail, setDetail] = useState('');
    const [saving, setSaving] = useState(false);
    const [list, setList] = useState<Close[] | null>(null);

    const loadList = () => api.get('v1/sales/trade-day-close/').then(({ data }) => setList(data)).catch(() => setList([]));
    const loadFig = (d: string) => {
        setLoading(true);
        api.get('v1/sales/trade-day-close/figures/', { params: { date: d } })
            .then(({ data }) => { setFig(data); setOpening(''); })
            .catch((err) => { setFig(null); toast.error(errText(err, 'Could not load the day.')); })
            .finally(() => setLoading(false));
    };
    useEffect(() => { loadList(); }, []);
    useEffect(() => { loadFig(date); setCount({}); setCoins(''); setPost(false); setDetail(''); }, [date]);

    const counted = useMemo(() => NOTES.reduce((s, n) => s + num(n) * Math.max(0, Math.floor(num(count[n]))), 0) + Math.max(0, num(coins)), [count, coins]);
    // First close: the books' cash may be wrong (old data), so the morning cash is what was counted — blank = 0.
    const morning = fig ? (fig.first ? num(opening) : num(fig.opening)) : 0;
    const expected = fig ? morning + num(fig.cash_in) - num(fig.cash_out) : 0;
    const diff = counted - expected;
    const closed = fig?.closed || null;

    const save = () => {
        if (!fig || closed || saving) return;
        if (counted <= 0) { toast.error('Count the notes first.'); return; }
        setAsk({
            msg: `Close ${dmy(date)} with ${fmt(counted)} counted (${diff === 0 ? 'no difference' : diff > 0 ? `${fmt(diff)} excess` : `${fmt(-diff)} short`})?`
                + (post && diff !== 0 ? ' The difference will be posted to Cash Short / Excess.' : ''),
            yes: async () => {
                setSaving(true);
                try {
                    const notes: Record<string, any> = { coins };
                    NOTES.forEach((n) => { if (num(count[n]) > 0) notes[n] = Math.floor(num(count[n])); });
                    await api.post('v1/sales/trade-day-close/', { date, notes, opening: fig.first ? (opening || '0') : undefined, post_difference: post, detail });
                    toast.success(`${dmy(date)} closed.`);
                    loadFig(date); loadList();
                } catch (err) { toast.error(errText(err), { duration: 7000 }); } finally { setSaving(false); }
            },
        });
    };
    const reopen = (c: Close) => setAsk({
        msg: `Re-open ${dmy(c.date)}? The count is removed${c.voucher_no ? ` and voucher ${c.voucher_no} is deleted` : ''}.`,
        yes: async () => {
            try { await api.delete(`v1/sales/trade-day-close/${c.id}/`); toast.success(`${dmy(c.date)} re-opened.`); loadFig(date); loadList(); }
            catch (err) { toast.error(errText(err, 'Could not re-open.'), { duration: 7000 }); }
        },
    });
    const noteText = (n: Record<string, any>) => Object.entries(n || {}).filter(([k]) => k !== 'coins').sort((a, b) => num(b[0]) - num(a[0]))
        .map(([k, v]) => `${k}×${v}`).concat(num(n?.coins) ? [`coins ${fmt(num(n.coins))}`] : []).join(', ');

    const showNotes = closed ? closed.notes : null;
    return (
        <TradeWinShell title="Day Close" width={1100} height={700} bg="#dcefe3">
            <div className="flex shrink-0 gap-4">
                <fieldset className="w-[470px] shrink-0 rounded-md border border-[#7fb293] bg-white/40 px-5 pb-4 pt-0">
                    <legend className="px-1 text-[19px] font-semibold text-[#14623a]">Cash for the day</legend>
                    <div className="grid grid-cols-[150px_minmax(0,1fr)] items-center gap-x-4 gap-y-2.5">
                        <span className={lbl}>Date</span>
                        <input type="date" value={date} max={today()} onChange={(e) => e.target.value && setDate(e.target.value)} className={IN} />
                        <span className={lbl}>Morning cash</span>
                        {fig?.first && !closed
                            ? <input value={opening} onChange={(e) => setOpening(e.target.value.replace(/[^\d.-]/g, ''))} placeholder="cash in the drawer this morning" className={`${IN} text-right`} />
                            : <ReadBox value={loading ? '…' : fmt(closed ? num(closed.opening) : morning)} className={BOX} />}
                        <span className="col-span-2 -mt-1.5 text-right text-[11.5px] text-slate-500">
                            {fig ? (fig.first && !closed ? `First Day Close — type this morning's cash (the books say ${fmt(num(fig.opening))}).` : `from ${fig.opening_from}`) : ''}
                        </span>
                        <span className={lbl}>+ Cash in</span><ReadBox value={fig ? fmt(num(closed ? closed.cash_in : fig.cash_in)) : ''} className={`${BOX} text-emerald-700`} />
                        <span className={lbl}>− Cash out</span><ReadBox value={fig ? fmt(num(closed ? closed.cash_out : fig.cash_out)) : ''} className={`${BOX} text-red-700`} />
                        <span className={`${lbl} font-semibold`}>Should be in drawer</span>
                        <ReadBox value={fig ? fmt(closed ? num(closed.expected) : expected) : ''} className={`${BOX} !font-bold text-[#1f2bd6]`} />
                        <span className={`${lbl} font-semibold`}>Counted</span>
                        <ReadBox value={fmt(closed ? num(closed.counted) : counted)} className={`${BOX} !font-bold`} />
                        <span className={`${lbl} font-semibold`}>Difference</span>
                        {(() => {
                            const d = closed ? num(closed.difference) : diff;
                            return <ReadBox value={d === 0 ? 'Matched' : `${fmt(Math.abs(d))} ${d > 0 ? 'excess' : 'short'}`}
                                className={`${BOX} !font-bold ${d === 0 ? 'text-emerald-700' : d > 0 ? 'text-[#1f2bd6]' : 'text-red-700'}`} />;
                        })()}
                    </div>
                </fieldset>

                <fieldset className="min-w-0 flex-1 rounded-md border border-[#7fb293] bg-white/40 px-5 pb-4 pt-0">
                    <legend className="px-1 text-[19px] font-semibold text-[#14623a]">{closed ? `Closed by ${closed.by || '—'}` : 'Count the notes'}</legend>
                    <div className="grid grid-cols-[90px_110px_minmax(0,1fr)] items-center gap-x-4 gap-y-2">
                        <span className="text-[12px] font-semibold text-slate-500">Note</span><span className="text-[12px] font-semibold text-slate-500">How many</span>
                        <span className="text-right text-[12px] font-semibold text-slate-500">Amount</span>
                        {NOTES.map((n, i) => {
                            const c = closed ? num(showNotes?.[n]) : Math.floor(num(count[n]));
                            return [
                                <span key={n + 'a'} className="font-mono text-[15px] font-semibold text-[#14623a]">Rs {n}</span>,
                                closed ? <ReadBox key={n + 'b'} value={c || ''} className="h-8 justify-end" />
                                    : <input key={n + 'b'} autoFocus={i === 0} value={count[n] || ''} inputMode="numeric"
                                        onChange={(e) => setCount((x) => ({ ...x, [n]: e.target.value.replace(/\D/g, '') }))}
                                        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); const el = document.querySelectorAll<HTMLInputElement>('[data-note]')[i + 1]; el?.focus(); } }}
                                        data-note className={`${IN} text-right`} />,
                                <span key={n + 'c'} className="text-right font-mono text-[14px] tabular-nums">{c ? fmt(c * num(n)) : ''}</span>,
                            ];
                        })}
                        <span className="text-[14px] font-semibold text-[#14623a]">Coins</span>
                        {closed ? <ReadBox value={num(showNotes?.coins) ? fmt(num(showNotes?.coins)) : ''} className="h-8 justify-end" />
                            : <input value={coins} onChange={(e) => setCoins(e.target.value.replace(/[^\d.]/g, ''))} data-note placeholder="amount" className={`${IN} text-right`} />}
                        <span />
                    </div>
                    {!closed && (
                        <div className="mt-3 flex flex-col gap-2">
                            <input value={detail} maxLength={255} onChange={(e) => setDetail(e.target.value)} placeholder="Note (optional) — e.g. 2,000 given to the driver" className={IN} />
                            <label className="flex items-center gap-2 text-[12.5px] text-slate-700">
                                <input type="checkbox" checked={post} onChange={(e) => setPost(e.target.checked)} className="h-4 w-4 accent-[#14623a]" />
                                Post the short / excess to account 58010002 (leave off if you only want to record the count)
                            </label>
                        </div>
                    )}
                    {closed && <p className="mt-3 text-[12.5px] text-slate-600">{closed.detail}{closed.voucher_no ? ` · Voucher ${closed.voucher_no}` : ''}</p>}
                </fieldset>
            </div>

            <Grid head={['Date', 'Morning', 'In', 'Out', 'Should be', 'Counted', 'Difference', 'Notes', 'By', '']}
                widths={[9, 10, 9, 9, 10, 10, 10, 18, 8, 7]} right={[1, 2, 3, 4, 5, 6]}
                empty={list === null ? 'Loading…' : 'No day closed yet.'}
                rows={(list || []).map((c, i) => [dmy(c.date), fmt(num(c.opening)), fmt(num(c.cash_in)), fmt(num(c.cash_out)), fmt(num(c.expected)),
                    fmt(num(c.counted)), <span key="d" className={num(c.difference) < 0 ? 'text-red-700' : num(c.difference) > 0 ? 'text-[#1f2bd6]' : ''}>{fmt(num(c.difference))}</span>,
                    noteText(c.notes), c.by,
                    i === 0 ? <button key="r" type="button" onClick={() => reopen(c)} className="text-[12px] text-[#1f2bd6] underline">Re-open</button> : ''])}
                onRow={(i) => list && setDate(String(list[i].date))} />

            <div className="flex shrink-0 items-center justify-end gap-3">
                <span className="mr-auto text-[12px] text-slate-600">Click a row to see that day. Only the latest close can be re-opened.</span>
                <button type="button" onClick={save} disabled={!fig || !!closed || saving} className={ACTION_BTN}>
                    {saving ? <Loader2 size={14} className="animate-spin" /> : <>Close&nbsp;<span className="underline">D</span>ay</>}
                </button>
                <button type="button" onClick={() => setAsk({ msg: 'Do you want to Close the Form ?', yes: closeTradeWindow })} className={ACTION_BTN}><span className="underline">C</span>ancel</button>
            </div>
            {ask && <ConfirmBox msg={ask.msg} onNo={() => setAsk(null)} onYes={() => { const fn = ask.yes; setAsk(null); fn(); }} />}
        </TradeWinShell>
    );
}
