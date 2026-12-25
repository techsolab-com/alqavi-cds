/*
 * Amounts in words, the way they are said here (Crore / Lakh / Thousand):
 *   1234567 → "Twelve Lakh Thirty Four Thousand Five Hundred Sixty Seven"
 * Whole rupees — the paisa are left to the figure. A loss starts with "Minus".
 */
import type { CSSProperties } from 'react';

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen',
    'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function say(n: number): string {
    const out: string[] = [];
    const crore = Math.floor(n / 1e7);
    if (crore) out.push(`${say(crore)} Crore`);
    n %= 1e7;
    for (const [size, name] of [[1e5, 'Lakh'], [1e3, 'Thousand'], [100, 'Hundred']] as const) {
        const k = Math.floor(n / size);
        if (k) out.push(`${say(k)} ${name}`);
        n %= size;
    }
    if (n >= 20) { out.push(TENS[Math.floor(n / 10)]); n %= 10; }
    if (n) out.push(ONES[n]);
    return out.join(' ');
}

export function amountWords(v: number | null | undefined): string {
    if (v === null || v === undefined || !Number.isFinite(v)) return '';
    const n = Math.round(Math.abs(v));
    if (!n) return 'Zero';
    return `${v < 0 ? 'Minus ' : ''}${say(n)}`;
}

/** The words in small type under (block) or beside (inline) the figure. */
export function Words({ v, className = '', style, inline }: { v: number | null | undefined; className?: string; style?: CSSProperties; inline?: boolean }) {
    const w = amountWords(v);
    if (!w || w === 'Zero') return null;   // a nil figure needs no words
    const cls = `text-[10px] font-semibold normal-case leading-[1.15] tracking-normal opacity-80 ${className}`;
    return inline ? <span className={cls} style={style}>{w}</span> : <div className={`whitespace-normal ${cls}`} style={style}>{w}</div>;
}
