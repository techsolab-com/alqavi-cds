"use client";

import { useEffect, useState } from 'react';
import api from '@/lib/axios';

/**
 * Beside a voucher: the chosen customer's / supplier's last bill, last recovery (or payment)
 * and latest entries — so the person entering the voucher sees the history at a glance.
 */
type Tx = { date: string | null; kind: string; no: string; amount: string; side: 'dr' | 'cr' };
type Info = { balance: string; credit_limit: string | null; last_bill: Tx | null; last_payment: Tx | null; recent: Tx[] };

const fmt = (v: string | number) => Number(v || 0).toLocaleString('en-PK', { maximumFractionDigits: 2 });
const dmy = (d: string | null) => (d ? d.split('-').reverse().join('-') : '');

export default function PartyInfo({ accountId, payLabel = 'Last Recovery' }: { accountId: number | string | null; payLabel?: string }) {
    const [info, setInfo] = useState<Info | null>(null);
    const [failed, setFailed] = useState(false);
    useEffect(() => {
        setInfo(null); setFailed(false);
        if (!accountId) return;
        let live = true;
        api.get('v1/sales/vouchers/party/', { params: { account: accountId } })
            .then(({ data }) => { if (live) setInfo(data); })
            .catch(() => { if (live) setFailed(true); });
        return () => { live = false; };
    }, [accountId]);

    if (!accountId) return null;
    if (failed) return null;
    const box = (label: string, t: Tx | null) => (
        <div className="min-w-0 rounded-md border border-slate-300 bg-white px-2.5 py-1.5">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{label}</div>
            {t ? (
                <div className="flex items-baseline justify-between gap-2">
                    <span className="truncate text-[12.5px] text-slate-600">{t.no} · {dmy(t.date)}</span>
                    <span className="shrink-0 text-[14px] font-bold tabular-nums text-slate-900">{fmt(t.amount)}</span>
                </div>
            ) : <div className="text-[12.5px] text-slate-400">{info ? 'None' : '…'}</div>}
        </div>
    );
    const lim = info?.credit_limit ? Number(info.credit_limit) : 0;
    const over = lim > 0 && Number(info?.balance || 0) > lim;
    return (
        <div className="border-b border-slate-400 bg-[#f4f4fb] p-2">
            <div className="grid grid-cols-2 gap-2">
                {box('Last Bill', info?.last_bill || null)}
                {box(payLabel, info?.last_payment || null)}
            </div>
            {lim > 0 && (
                <div className={`mt-1.5 rounded px-2 py-0.5 text-[12px] font-semibold ${over ? 'bg-red-100 text-red-700' : 'text-slate-600'}`}>
                    Credit limit {fmt(lim)}{over ? ` — over by ${fmt(Number(info!.balance) - lim)}` : ''}
                </div>
            )}
            {!!info?.recent.length && (
                <table className="mt-1.5 w-full table-fixed border-collapse text-[12px] tabular-nums">
                    <colgroup><col style={{ width: '22%' }} /><col style={{ width: '24%' }} /><col style={{ width: '27%' }} /><col style={{ width: '27%' }} /></colgroup>
                    <tbody>
                        {info.recent.slice(0, 5).map((t, i) => (
                            <tr key={i} className="border-t border-slate-200">
                                <td className="px-1 py-0.5 text-slate-600">{dmy(t.date)}</td>
                                <td className="truncate px-1 py-0.5" title={t.kind}>{t.kind}</td>
                                <td className="truncate px-1 py-0.5 font-mono text-slate-600" title={t.no}>{t.no}</td>
                                <td className={`px-1 py-0.5 text-right font-semibold text-slate-900`}>{fmt(t.amount)}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            )}
        </div>
    );
}
