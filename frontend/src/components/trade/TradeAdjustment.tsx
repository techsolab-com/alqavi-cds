"use client";

/*
 * Trade 1.0 — Customer / Supplier Adjustment.
 *
 * Raise or lower what a customer owes us (or what we owe a supplier) without cash:
 * a rounding, a settled claim, a writing-off. Posts an "adjustment" voucher against
 * the Balance Adjustment account, so the change shows in the ledger and the P&L.
 */

import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '@/lib/axios';
import { ConfirmBox, ReadBox, EDIT, ACTION_BTN, closeTradeWindow } from '@/components/trade/TradeSaleInvoice';
import { FindAccountWindow, type Acc } from '@/components/trade/TradeReceiptVoucher';
import PartyInfo from '@/components/trade/PartyInfo';
import TradeWinShell, { Grid, num, fmt, today, dmy, errText } from '@/components/trade/TradeWinShell';

type Row = { voucher_no: string; date: string; acc_id: string; account: string; kind: string; debit: string; credit: string; detail: string };

const IN = `${EDIT} h-8 w-full !text-[13px] !font-normal`;
const lbl = 'whitespace-nowrap text-[13.5px] text-[#1b1f4b]';

export default function TradeAdjustment() {
    const [ask, setAsk] = useState<null | { msg: string; yes: () => void }>(null);
    const [accounts, setAccounts] = useState<Acc[] | null>(null);
    const [acc, setAcc] = useState<Acc | null>(null);
    const [finder, setFinder] = useState(false);
    const [balance, setBalance] = useState<number | null>(null);
    const [dir, setDir] = useState<'increase' | 'decrease'>('decrease');
    const [amount, setAmount] = useState('');
    const [reason, setReason] = useState('');
    const [date, setDate] = useState(today);
    const [saving, setSaving] = useState(false);
    const [rows, setRows] = useState<Row[] | null>(null);
    const [infoKey, setInfoKey] = useState(0);

    useEffect(() => {
        api.get('v1/company/ledger-accounts/').then(({ data }) => setAccounts((data || []).filter((a: Acc) => a.customer || a.supplier))).catch(() => setAccounts([]));
    }, []);
    const loadRows = () => api.get('v1/sales/trade-adjustments/').then(({ data }) => setRows(data)).catch(() => setRows([]));
    useEffect(() => { loadRows(); }, []);
    const loadBalance = (a: Acc) => {
        setBalance(null);
        api.get('v1/sales/vouchers/balance/', { params: { account: a.id } }).then(({ data }) => setBalance(num(data.balance))).catch(() => setBalance(null));
    };
    const pick = (a: Acc) => { setAcc(a); setFinder(false); loadBalance(a); };

    const isSup = !!acc?.supplier;
    const after = balance === null ? null : balance + (dir === 'increase' ? 1 : -1) * num(amount);
    const save = () => {
        if (!acc) { setFinder(true); return; }
        if (num(amount) <= 0) { toast.error('Enter the amount.'); return; }
        if (!reason.trim()) { toast.error('Write the reason — it shows in the ledger.'); return; }
        setAsk({
            msg: `${dir === 'increase' ? 'Raise' : 'Lower'} ${acc.name}'s balance by ${fmt(num(amount))}?`,
            yes: async () => {
                setSaving(true);
                try {
                    const { data } = await api.post('v1/sales/trade-adjustments/', { account: acc.id, amount: num(amount), direction: dir, reason: reason.trim(), date });
                    toast.success(`Voucher ${data.voucher_no} saved. New balance ${fmt(num(data.balance))}.`);
                    setBalance(num(data.balance)); setAmount(''); setReason(''); setInfoKey((k) => k + 1); loadRows();
                } catch (err) { toast.error(errText(err), { duration: 7000 }); } finally { setSaving(false); }
            },
        });
    };
    const askClose = (fn: () => void, msg = 'Do you want to Close the Form ?') => setAsk({ msg, yes: fn });

    return (
        <TradeWinShell title="Customer / Supplier Adjustment" width={1100} height={700} bg="#efe6d6">
            <div className="flex shrink-0 gap-4">
                <fieldset className="w-[520px] shrink-0 rounded-md border border-[#b9a27a] bg-white/40 px-5 pb-4 pt-0">
                    <legend className="px-1 text-[19px] font-semibold text-[#7a4b06]">Balance Adjustment</legend>
                    <div className="grid grid-cols-[120px_minmax(0,1fr)] items-center gap-x-4 gap-y-2.5">
                        <span className={lbl}>Account</span>
                        <button type="button" autoFocus onClick={() => setFinder(true)}
                            className={`${IN} flex items-center justify-between text-left`}>
                            <span className="truncate">{acc ? `${acc.acc_id}  ${acc.name}` : 'Click to find a customer or supplier…'}</span>
                            <span className="text-[11px] text-slate-400">F2</span>
                        </button>
                        <span className={lbl}>Balance now</span>
                        <ReadBox value={acc ? (balance === null ? '…' : `${fmt(balance)} ${isSup ? '(we owe)' : '(owes us)'}`) : ''} className="h-8 justify-end !text-[14px] !font-bold" />
                        <span className={lbl}>Adjustment</span>
                        <div className="flex gap-1">
                            {(['decrease', 'increase'] as const).map((k) => (
                                <button key={k} type="button" onClick={() => setDir(k)}
                                    className={`h-8 flex-1 rounded border text-[12.5px] ${dir === k ? 'border-[#7a4b06] bg-[#7a4b06] text-white' : 'border-slate-400 bg-white hover:bg-amber-50'}`}>
                                    {k === 'decrease' ? 'Lower the balance' : 'Raise the balance'}
                                </button>
                            ))}
                        </div>
                        <span className={lbl}>Amount</span>
                        <input value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))} className={`${IN} text-right`} />
                        <span className={lbl}>Balance after</span>
                        <ReadBox value={acc && after !== null && num(amount) > 0 ? fmt(after) : ''} className="h-8 justify-end !text-[14px] text-[#1f2bd6]" />
                        <span className={lbl}>Reason</span>
                        <input value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} placeholder="e.g. rounding off, claim settled" className={IN}
                            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } }} />
                        <span className={lbl}>Date</span>
                        <input type="date" value={date} max={today()} onChange={(e) => e.target.value && setDate(e.target.value)} className={`${IN} max-w-[200px]`} />
                    </div>
                </fieldset>
                <div className="min-w-0 flex-1">
                    {acc ? <PartyInfo key={`${acc.id}-${infoKey}`} accountId={acc.id} payLabel={isSup ? 'Last Payment' : 'Last Recovery'} />
                        : <p className="mt-8 text-center text-[13px] text-slate-500">Pick an account to see its last bill, last recovery and latest entries.</p>}
                </div>
            </div>

            <Grid head={['Voucher', 'Date', 'Acc ID', 'Account', 'Type', 'Change', 'Amount', 'Reason']} widths={[10, 9, 9, 22, 9, 9, 10, 22]} right={[6]}
                empty={rows === null ? 'Loading…' : 'No adjustments yet.'}
                rows={(rows || []).map((r) => {
                    const dr = num(r.debit) > 0;
                    // a customer is raised by a debit; a supplier by a credit
                    const up = r.kind === 'Supplier' ? !dr : dr;
                    return [r.voucher_no, dmy(r.date), r.acc_id, r.account, r.kind, up ? 'Raised' : 'Lowered', fmt(num(r.debit) || num(r.credit)), r.detail];
                })} />

            <div className="flex shrink-0 items-center justify-end gap-3">
                <button type="button" onClick={save} disabled={saving} className={ACTION_BTN}>
                    {saving ? <Loader2 size={14} className="animate-spin" /> : <><span className="underline">S</span>ave</>}
                </button>
                <button type="button" onClick={() => askClose(closeTradeWindow)} className={ACTION_BTN}><span className="underline">C</span>ancel</button>
            </div>

            {finder && (
                <FindAccountWindow accounts={accounts} cashOnly={false} initial="" askClose={askClose}
                    onPick={pick} onClose={() => setFinder(false)} onAddNew={() => toast('Add new customers from Chart of Account.')} />
            )}
            {ask && <ConfirmBox msg={ask.msg} onNo={() => setAsk(null)} onYes={() => { const fn = ask.yes; setAsk(null); fn(); }} />}
        </TradeWinShell>
    );
}
