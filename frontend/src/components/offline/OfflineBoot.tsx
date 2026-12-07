'use client';

/**
 * On a PC set up for offline work (Trade › Offline Setup): starts the connection
 * watch + automatic sending, installs the offline page copy (service worker), and
 * shows a small status badge — Online / OFFLINE, entries waiting, problems.
 * On any other PC it renders nothing and does nothing.
 */
import { useEffect, useState } from 'react';
import { CloudOff, Cloud, Loader2, AlertTriangle } from 'lucide-react';
import { getDevice, isOnline, onChange, startWatching } from '@/lib/offline/state';
import { idbAll } from '@/lib/offline/db';
import { startAutoSync, syncNow, syncState } from '@/lib/offline/sync';
import type { Entry } from '@/lib/offline/local';

export function registerOfflineWorker() {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return Promise.resolve(null);
    return navigator.serviceWorker.register('/offline-sw.js', { scope: '/' }).catch(() => null);
}

export default function OfflineBoot({ compact = false }: { compact?: boolean }) {
    const [dev, setDev] = useState(getDevice());
    const [online, setOnline] = useState(true);
    const [waiting, setWaiting] = useState(0);
    const [blocked, setBlocked] = useState(0);
    const [problems, setProblems] = useState(0);
    const [sync, setSync] = useState(syncState());

    useEffect(() => {
        const refresh = async () => {
            const d = getDevice();
            setDev(d);
            if (!d) return;
            setOnline(isOnline());
            setSync(syncState());
            const q = await idbAll<Entry>('queue').catch(() => []);
            setWaiting(q.length);
            setBlocked(q.filter((e) => e.status === 'blocked').length);
            const s = await idbAll<Entry>('sent').catch(() => []);
            setProblems(s.filter((e) => e.server?.status === 'problem' && Date.now() - new Date(e.sent_at || 0).getTime() < 3 * 864e5).length);
        };
        if (getDevice()) {
            startWatching();
            startAutoSync();
            registerOfflineWorker();
        }
        refresh();
        const off = onChange(() => refresh());
        const t = setInterval(refresh, 15000);
        return () => { off(); clearInterval(t); };
    }, []);

    if (!dev) return null;
    const color = !online ? 'bg-[#b3261e] text-white border-[#8c1d17]'
        : blocked || problems ? 'bg-amber-400 text-amber-950 border-amber-600'
            : waiting ? 'bg-[#1f6fd6] text-white border-[#1854a3]' : 'bg-emerald-600 text-white border-emerald-700';
    const text = !online
        ? `OFFLINE${waiting ? ` · ${waiting} waiting` : ''}`
        : sync.running ? (sync.message || 'Sending…')
            : sync.needLogin ? 'Sign in again to send'
                : blocked ? `${blocked} not sent — open Offline Setup`
                    : problems ? `${problems} problem${problems > 1 ? 's' : ''} — see Offline Setup`
                        : waiting ? `${waiting} waiting to send` : 'Online · all sent';
    return (
        <button type="button"
            onClick={() => { if (online && waiting) syncNow(); else window.open('/admin/trade/offline', 'trade:offline', 'popup=yes,width=1180,height=820'); }}
            title={`This PC: ${dev.code} (${dev.office_name}). ${online ? 'Connected to the server.' : 'No internet — Sale Invoice, Receipt, Payment Voucher and Purchase are saved on this PC and sent automatically when the internet is back.'}`}
            className={`no-print fixed bottom-2 left-2 z-[9999] flex items-center gap-1.5 rounded-full border px-3 ${compact ? 'py-0.5 text-[11px]' : 'py-1 text-[12px]'} font-bold shadow-lg ${color}`}>
            {!online ? <CloudOff size={14} /> : sync.running ? <Loader2 size={14} className="animate-spin" /> : blocked || problems ? <AlertTriangle size={14} /> : <Cloud size={14} />}
            <span>{dev.code}</span><span className="opacity-60">|</span><span>{text}</span>
        </button>
    );
}
