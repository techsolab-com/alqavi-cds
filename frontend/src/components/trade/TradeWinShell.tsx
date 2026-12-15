"use client";

/* The frame the newer Trade 1.0 windows share: title bar + a scaled stage, plus small helpers. */

import { useEffect, type ReactNode } from 'react';
import FitStage from '@/components/trade/FitStage';

export const CUSTOMER_CLASSES = ['Retail', 'Wholesale', 'Mart', 'Medical Store', 'Distributor'];

export const num = (v: any) => { const n = parseFloat(v); return isFinite(n) ? n : 0; };
export const fmt = (n: number) => (Math.round(n * 100) / 100).toLocaleString('en-US', { maximumFractionDigits: 2 });
export const today = () => new Date().toISOString().slice(0, 10);
export const dmy = (iso: string | null | undefined) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('-') : '');
export const errText = (err: any, fallback = 'Could not save.') => {
    const d = err?.response?.data;
    return String(d?.detail || (d && typeof d === 'object' && Object.values(d)[0]) || fallback);
};

export const TH = 'border-b border-r border-slate-400 px-1.5 py-1 font-semibold';
export const TD = 'overflow-hidden text-ellipsis whitespace-nowrap border-b border-r border-slate-300 px-1.5 py-1';

export default function TradeWinShell({ title, width, height, bg = '#dfe3f6', children }: {
    title: string; width: number; height: number; bg?: string; children: ReactNode;
}) {
    useEffect(() => { document.title = `AL-QAVI TRADERS  Trade 1.0  ( ${title} )`; }, [title]);
    return (
        <div className="h-screen overflow-hidden font-sans text-slate-900" style={{ background: bg }}>
            <FitStage width={width} height={height} className="flex flex-col overflow-hidden">
                <div className="flex shrink-0 items-center gap-2 border-b border-[#9da1d8] bg-gradient-to-r from-[#c9d6f5] via-[#dfe7fb] to-[#c9d6f5] px-3 py-1">
                    <span className="flex h-5 w-5 items-center justify-center rounded bg-emerald-600 text-[10px] font-black text-white">AQ</span>
                    <span className="text-[13px] font-semibold text-slate-800">AL-QAVI TRADERS&nbsp;&nbsp;&nbsp;Trade 1.0&nbsp;&nbsp;( {title} )</span>
                </div>
                <div className="flex min-h-0 flex-1 flex-col gap-3 p-4">{children}</div>
            </FitStage>
        </div>
    );
}

/** A plain table in the legacy grid look; rows are arrays of cells. */
export function Grid({ head, rows, right = [], empty, onRow, selected, widths }: {
    head: string[]; rows: ReactNode[][]; right?: number[]; empty: string;
    onRow?: (i: number) => void; selected?: number; widths?: (number | undefined)[];
}) {
    return (
        <div className="min-h-0 flex-1 overflow-auto rounded border border-slate-500 bg-white">
            <table className="w-full table-fixed border-collapse text-[12.5px]">
                {widths && <colgroup>{widths.map((w, i) => <col key={i} style={w ? { width: `${w}%` } : undefined} />)}</colgroup>}
                <thead className="sticky top-0 z-10 bg-gradient-to-b from-white to-[#e9e9f1] text-left">
                    <tr>{head.map((h, i) => <th key={i} className={`${TH} ${right.includes(i) ? 'text-right' : ''}`}>{h}</th>)}</tr>
                </thead>
                <tbody>
                    {rows.map((r, i) => (
                        <tr key={i} onClick={onRow ? () => onRow(i) : undefined}
                            className={`tabular-nums ${onRow ? 'cursor-pointer' : ''} ${selected === i ? 'bg-[#3b3f8f] text-white' : 'hover:bg-indigo-50'}`}>
                            {r.map((v, k) => <td key={k} className={`${TD} ${right.includes(k) ? 'text-right' : ''}`}>{v}</td>)}
                        </tr>
                    ))}
                    {!rows.length && <tr><td colSpan={head.length} className="px-3 py-4 text-center text-slate-500">{empty}</td></tr>}
                </tbody>
            </table>
        </div>
    );
}
