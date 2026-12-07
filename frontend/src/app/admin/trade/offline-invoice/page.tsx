"use client";

import { useEffect, useState } from 'react';
import TradeInvoicePrint from '@/components/trade/TradeInvoicePrint';

/** Print of an invoice made offline (?id=off-…) — works with no internet. */
export default function OfflineInvoicePage() {
    const [id, setId] = useState<string | null>(null);
    useEffect(() => {
        const q = new URLSearchParams(window.location.search);
        setId(q.get('id') || window.location.pathname.split('/').pop() || '');
    }, []);
    return id ? <TradeInvoicePrint id={id} /> : null;
}
