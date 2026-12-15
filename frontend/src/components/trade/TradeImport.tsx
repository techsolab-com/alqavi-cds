"use client";

/*
 * Trade 1.0 — Import from Excel.
 *
 * Products or Customers from an .xlsx / .csv sheet: download the template, fill it,
 * pick the file. Every row is checked first and shown (Ready / the problem); Import
 * then saves the ready rows one by one through the same screens' save — so the same
 * rules apply (one name per company, bar codes unique, …). Rows already in the
 * system are skipped, so the same file can be imported twice safely.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import toast from 'react-hot-toast';
import * as XLSX from 'xlsx';
import api from '@/lib/axios';
import { ConfirmBox, ACTION_BTN, closeTradeWindow } from '@/components/trade/TradeSaleInvoice';
import TradeWinShell, { Grid, num, errText, CUSTOMER_CLASSES } from '@/components/trade/TradeWinShell';

type Kind = 'products' | 'customers';
type Row = { cells: Record<string, string>; status: string; ok: boolean; done?: boolean };

const COLS: Record<Kind, { key: string; head: string; need?: boolean; sample: string }[]> = {
    products: [
        { key: 'name', head: 'Product Name', need: true, sample: 'Rose Soap 100g' },
        { key: 'company', head: 'Company', need: true, sample: 'Unilever' },
        { key: 'category', head: 'Category', need: true, sample: 'Soap' },
        { key: 'packing', head: 'Packing', sample: '12' },
        { key: 'carton', head: 'Carton Pcs', sample: '72' },
        { key: 'barcode', head: 'Bar Code', sample: '' },
        { key: 'expiry', head: 'Expiry Apply', sample: 'No' },
        { key: 'pur', head: 'Pur Rate', sample: '85' },
        { key: 'sale', head: 'Sale Rate', sample: '95' },
        { key: 'retail', head: 'Retail Rate', sample: '110' },
    ],
    customers: [
        { key: 'name', head: 'Customer Name', need: true, sample: 'Madina General Store' },
        { key: 'cell', head: 'Cell', sample: '03001234567' },
        { key: 'contact', head: 'Contact Person', sample: 'Ali' },
        { key: 'address', head: 'Address', sample: 'Main Bazar' },
        { key: 'area', head: 'Area', sample: '' },
        { key: 'limit', head: 'Credit Limit', sample: '50000' },
        { key: 'class', head: 'Customer Class', sample: 'Retail' },
    ],
};
const norm = (s: any) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const CUSTOMER_GROUP = '1202';

async function pages(url: string): Promise<any[]> {
    const all: any[] = [];
    for (let page = 1; page <= 50; page++) {
        const { data } = await api.get(url, { params: { page, page_size: 100 } });
        if (Array.isArray(data)) { all.push(...data); break; }
        all.push(...(data.results || []));
        if (!data.next) break;
    }
    return all;
}

export default function TradeImport() {
    const [ask, setAsk] = useState<null | { msg: string; yes: () => void }>(null);
    const [kind, setKind] = useState<Kind>('products');
    const [rows, setRows] = useState<Row[] | null>(null);
    const [file, setFile] = useState('');
    const [busy, setBusy] = useState(false);
    const [done, setDone] = useState(0);
    const [addMissing, setAddMissing] = useState(true);
    const fileRef = useRef<HTMLInputElement>(null);
    const stop = useRef(false);

    // What exists already: to match names and skip duplicates.
    const [companies, setCompanies] = useState<{ id: string; name: string }[]>([]);
    const [categories, setCategories] = useState<{ id: string; name: string }[]>([]);
    const [products, setProducts] = useState<{ name: string; company: string; barcode: string }[]>([]);
    const [areas, setAreas] = useState<{ id: string; name: string; code: string }[]>([]);
    const [custNames, setCustNames] = useState<Set<string>>(new Set());
    const loadLookups = async () => {
        try {
            const [co, ca, pr, ar, acc] = await Promise.all([
                pages('v1/company/companies/'), api.get('v1/sales/trade-categories/').then((r) => r.data),
                api.get('v1/products/items/trade_list/').then((r) => r.data), pages('v1/company/areas/'),
                api.get('v1/company/ledger-accounts/').then((r) => r.data),
            ]);
            setCompanies(co.map((c: any) => ({ id: String(c.id), name: String(c.name) })));
            setCategories(ca.map((c: any) => ({ id: String(c.id), name: String(c.name) })));
            setProducts(pr.map((p: any) => ({ name: norm(p.name), company: norm(p.company), barcode: String(p.barcode || '').trim().toLowerCase() })));
            setAreas(ar.map((a: any) => ({ id: String(a.id), name: String(a.name), code: String(a.code || '') })));
            setCustNames(new Set(acc.filter((a: any) => String(a.group) === CUSTOMER_GROUP).map((a: any) => norm(a.name))));
        } catch { toast.error('Could not load the existing companies / products / customers.'); }
    };
    useEffect(() => { loadLookups(); }, []);

    const byName = (list: { id: string; name: string }[], name: string) => list.find((x) => norm(x.name) === norm(name));

    const check = (k: Kind, cells: Record<string, string>, seen: Set<string>): { ok: boolean; status: string } => {
        const name = (cells.name || '').trim();
        if (!name) return { ok: false, status: 'No name' };
        if (k === 'products') {
            if (!cells.company?.trim()) return { ok: false, status: 'No company' };
            if (!cells.category?.trim()) return { ok: false, status: 'No category' };
            const key = norm(name) + '|' + norm(cells.company);
            if (seen.has(key)) return { ok: false, status: 'Twice in the file' };
            seen.add(key);
            if (products.some((p) => p.name === norm(name) && p.company === norm(cells.company))) return { ok: false, status: 'Already in products — skipped' };
            const bc = (cells.barcode || '').trim().toLowerCase();
            if (bc && products.some((p) => p.barcode === bc)) return { ok: false, status: 'Bar code already used — skipped' };
            const packing = cells.packing ? Math.floor(num(cells.packing)) : 1;
            const carton = cells.carton ? Math.floor(num(cells.carton)) : packing;
            if (packing < 1) return { ok: false, status: 'Packing must be 1 or more' };
            if (carton < packing) return { ok: false, status: 'Carton pcs less than packing' };
            const miss = [!byName(companies, cells.company) && 'company', !byName(categories, cells.category) && 'category'].filter(Boolean);
            if (miss.length && !addMissing) return { ok: false, status: `New ${miss.join(' & ')} — tick "Add missing"` };
            const rates = [cells.pur, cells.sale, cells.retail].filter((v) => String(v || '').trim() !== '');
            if (rates.length && (rates.length < 3 || rates.some((v) => num(v) <= 0))) return { ok: false, status: 'Give all three rates, or none' };
            if (rates.length && /^y/i.test(cells.expiry || '')) return { ok: true, status: 'Ready (rates need an expiry date — set them in Update Rates)' };
            return { ok: true, status: miss.length ? `Ready (adds new ${miss.join(' & ')})` : 'Ready' };
        }
        if (seen.has(norm(name))) return { ok: false, status: 'Twice in the file' };
        seen.add(norm(name));
        if (custNames.has(norm(name))) return { ok: false, status: 'Customer already exists — skipped' };
        if (cells.limit && num(cells.limit) < 0) return { ok: false, status: 'Credit limit is negative' };
        if (cells.area && !areas.some((a) => norm(a.name) === norm(cells.area))) return { ok: true, status: `Ready (area "${cells.area}" not found — left empty)` };
        return { ok: true, status: 'Ready' };
    };
    const recheck = (k: Kind, rs: Row[]) => { const seen = new Set<string>(); return rs.map((r) => (r.done ? r : { ...r, ...check(k, r.cells, seen) })); };
    useEffect(() => { if (rows && !busy) setRows((rs) => rs && recheck(kind, rs)); }, [addMissing, companies, categories, products, areas, custNames]); // eslint-disable-line react-hooks/exhaustive-deps

    const template = () => {
        const cols = COLS[kind];
        const ws = XLSX.utils.aoa_to_sheet([cols.map((c) => c.head), cols.map((c) => c.sample)]);
        ws['!cols'] = cols.map((c) => ({ wch: Math.max(12, c.head.length + 4) }));
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, kind === 'products' ? 'Products' : 'Customers');
        XLSX.writeFile(wb, kind === 'products' ? 'Products template.xlsx' : 'Customers template.xlsx');
    };

    const read = async (f: File) => {
        try {
            const wb = XLSX.read(await f.arrayBuffer(), { type: 'array' });
            const raw: any[][] = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '', raw: false });
            const head = (raw[0] || []).map(norm);
            const cols = COLS[kind];
            const idx = cols.map((c) => head.findIndex((h) => h === norm(c.head) || h === norm(c.key)));
            if (idx[0] < 0) { toast.error(`The first row must have the column headings — "${cols[0].head}" is missing. Download the template.`, { duration: 8000 }); return; }
            const body = raw.slice(1).filter((r) => r.some((v) => String(v).trim() !== ''));
            if (!body.length) { toast.error('The sheet has no rows under the headings.'); return; }
            if (body.length > 3000) { toast.error('At most 3,000 rows at a time. Split the file.'); return; }
            const list: Row[] = body.map((r) => {
                const cells: Record<string, string> = {};
                cols.forEach((c, i) => { cells[c.key] = idx[i] >= 0 ? String(r[idx[i]] ?? '').trim() : ''; });
                return { cells, ok: false, status: '' };
            });
            setFile(f.name); setDone(0); setRows(recheck(kind, list));
        } catch { toast.error('Could not read the file. Save it as .xlsx and try again.'); }
    };

    const saveProduct = async (c: Record<string, string>) => {
        let co = byName(companies, c.company);
        if (!co) {
            const { data } = await api.post('v1/company/companies/', { name: c.company.trim() });
            co = { id: String(data.id), name: String(data.name) }; setCompanies((x) => [...x, co!]);
        }
        let ca = byName(categories, c.category);
        if (!ca) {
            const { data } = await api.post('v1/sales/trade-categories/', { name: c.category.trim() });
            ca = { id: String(data.id), name: String(data.name) }; setCategories((x) => [...x, ca!]);
        }
        const packing = c.packing ? Math.floor(num(c.packing)) : 1;
        const fd = new FormData();
        fd.append('name', c.name.trim()); fd.append('company', co.id); fd.append('category', ca.id);
        fd.append('barcode', c.barcode || ''); fd.append('packing', String(packing));
        fd.append('carton', String(c.carton ? Math.floor(num(c.carton)) : packing));
        fd.append('expiry_apply', /^y/i.test(c.expiry || '') ? 'Yes' : 'No'); fd.append('status', 'ACTIVE');
        const { data } = await api.post('v1/products/items/trade_save/', fd);
        if (num(c.pur) > 0 && num(c.sale) > 0 && num(c.retail) > 0 && !/^y/i.test(c.expiry || '')) {
            await api.post('v1/products/items/rate_expiry_update/', { product: data.id, pur_rate: c.pur, sale_rate: c.sale, retail_rate: c.retail });
        }
        return `Saved — PID ${data.pid}`;
    };
    const saveCustomer = async (c: Record<string, string>) => {
        const area = c.area ? (areas.find((a) => norm(a.name) === norm(c.area) && a.code.toUpperCase().startsWith('A')) || areas.find((a) => norm(a.name) === norm(c.area))) : undefined;
        const cls = CUSTOMER_CLASSES.find((x) => norm(x) === norm(c.class)) || (c.class || '').trim();
        const { data } = await api.post('v1/company/ledger-accounts/', {
            group: CUSTOMER_GROUP, name: c.name.trim(), cell_no: c.cell || '', contact_person: c.contact || '', address: c.address || '',
            area: area?.id || null, credit_limit: num(c.limit) > 0 ? c.limit : null, customer_class: cls, status: 'active',
        });
        return `Saved — ${data.acc_id}`;
    };

    const ready = rows ? rows.filter((r) => r.ok && !r.done).length : 0;
    const run = () => {
        if (!rows || !ready) return;
        setAsk({
            msg: `Import ${ready} ${kind}? Rows marked with a problem are left out.`,
            yes: async () => {
                setBusy(true); stop.current = false;
                let n = 0, failed = 0;
                const list = [...rows];
                for (let i = 0; i < list.length; i++) {
                    if (stop.current) break;
                    const r = list[i];
                    if (!r.ok || r.done) continue;
                    try {
                        const msg = kind === 'products' ? await saveProduct(r.cells) : await saveCustomer(r.cells);
                        list[i] = { ...r, done: true, ok: true, status: msg }; n++;
                    } catch (err: any) {
                        const d = err?.response?.data;
                        list[i] = { ...r, ok: false, status: 'Failed: ' + String(d?.error || errText(err, 'could not save')) }; failed++;
                    }
                    setRows([...list]); setDone(n);
                }
                setBusy(false);
                toast.success(`${n} saved${failed ? `, ${failed} failed (see the list)` : ''}.`, { duration: 7000 });
                loadLookups();
            },
        });
    };

    const cols = COLS[kind];
    const shown = useMemo(() => (rows || []).map((r, i) => [
        i + 1, ...cols.map((c) => r.cells[c.key]),
        <span key="s" className={r.done ? 'font-semibold text-emerald-700' : r.ok ? 'text-[#1f2bd6]' : 'text-red-700'}>{r.status}</span>,
    ]), [rows, cols]);

    return (
        <TradeWinShell title="Import from Excel" width={1240} height={720} bg="#e1ecf4">
            <div className="flex shrink-0 flex-wrap items-center gap-3 rounded-md border border-[#9db6d8] bg-white/50 px-4 py-3">
                <span className="text-[14px] font-semibold text-[#1b1f4b]">Import</span>
                <div className="flex gap-1">
                    {(['products', 'customers'] as const).map((k) => (
                        <button key={k} type="button" disabled={busy} onClick={() => { setKind(k); setRows(null); setFile(''); }}
                            className={`h-8 w-[120px] rounded border text-[13px] ${kind === k ? 'border-[#1d4f91] bg-[#1d4f91] text-white' : 'border-slate-400 bg-white hover:bg-sky-50'}`}>
                            {k === 'products' ? 'Products' : 'Customers'}
                        </button>
                    ))}
                </div>
                <button type="button" onClick={template} className={ACTION_BTN}>1. Download template</button>
                <button type="button" disabled={busy} onClick={() => fileRef.current?.click()} className={ACTION_BTN}>2. Choose file…</button>
                <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" className="hidden"
                    onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) read(f); }} />
                {kind === 'products' && (
                    <label className="flex items-center gap-1.5 text-[12.5px]">
                        <input type="checkbox" checked={addMissing} disabled={busy} onChange={(e) => setAddMissing(e.target.checked)} className="h-4 w-4 accent-[#1d4f91]" />
                        Add missing companies / categories
                    </label>
                )}
                <span className="ml-auto truncate text-[12.5px] text-slate-600">{file ? `${file} · ${rows?.length || 0} rows · ${ready} ready` : 'Columns marked * in the template are needed.'}</span>
            </div>

            {rows ? (
                <Grid head={['#', ...cols.map((c) => c.head + (c.need ? ' *' : '')), 'Check']}
                    widths={[4, ...cols.map(() => undefined), 22]} empty="No rows." rows={shown} />
            ) : (
                <div className="flex flex-1 flex-col items-center justify-center gap-2 rounded border border-dashed border-slate-400 bg-white/40 text-[13.5px] text-slate-600"
                    onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files?.[0]; if (f) read(f); }}>
                    <p className="text-[15px] font-semibold text-[#1b1f4b]">Download the template, fill it in Excel, then choose the file (or drop it here).</p>
                    <p>{kind === 'products'
                        ? 'Needed: Product Name, Company, Category. Packing / Carton default to 1. Rates are optional (give all three).'
                        : 'Needed: Customer Name. They are added under Receivables (1202). Opening balances go in Opening Receivable.'}</p>
                    <p>Rows already in the system are skipped — importing the same file twice is safe.</p>
                </div>
            )}

            <div className="flex shrink-0 items-center justify-end gap-3">
                {busy && <span className="mr-auto flex items-center gap-2 text-[13px] text-[#1d4f91]"><Loader2 size={14} className="animate-spin" /> Saving… {done} done</span>}
                {busy && <button type="button" onClick={() => { stop.current = true; }} className={ACTION_BTN}>Stop</button>}
                <button type="button" onClick={run} disabled={busy || !ready} className={ACTION_BTN}>
                    <span className="underline">I</span>mport {ready ? `${ready} rows` : ''}
                </button>
                <button type="button" disabled={busy} onClick={() => setAsk({ msg: 'Do you want to Close the Form ?', yes: closeTradeWindow })} className={ACTION_BTN}><span className="underline">C</span>lose</button>
            </div>
            {ask && <ConfirmBox msg={ask.msg} onNo={() => setAsk(null)} onYes={() => { const fn = ask.yes; setAsk(null); fn(); }} />}
        </TradeWinShell>
    );
}
