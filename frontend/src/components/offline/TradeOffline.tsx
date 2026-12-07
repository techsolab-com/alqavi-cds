'use client';

/**
 * Trade › Setup › Offline Setup.
 *  • This PC: set it up for offline work (office + name → code SKD1 / GLT1 …),
 *    download the data, save the pages, see the connection.
 *  • Waiting: bills made offline on this PC, not sent yet (print again, send now).
 *  • Sent: what this PC sent and what the server did (saved / problem / stock note).
 *  • Problems: offline entries from any PC the server could not save — retry or discard.
 *  • PCs: every PC set up for offline work (main admin can stop one).
 */
import { useCallback, useEffect, useState } from 'react';
import { Loader2, CloudOff, Cloud, RefreshCw, Printer, Send, MonitorSmartphone, Trash2, RotateCcw } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '@/lib/axios';
import { ConfirmBox, ACTION_BTN, closeTradeWindow } from '@/components/trade/TradeSaleInvoice';
import { idbAll, idbDel, idbGet } from '@/lib/offline/db';
import type { Entry, Snapshot } from '@/lib/offline/local';
import { checkServer, forgetDevice, getDevice, isOnline, onChange, peekNumber, startWatching } from '@/lib/offline/state';
import { downloadData, registerDevice, syncNow, syncState } from '@/lib/offline/sync';
import { registerOfflineWorker } from './OfflineBoot';

// Pictures printed on the invoice — saved so an offline print looks the same.
const FILES = ['/brand/easypaisa.png', '/brand/aqt-monogram.png', '/brand/aqt-name-ur.png', '/brand/inv-shops-banner.png',
    '/brand/inv-terms-skd.png', '/brand/inv-terms-glt.png', '/brand/aqt-monogram-black.png', '/brand/aqt-name-ur-black.png', '/logo.png'];
const KIND: Record<string, string> = { sale: 'Sale', receipt: 'Receipt', payment: 'Payment', purchase: 'Purchase' };
const PAGES = ['/login', '/admin/dashboard', '/admin/trade/sale-invoice', '/admin/trade/receipt-voucher',
    '/admin/trade/payment-voucher', '/admin/trade/purchase',
    '/admin/trade/offline', '/admin/trade/offline-invoice'];
const fmtDT = (s?: string | null) => s ? new Date(s).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';
const ago = (s?: string | null) => {
    if (!s) return 'never';
    const m = Math.round((Date.now() - new Date(s).getTime()) / 60000);
    return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
};
type Tab = 'pc' | 'waiting' | 'sent' | 'problems' | 'pcs';

export default function TradeOffline() {
    const [dev, setDev] = useState(getDevice());
    const [online, setOnline] = useState(true);
    const [tab, setTab] = useState<Tab>('pc');
    const [queue, setQueue] = useState<Entry[]>([]);
    const [sent, setSent] = useState<Entry[]>([]);
    const [snapAt, setSnapAt] = useState<string | null>(null);
    const [counts, setCounts] = useState({ products: 0, customers: 0 });
    const [nextNos, setNextNos] = useState({ sale: '—', receipt: '—', purchase: '—' });
    const [busy, setBusy] = useState('');
    const [ask, setAsk] = useState<null | { msg: string; yes: () => void }>(null);
    const [office, setOffice] = useState<'SKD' | 'GLT' | ''>('');
    const [name, setName] = useState('');
    const [problems, setProblems] = useState<any[] | null>(null);
    const [pcs, setPcs] = useState<any[] | null>(null);
    const [sync, setSync] = useState(syncState());

    const load = useCallback(async () => {
        setDev(getDevice());
        setOnline(isOnline());
        setSync(syncState());
        setQueue((await idbAll<Entry>('queue')).filter(Boolean).sort((a, b) => b.made_at.localeCompare(a.made_at)));
        setSent((await idbAll<Entry>('sent')).filter(Boolean).sort((a, b) => (b.sent_at || '').localeCompare(a.sent_at || '')));
        const snap = await idbGet<Snapshot>('kv', 'snapshot');
        setSnapAt(snap?.at || null);
        setCounts({ products: snap?.products?.length || 0, customers: Object.keys(snap?.customers || {}).length });
        setNextNos({ sale: await peekNumber('sale'), receipt: await peekNumber('receipt'), purchase: await peekNumber('purchase') });
    }, []);

    useEffect(() => {
        startWatching();
        checkServer().then(load);
        load();
        const off = onChange(() => load());
        return off;
    }, [load]);

    const loadProblems = useCallback(() => {
        setProblems(null);
        api.get('v1/sales/offline/entries/', { params: { status: 'problem' } }).then(({ data }) => setProblems(data)).catch(() => setProblems([]));
    }, []);
    const loadPcs = useCallback(() => {
        setPcs(null);
        api.get('v1/sales/offline/devices/').then(({ data }) => setPcs(data)).catch(() => setPcs([]));
    }, []);
    useEffect(() => { if (tab === 'problems') loadProblems(); if (tab === 'pcs') loadPcs(); }, [tab, loadProblems, loadPcs]);

    /* ── set up ── */
    const warmPages = async () => {
        setBusy('Saving the pages on this PC…');
        const reg = await registerOfflineWorker();
        await navigator.serviceWorker?.ready;
        const sw = reg?.active || navigator.serviceWorker?.controller;
        if (sw) {
            await new Promise<void>((resolve) => {
                const h = (e: MessageEvent) => { if (e.data?.type === 'warmed') { navigator.serviceWorker.removeEventListener('message', h); resolve(); } };
                navigator.serviceWorker.addEventListener('message', h);
                sw.postMessage({ type: 'warm', pages: PAGES, files: FILES });
                setTimeout(resolve, 60000);
            });
        }
        // Open the two offline screens once, hidden, so every file they need is saved too.
        for (const p of ['/admin/trade/sale-invoice', '/admin/trade/receipt-voucher', '/admin/trade/payment-voucher', '/admin/trade/purchase', '/admin/trade/offline-invoice?id=none']) {
            setBusy(`Preparing ${p.split('/').pop()?.split('?')[0]} for offline…`);
            await new Promise<void>((resolve) => {
                const f = document.createElement('iframe');
                f.style.cssText = 'position:fixed;left:-9999px;top:0;width:1200px;height:800px;opacity:0';
                f.src = p;
                const done = () => { setTimeout(() => { f.remove(); resolve(); }, 6000); };
                f.onload = done;
                setTimeout(() => { f.remove(); resolve(); }, 45000);
                document.body.appendChild(f);
            });
        }
        setBusy('');
    };

    const prepare = async (first = false) => {
        try {
            if (!(await checkServer())) { toast.error('No internet — connect first to download the data.'); return; }
            await downloadData((m) => setBusy(m));
            await warmPages();
            toast.success(first ? 'This PC is ready to work offline.' : 'Offline data updated.');
        } catch (e: any) {
            toast.error(e?.message || 'Could not prepare this PC.', { duration: 7000 });
        } finally { setBusy(''); load(); }
    };

    const setup = async () => {
        if (!office) { toast.error('Choose the office this PC is in.'); return; }
        if (!(await checkServer())) { toast.error('Setting up a PC needs internet.'); return; }
        setBusy('Setting up this PC…');
        try {
            const d = await registerDevice(office, name.trim());
            toast.success(`This PC is now ${d.code} (${d.office_name}).`);
            setDev(getDevice());
            await prepare(true);
        } catch (e: any) {
            toast.error(e?.message || 'Could not set up this PC.');
        } finally { setBusy(''); }
    };

    const stopHere = () => {
        if (queue.length) { toast.error(`${queue.length} entr${queue.length > 1 ? 'ies are' : 'y is'} still waiting — send them first.`); return; }
        setAsk({
            msg: 'Stop offline working on THIS PC? (Setting it up again later gives it a new code.)',
            yes: async () => {
                await forgetDevice();
                const regs = await navigator.serviceWorker?.getRegistrations?.() || [];
                for (const r of regs) if (r.active?.scriptURL.includes('offline-sw')) await r.unregister();
                toast.success('Offline working stopped on this PC.');
                load();
            },
        });
    };

    const sendNow = async () => {
        if (!(await checkServer())) { toast.error('Still no internet. The entries will be sent automatically when it is back.'); return; }
        setBusy('Sending…');
        await syncNow();
        setBusy('');
        load();
        const s = syncState();
        if (s.needLogin) toast.error('Sign in again (online) to send the entries.', { duration: 7000 });
        else toast.success(s.message || 'Done.');
    };

    const printEntry = (e: Entry, i = 0) => {
        const p = e.print?.[i];
        if (p) window.open(`/admin/trade/offline-invoice?id=${p.id}`, 'trade:invoice-print', 'popup=yes,width=1100,height=820');
    };

    const removeBlocked = (e: Entry) => setAsk({
        msg: `Remove ${e.numbers.join(', ')} from this PC without sending it? Only do this if you have entered it again by hand. Its number stays used.`,
        yes: async () => { await idbDel('queue', e.client_ref); load(); },
    });

    const retry = async (row: any) => {
        try {
            const { data } = await api.post(`v1/sales/offline/entries/${row.id}/retry/`, {});
            if (data.status === 'done') toast.success(`${row.numbers.join(', ')} saved.`);
            else toast.error(`Still not saved: ${data.problem}`, { duration: 8000 });
        } catch (e: any) { toast.error(e?.response?.data?.detail || 'Could not retry.'); }
        loadProblems();
    };
    const discard = (row: any) => setAsk({
        msg: `Give up on ${row.numbers.join(', ')}? Enter it again by hand if needed. Its number stays used and is never given again.`,
        yes: async () => {
            try { await api.post(`v1/sales/offline/entries/${row.id}/discard/`, { reason: 'entered by hand' }); toast.success('Discarded.'); }
            catch (e: any) { toast.error(e?.response?.data?.detail || 'Could not discard.'); }
            loadProblems();
        },
    });
    const retirePc = (pc: any) => setAsk({
        msg: `Stop PC ${pc.code} (${pc.name || pc.office_name})? It can no longer send offline entries. Its numbers are never reused.`,
        yes: async () => {
            try { await api.post(`v1/sales/offline/devices/${pc.id}/retire/`, {}); toast.success(`${pc.code} stopped.`); }
            catch (e: any) { toast.error(e?.response?.data?.detail || 'Could not stop it.'); }
            loadPcs();
        },
    });

    const box = 'rounded-md border border-[#9da1d8] bg-[#d9d9fb] p-4';
    const th = 'border border-slate-300 bg-[#e8e8f6] px-2 py-1 text-left text-[12px] font-bold text-[#1b1f4b]';
    const td = 'border border-slate-300 px-2 py-1 text-[12.5px] align-top';
    const tabBtn = (t: Tab, label: string, n?: number) => (
        <button key={t} type="button" onClick={() => setTab(t)}
            className={`border px-4 py-1.5 text-[13px] font-bold ${tab === t ? 'border-[#3b3f8f] bg-[#3b3f8f] text-white' : 'border-[#9da1d8] bg-white text-[#1b1f4b] hover:bg-indigo-50'}`}>
            {label}{n ? <span className={`ml-1.5 rounded-full px-1.5 text-[11px] ${tab === t ? 'bg-white text-[#3b3f8f]' : 'bg-[#3b3f8f] text-white'}`}>{n}</span> : null}
        </button>
    );
    const blocked = queue.filter((e) => e.status === 'blocked');

    return (
        <div className="min-h-screen bg-[#c9c9f9] font-sans text-slate-900">
            <div className="flex items-center gap-2 border-b border-[#9da1d8] bg-gradient-to-r from-[#c9d6f5] via-[#dfe7fb] to-[#c9d6f5] px-3 py-1">
                <span className="flex h-5 w-5 items-center justify-center rounded bg-emerald-600 text-[10px] font-black text-white">AQ</span>
                <span className="text-[13px] font-semibold text-slate-800">AL-QAVI TRADERS&nbsp;&nbsp;&nbsp;Trade 1.0&nbsp;&nbsp;(Offline Setup)</span>
                <span className={`ml-auto flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[12px] font-bold ${online ? 'bg-emerald-600 text-white' : 'bg-[#b3261e] text-white'}`}>
                    {online ? <Cloud size={13} /> : <CloudOff size={13} />}{online ? 'Online' : 'OFFLINE — no internet'}
                </span>
            </div>

            <div className="mx-auto max-w-[1120px] space-y-3 p-4">
                <div className="rounded-md border border-slate-400 bg-gradient-to-b from-white to-[#e4e4ee] py-1.5 text-center text-[22px] font-bold tracking-wide text-[#1f2bd6] shadow-sm">
                    WORK WITHOUT INTERNET
                </div>

                {!dev ? (
                    <div className={box}>
                        <div className="text-[15px] font-bold text-[#1b1f4b]">Set up this PC to work without internet</div>
                        <p className="mt-1 text-[13px] text-slate-700">
                            When the light or the internet goes, <b>Sale Invoice</b>, <b>Receipt Voucher</b>, <b>Payment Voucher</b> and <b>Purchase</b> keep working on this PC. Bills get this PC&apos;s own numbers
                            (like <b>S26-SKD1-00001</b>) so they can never clash with the other office or another PC. When the internet comes back, everything is sent by itself — once, never twice.
                        </p>
                        <div className="mt-3 flex flex-wrap items-end gap-3">
                            <label className="text-[13px] font-semibold text-[#1b1f4b]">Office
                                <select value={office} onChange={(e) => setOffice(e.target.value as any)} className="mt-1 block h-8 w-44 border border-slate-400 bg-white px-2 text-[13px]">
                                    <option value="">— choose —</option>
                                    <option value="SKD">Skardu</option>
                                    <option value="GLT">Gilgit</option>
                                </select>
                            </label>
                            <label className="text-[13px] font-semibold text-[#1b1f4b]">PC name (optional)
                                <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Counter PC" maxLength={80}
                                    className="mt-1 block h-8 w-60 border border-slate-400 bg-white px-2 text-[13px]" />
                            </label>
                            <button type="button" onClick={setup} disabled={!!busy || !online} className={ACTION_BTN}>
                                {busy ? <Loader2 size={14} className="animate-spin" /> : <><MonitorSmartphone size={14} className="mr-1" /> Set up this PC</>}
                            </button>
                        </div>
                        {busy && <div className="mt-2 flex items-center gap-2 text-[12.5px] text-slate-700"><Loader2 size={13} className="animate-spin" />{busy}</div>}
                        {!online && <div className="mt-2 text-[12.5px] font-semibold text-[#b3261e]">Setting up needs internet.</div>}
                    </div>
                ) : (
                    <>
                        <div className="flex flex-wrap gap-1">
                            {tabBtn('pc', 'This PC')}
                            {tabBtn('waiting', 'Waiting to send', queue.length)}
                            {tabBtn('sent', 'Sent from this PC')}
                            {tabBtn('problems', 'Problems (all PCs)')}
                            {tabBtn('pcs', 'Offline PCs')}
                        </div>

                        {tab === 'pc' && (
                            <div className={`${box} grid gap-4 md:grid-cols-2`}>
                                <div className="space-y-1.5 text-[13.5px]">
                                    <div className="text-[15px] font-bold text-[#1b1f4b]">This PC: <span className="text-[#1f2bd6]">{dev.code}</span> · {dev.office_name}{dev.name ? ` · ${dev.name}` : ''}</div>
                                    <div>Next offline sale invoice: <b>{nextNos.sale}</b></div>
                                    <div>Next offline receipt / payment voucher: <b>{nextNos.receipt}</b></div>
                                    <div>Next offline purchase: <b>{nextNos.purchase}</b></div>
                                    <div>Offline data downloaded: <b>{ago(snapAt)}</b> <span className="text-slate-500">({fmtDT(snapAt)} · {counts.products} products · {counts.customers} customers)</span></div>
                                    <div>Waiting to send: <b>{queue.length}</b>{blocked.length ? <span className="ml-2 font-bold text-[#b3261e]">{blocked.length} refused — see Waiting</span> : null}</div>
                                    <div>Last sending: <b>{sync.last ? ago(new Date(sync.last).toISOString()) : '—'}</b>{sync.message ? ` · ${sync.message}` : ''}</div>
                                    {sync.needLogin && <div className="font-bold text-[#b3261e]">Sign in again (online) so the entries can be sent.</div>}
                                </div>
                                <div className="space-y-2">
                                    <button type="button" onClick={() => prepare()} disabled={!!busy || !online} className={`${ACTION_BTN} w-full justify-center`}>
                                        <RefreshCw size={14} className="mr-1" /> Download data &amp; save pages now
                                    </button>
                                    <button type="button" onClick={sendNow} disabled={!!busy || !queue.length} className={`${ACTION_BTN} w-full justify-center`}>
                                        <Send size={14} className="mr-1" /> Send waiting entries now
                                    </button>
                                    <button type="button" onClick={stopHere} disabled={!!busy} className="h-8 w-full border border-slate-400 bg-white text-[12.5px] font-semibold text-slate-600 hover:bg-red-50 hover:text-[#b3261e]">
                                        Stop offline working on this PC
                                    </button>
                                    {busy && <div className="flex items-center gap-2 text-[12.5px] text-slate-700"><Loader2 size={13} className="animate-spin" />{busy}</div>}
                                    <p className="text-[12px] leading-snug text-slate-600">
                                        Data refreshes by itself every 30 minutes while online. Before a long power cut, press <b>Download</b> once. Keep using the <b>same browser</b> on this PC and do not clear its history/data.
                                    </p>
                                </div>
                            </div>
                        )}

                        {tab === 'waiting' && (
                            <div className={box}>
                                {!queue.length ? <div className="text-[13px] text-slate-600">Nothing waiting — everything made on this PC has been sent.</div> : (
                                    <table className="w-full border-collapse bg-white">
                                        <thead><tr><th className={th}>Number(s)</th><th className={th}>Bill</th><th className={th}>Made</th><th className={th}>By</th><th className={th}>Status</th><th className={th}></th></tr></thead>
                                        <tbody>{queue.map((e) => (
                                            <tr key={e.client_ref}>
                                                <td className={`${td} font-bold`}>{e.numbers.join(', ')}</td>
                                                <td className={td}>{KIND[e.kind] || e.kind} · {e.summary.split(' · ').slice(1).join(' · ')}</td>
                                                <td className={td}>{fmtDT(e.made_at)}</td>
                                                <td className={td}>{e.user}</td>
                                                <td className={td}>{e.status === 'blocked' ? <span className="font-bold text-[#b3261e]">Refused: {e.error}</span> : 'Waiting for internet'}</td>
                                                <td className={`${td} whitespace-nowrap`}>
                                                    {e.print?.map((p, i) => <button key={p.id} type="button" onClick={() => printEntry(e, i)} className="mr-1 inline-flex items-center gap-1 border border-slate-400 bg-white px-2 py-0.5 text-[12px] hover:bg-indigo-50"><Printer size={12} />{e.print!.length > 1 ? p.invoice_no.slice(-5) : 'Print'}</button>)}
                                                    {e.status === 'blocked' && <button type="button" onClick={() => removeBlocked(e)} className="inline-flex items-center gap-1 border border-red-300 bg-white px-2 py-0.5 text-[12px] text-[#b3261e]"><Trash2 size={12} />Remove</button>}
                                                </td>
                                            </tr>
                                        ))}</tbody>
                                    </table>
                                )}
                            </div>
                        )}

                        {tab === 'sent' && (
                            <div className={box}>
                                {!sent.length ? <div className="text-[13px] text-slate-600">Nothing sent from this PC in the last 60 days.</div> : (
                                    <table className="w-full border-collapse bg-white">
                                        <thead><tr><th className={th}>Number(s)</th><th className={th}>Bill</th><th className={th}>Made</th><th className={th}>Sent</th><th className={th}>Server</th><th className={th}></th></tr></thead>
                                        <tbody>{sent.map((e) => {
                                            const s = e.server || { status: '' };
                                            const saved: string[] = e.kind === 'purchase' ? (s.result?.purchases || []).map((x: any) => x.purchase_no)
                                                : (s.result?.invoices || []).map((x: any) => x.tracking_id).concat(s.result?.voucher_no ? [s.result.voucher_no] : []);
                                            const differs = saved.length && saved.join(',') !== e.numbers.join(',');
                                            return (
                                                <tr key={e.client_ref}>
                                                    <td className={`${td} font-bold`}>{e.numbers.join(', ')}</td>
                                                    <td className={td}>{KIND[e.kind] || e.kind} · {e.summary.split(' · ').slice(1).join(' · ')}</td>
                                                    <td className={td}>{fmtDT(e.made_at)}</td>
                                                    <td className={td}>{fmtDT(e.sent_at)}</td>
                                                    <td className={td}>
                                                        {s.status === 'done' ? <span className="font-bold text-emerald-700">Saved{differs ? ` as ${saved.join(', ')} (it had reached the server before the connection dropped)` : ''}</span>
                                                            : s.status === 'problem' ? <span className="font-bold text-[#b3261e]">Problem: {s.problem} — see Problems</span> : s.status}
                                                        {s.notes ? <div className="mt-0.5 whitespace-pre-line text-[11.5px] text-amber-800">Stock check: {s.notes}</div> : null}
                                                    </td>
                                                    <td className={`${td} whitespace-nowrap`}>{e.print?.map((p, i) => <button key={p.id} type="button" onClick={() => printEntry(e, i)} className="mr-1 inline-flex items-center gap-1 border border-slate-400 bg-white px-2 py-0.5 text-[12px] hover:bg-indigo-50"><Printer size={12} />{e.print!.length > 1 ? p.invoice_no.slice(-5) : 'Print'}</button>)}</td>
                                                </tr>
                                            );
                                        })}</tbody>
                                    </table>
                                )}
                            </div>
                        )}

                        {tab === 'problems' && (
                            <div className={box}>
                                {!online ? <div className="text-[13px] text-slate-600">Needs internet.</div> : problems === null ? <Loader2 className="animate-spin" size={16} /> : !problems.length ? (
                                    <div className="text-[13px] text-emerald-800 font-semibold">No problems — every offline entry from every PC is saved.</div>
                                ) : (
                                    <>
                                        <p className="mb-2 text-[12.5px] text-slate-700">These offline entries reached the server but could not be saved (nothing of them was saved). Fix the cause (e.g. add back a deleted product or customer) and press <b>Retry</b>, or enter the bill by hand and press <b>Discard</b>.</p>
                                        <table className="w-full border-collapse bg-white">
                                            <thead><tr><th className={th}>Number(s)</th><th className={th}>PC</th><th className={th}>Made</th><th className={th}>By</th><th className={th}>Problem</th><th className={th}></th></tr></thead>
                                            <tbody>{problems.map((r) => (
                                                <tr key={r.id}>
                                                    <td className={`${td} font-bold`}>{r.numbers.join(', ')}<div className="font-normal text-slate-500">{KIND[r.kind] || r.kind}</div></td>
                                                    <td className={td}>{r.device} · {r.office}</td>
                                                    <td className={td}>{fmtDT(r.made_at)}</td>
                                                    <td className={td}>{r.made_by}</td>
                                                    <td className={`${td} text-[#b3261e]`}>{r.problem}</td>
                                                    <td className={`${td} whitespace-nowrap`}>
                                                        <button type="button" onClick={() => retry(r)} className="mr-1 inline-flex items-center gap-1 border border-slate-400 bg-white px-2 py-0.5 text-[12px] hover:bg-indigo-50"><RotateCcw size={12} />Retry</button>
                                                        <button type="button" onClick={() => discard(r)} className="inline-flex items-center gap-1 border border-red-300 bg-white px-2 py-0.5 text-[12px] text-[#b3261e]"><Trash2 size={12} />Discard</button>
                                                    </td>
                                                </tr>
                                            ))}</tbody>
                                        </table>
                                    </>
                                )}
                            </div>
                        )}

                        {tab === 'pcs' && (
                            <div className={box}>
                                {!online ? <div className="text-[13px] text-slate-600">Needs internet.</div> : pcs === null ? <Loader2 className="animate-spin" size={16} /> : (
                                    <table className="w-full border-collapse bg-white">
                                        <thead><tr><th className={th}>Code</th><th className={th}>Office</th><th className={th}>Name</th><th className={th}>Set up</th><th className={th}>Last seen</th><th className={th}>Saved</th><th className={th}>Problems</th><th className={th}></th></tr></thead>
                                        <tbody>{pcs.map((p) => (
                                            <tr key={p.id} className={p.active ? '' : 'text-slate-400'}>
                                                <td className={`${td} font-bold`}>{p.code}{p.code === dev.code ? ' (this PC)' : ''}</td>
                                                <td className={td}>{p.office_name}</td>
                                                <td className={td}>{p.name || '—'}</td>
                                                <td className={td}>{fmtDT(p.registered_at)}{p.registered_by ? ` · ${p.registered_by}` : ''}</td>
                                                <td className={td}>{ago(p.last_seen)}</td>
                                                <td className={td}>{p.saved}</td>
                                                <td className={`${td} ${p.problems ? 'font-bold text-[#b3261e]' : ''}`}>{p.problems}</td>
                                                <td className={td}>{p.active ? <button type="button" onClick={() => retirePc(p)} className="border border-red-300 bg-white px-2 py-0.5 text-[12px] text-[#b3261e]">Stop</button> : 'Stopped'}</td>
                                            </tr>
                                        ))}</tbody>
                                    </table>
                                )}
                            </div>
                        )}
                    </>
                )}

                <div className="flex justify-end">
                    <button type="button" onClick={closeTradeWindow} className={ACTION_BTN}><span className="underline">C</span>lose</button>
                </div>
            </div>
            {ask && <ConfirmBox msg={ask.msg} onNo={() => setAsk(null)} onYes={() => { const fn = ask.yes; setAsk(null); fn(); }} />}
        </div>
    );
}
