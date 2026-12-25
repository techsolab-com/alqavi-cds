"use client";

/*
 * AL-QAVI TRADER'S — Admin Dashboard (Trade console)
 * Top menu bar (File / Product / Sale / Accounts / Setup / Reports › Inventory, Ledgers,
 * Aging, Market Outstanding, Sales, Purchase, Accounts, Prints), a brand strip with quick
 * buttons, the period board (Today … This Year / From-To: figures + Sale by Date, Top 10
 * Products, Top Suppliers), the side panel (business position, credit by saleman, alerts)
 * and a status bar. The pieces live in components/trade/DashboardPanels.tsx.
 */

import React, { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Boxes, CalendarClock, ClipboardList, CreditCard, Receipt, ChevronDown, ChevronRight, X, ShoppingBag } from 'lucide-react';
import { authService } from '@/lib/auth';
import { productService } from '@/lib/api';
import api from '@/lib/axios';
import { openPopup } from '@/lib/popup';
import FitStage from '@/components/trade/FitStage';
import { PeriodBoard, Ribbon, SidePanel, StatusBar } from '@/components/trade/DashboardPanels';
import { canOpen, loadMyPerms, type MyPerms } from '@/lib/tradePerms';

/* The signed-in login's Trade rights (User-Role Permissions): windows it may not open are greyed out. */
function usePerms() {
    const [p, setP] = useState<MyPerms | null>(null);
    useEffect(() => { loadMyPerms().then(setP); }, []);
    return p;
}

/* ───────────────────────── Top menu bar (File / Product / …) ───────────────────────── */
// `inPlace` links navigate this window; every other item opens its screen in a
// pop-up window, like the legacy desktop app.
type MenuLink = { label?: string; href?: string; action?: 'logon' | 'logoff' | 'exit' | 'about'; inPlace?: boolean; disabled?: boolean; sub?: boolean; sep?: boolean; children?: MenuLink[] };
type Menu = { title: string; items: MenuLink[] };

// Same menus as the legacy Trade 1.0 console. Screens not built yet are greyed out.
const SEP: MenuLink = { sep: true };
const rp = (cat: string, key: string, label: string): MenuLink => ({ label, href: `/admin/trade/reports?cat=${cat}&report=${key}` });
const MENUS: Menu[] = [
    { title: 'File', items: [
        { label: 'Sale Man', href: '/admin/trade/staff' },
        { label: 'Salesman Targets & Salary', href: '/admin/trade/targets' },
        { label: 'Staff Attendance', href: '/admin/trade/attendance' },
        SEP,
        { label: 'Import from Excel (products / customers)', href: '/admin/trade/import' },
        SEP,
        { label: 'Log On', action: 'logon' },
        { label: 'Log Off', action: 'logoff' },
        { label: 'Exit', action: 'exit' },
    ] },
    { title: 'Product', items: [
        { label: 'Companies', href: '/admin/trade/companies' },
        { label: 'Product Category', href: '/admin/trade/product-category' },
        { label: 'Product Detail', href: '/admin/trade/product-detail' },
        SEP,
        { label: 'Purchase Order', href: '/admin/trade/purchase-order' },
        SEP,
        { label: 'Purchase Stock', href: '/admin/trade/purchase' },
        { label: 'Purchase Return', href: '/admin/trade/purchase-return' },
        SEP,
        { label: 'Product Stock Damage', href: '/admin/trade/damage-stock' },
        { label: 'Product Stock Damage Reverse', href: '/admin/trade/damage-reverse' },
        SEP,
        { label: 'Update Rates /  Expiry Date', href: '/admin/trade/update-rates' },
        SEP,
        { label: 'Schemes & Discounts (12+1, % off, bill slab)', href: '/admin/trade/schemes' },
    ] },
    { title: 'Sale', items: [
        { label: 'Sale Invoice', href: '/admin/trade/sale-invoice' },
        { label: 'Counter Sale (walk-in, cash)', href: '/admin/trade/counter-sale' },
        { label: 'Sale and Sale Return Records', href: '/admin/trade/sale-records' },
        SEP,
        { label: 'Sale Return', href: '/admin/trade/sale-return' },
        SEP,
        { label: 'Delivery (boy, delivered / returned)', href: '/admin/trade/delivery' },
        rp('413', 'delivery_report', 'Delivery Report'),
        SEP,
        { label: 'Schemes & Discounts', href: '/admin/trade/schemes' },
        rp('413', 'quotation_list', 'Quotation List'),
    ] },
    { title: 'Accounts', items: [
        { label: 'District', href: '/admin/trade/district' },
        { label: 'Main Area', href: '/admin/trade/main-area' },
        { label: 'Sub Area', href: '/admin/trade/sub-area' },
        { label: 'Accounts 2nd Level', href: '/admin/trade/accounts-2nd-level' },
        { label: 'Accounts 3rd Level', href: '/admin/trade/accounts-3rd-level' },
        { label: 'Chart of Accounts', href: '/admin/trade/chart-of-account' },
        SEP,
        { label: 'Financial Year', href: '/admin/trade/financial-year' },
        SEP,
        { label: 'Opening entries', sub: true, children: [
            { label: 'Opening Stock ( Add )', href: '/admin/trade/opening-stock-add' },
            { label: 'Opening Stock ( Less )', href: '/admin/trade/opening-stock-less' },
            SEP,
            { label: 'Opening Assets', href: '/admin/trade/opening-assets' },
            { label: 'Opening Receivable', href: '/admin/trade/opening-receivable' },
            { label: 'Opening Liabilities', href: '/admin/trade/opening-liabilities' },
        ] },
        SEP,
        { label: 'Receipt Voucher', href: '/admin/trade/receipt-voucher' },
        SEP,
        { label: 'Payment Voucher', href: '/admin/trade/payment-voucher' },
        SEP,
        { label: 'Expense Voucher', href: '/admin/trade/expense-voucher' },
        SEP,
        { label: 'Credit Card Voucher', href: '/admin/trade/card-voucher' },
        SEP,
        { label: 'Short / Excess', sub: true, children: [
            { label: 'Stock Excess', href: '/admin/trade/stock-excess' },
            { label: 'Stock Short', href: '/admin/trade/stock-short' },
            { label: 'Cash Excess', href: '/admin/trade/cash-excess' },
            { label: 'Cash Short', href: '/admin/trade/cash-short' },
        ] },
        { label: 'Day Close (cash count)', href: '/admin/trade/day-close' },
        { label: 'Customer / Supplier Adjustment', href: '/admin/trade/adjustment' },
        SEP,
        { label: 'Bank', sub: true, children: [
            { label: 'Bank Deposit', disabled: true },
            SEP,
            { label: 'Bank Withdrawal', href: '/admin/trade/bank-withdrawal' },
            SEP,
            { label: 'Cheque Management', href: '/admin/trade/cheque-management' },
        ] },
        { label: 'Add Credit Card', href: '/admin/trade/credit-card' },
        { label: 'Credit Card Report', href: '/admin/trade/credit-card-report' },
        rp('407', 'card_wise', 'Credit Card Report (Card-wise: credit, sale, purchase, profit / loss)'),
        rp('407', 'card_wise_detail', 'Credit Card Report (Detail, every entry)'),
        SEP,
        { label: 'Post Voucher (Manually)', href: '/admin/trade/general-voucher' },
        { label: 'Forward the Profit and Loss', href: '/admin/trade/forward-profit-loss' },
        SEP,
        { label: 'Partnership', href: '/admin/trade/partnership' },
        { label: 'Investors', href: '/admin/trade/investors' },
        { label: 'Partners & Investors Report', href: '/admin/trade/partnership?tab=report&show=both' },
        rp('412', 'profit_distribution', 'Profit Distribution (before and after expenses)'),
        SEP,
        { label: 'Online Orders (shop)', href: '/admin/trade/online-orders' },
        { label: 'Booked Orders (bookers)', href: '/admin/trade/bookers' },
        { label: 'Bookers — app logins, routes, map', href: '/admin/trade/bookers?tab=bookers' },
        { label: 'Donation', href: '/admin/trade/donation' },
    ] },
    { title: 'Setup', items: [
        { label: 'New User', href: '/admin/trade/new-user' },
        { label: 'Change Password', href: '/admin/trade/change-password' },
        SEP,
        { label: 'Backup Data Base', href: '/admin/trade/backup' },
        { label: 'Restore Data Base', disabled: true },
        SEP,
        { label: 'Distribution Setting', href: '/admin/trade/distribution-setting' },
        { label: 'User-Role Permissions', href: '/admin/trade/user-permissions' },
        { label: 'Offline Setup (work without internet)', href: '/admin/trade/offline' },
    ] },
    { title: 'Reports', items: [
        { label: 'Data Reports (all)', href: '/admin/trade/reports' },
        SEP,
        rp('414', 'sale_report', 'Sale Report (Company-wise)'),
        rp('414', 'sale_report_products', 'Sale Report (Per Product)'),
        { label: 'Company-wise Sale', sub: true, children: [
            rp('414', 'co_sale_products', 'All Products (Net Sale)'),
            rp('414', 'co_sale_monthly', 'Per Month'),
            rp('414', 'co_sale_yearly', 'Yearly'),
        ] },
        { label: 'Company Profit', sub: true, children: [
            rp('414', 'co_profit_products', 'Company-wise Profit (Per Product)'),
            SEP,
            rp('414', 'profit_daily', 'Total Profit - Daily'),
            rp('414', 'profit_monthly', 'Total Profit - Monthly'),
            rp('414', 'profit_yearly', 'Total Profit - Yearly'),
            SEP,
            rp('414', 'profit_expense_daily', 'Profit Without / With Expense - Daily'),
            rp('414', 'profit_expense_monthly', 'Profit Without / With Expense - Monthly'),
            rp('414', 'profit_expense_yearly', 'Profit Without / With Expense - Yearly'),
        ] },
        SEP,
        { label: 'Inventory', sub: true, children: [
            rp('401', 'stock_taking', 'Stock Taking List'),
            rp('401', 'stock_position', 'Stock Position'),
            rp('411', 'stock_movement', 'Inventory Trans & Stock Summary'),
            rp('411', 'sale_stock', 'Sales & Stock Summary'),
            rp('411', 'company_sale_stock', 'Company-wise Sale & Stock'),
            rp('411', 'company_stock', 'Company-wise Stock Report'),
            rp('401', 'stock_summary', 'Company-wise Stock Summary'),
            rp('401', 'stock_company_all_rate', 'Stock with Pur.Rate (company-wise)'),
            SEP,
            rp('408', 'load_sheet', 'Load Sheet (Saleman Issue)'),
            rp('408', 'return_summary', 'Return Summary'),
            rp('402', 'damage', 'Damage / Un-Damage Stock'),
            { label: 'Low Stock (Stock Minimum List)', href: '/admin/trade/stock-minimum' },
            { label: 'Expiry List', href: '/admin/trade/expiry-list' },
        ] },
        { label: 'Ledgers', sub: true, children: [
            rp('409', 'customer_ledger', 'Customer Ledger'),
            rp('409', 'customer_detail_ledger', 'Customer Detailed Ledger'),
            rp('409', 'supplier_ledger', 'Supplier Ledger'),
            rp('406', 'ledger', 'Bank / Cash / any Account Ledger'),
            rp('409', 'customer_monthly', 'Customer Monthly Summary'),
        ] },
        { label: 'Aging', sub: true, children: [
            rp('409', 'receivable_aging', 'Receivable Aging'),
            rp('409', 'payable_aging', 'Payable Aging'),
            rp('409', 'saleman_aging', 'Saleman Credit & Aging'),
            rp('409', 'over_limit', 'Customers Over Credit Limit'),
            rp('412', 'saleman_credit_limit', 'Salesman Credit Limit Report'),
        ] },
        { label: 'Salesman Reports', sub: true, children: [
            rp('412', 'recovery_summary', 'Recovery Summary'),
            rp('406', 'receipts_saleman', 'Salesman Recoveries'),
            rp('408', 'saleman_day_closing', 'Salesman Day Closing'),
            rp('412', 'dsr', 'DSR (Sale / Return / Recovery)'),
            rp('410', 'saleman_daily', 'Salesman Daily Sale Summary'),
            rp('412', 'saleman_customer_outstanding', 'Salesman-wise Customer Outstanding'),
            rp('412', 'recovery_sheet', 'Recovery Sheet (for the salesman)'),
            rp('412', 'saleman_credit_limit', 'Salesman Credit Limit Report'),
            SEP,
            rp('413', 'target_achievement', 'Target vs Achievement'),
            rp('413', 'salary_sheet', 'Salary & Commission Sheet'),
            SEP,
            rp('413', 'delivery_report', 'Delivery Report (boy, shop, returned, profit, salary)'),
            rp('413', 'attendance', 'Staff Attendance & Salary'),
        ] },
        { label: 'Profit Loss Reports', sub: true, children: [
            rp('412', 'monthly_pl', 'Monthly Profit Loss - Summary'),
            rp('412', 'monthly_pl_detail', 'Monthly Profit Loss - Detail'),
            rp('412', 'supplier_profit', 'Supplier Wise Profit'),
            rp('407', 'company_pl', 'Company Wise Profit'),
            rp('408', 'saleman_profit', 'Salesman Wise Profit'),
            SEP,
            rp('412', 'profit_distribution', 'Profit Distribution (before and after expenses)'),
            rp('407', 'card_wise', 'Credit Card Profit / Loss (Card-wise)'),
            rp('407', 'card_pl', 'Credit Card Profit / Loss (Company-wise)'),
        ] },
        { label: 'Market Outstanding', sub: true, children: [
            rp('412', 'outstanding_simple', 'Market Outstanding Simple'),
            rp('412', 'outstanding_date', 'Market Outstanding Date-wise'),
            rp('409', 'outstanding_invoice', 'Market Outstanding (Invoice-wise)'),
            rp('412', 'saleman_customer_outstanding', 'Salesman Wise Customer Outstanding'),
            rp('406', 'recovery', 'Market Outstanding (Area-wise)'),
            rp('408', 'credit_saleman', 'Market Outstanding (Saleman-wise)'),
            rp('408', 'credit_company', 'Company Credit (Saleman-wise)'),
            rp('409', 'dead_parties', 'Dead Parties Report'),
            SEP,
            rp('409', 'supplier_outstanding', 'Supplier Outstanding Report'),
            rp('409', 'supplier_payments', 'Supplier Payment History'),
        ] },
        { label: 'Sales', sub: true, children: [
            rp('404', 'sale_invoice', 'Sales Invoice-wise'),
            rp('405', 'daily_by_profit', 'Daily Sale Summary'),
            rp('405', 'sale_customer', 'Sales Customer-wise'),
            rp('405', 'product_by_profit', 'Product-wise Sale & Profit'),
            rp('405', 'saleman_area', 'Sale by Saleman'),
            rp('410', 'sale_category', 'Sales Category-wise'),
            rp('405', 'sale_company', 'Sales Company (Brand)-wise'),
            rp('410', 'company_monthly', 'Company-wise Monthly Sale'),
            rp('410', 'area_product', 'Area-wise Product Sale'),
            rp('410', 'product_customer', 'Product & Customer Sale'),
            SEP,
            rp('410', 'saleman_daily', 'Saleman-wise Daily Sale Summary'),
            rp('410', 'sale_return_saleman', 'Sales & Return Summary (Saleman)'),
            rp('410', 'saleman_company_profit', 'Saleman Profit Company-wise'),
            rp('410', 'saleman_invoice_count', 'Saleman Invoices Count Company-wise'),
            rp('408', 'saleman_profit', 'Saleman-wise Sale and Profit'),
            rp('404', 'sale_return', 'Sale Return List'),
            SEP,
            rp('413', 'sale_customer_class', 'Sales Customer Class-wise'),
            rp('413', 'quotation_list', 'Quotation List'),
            rp('413', 'scheme_list', 'Schemes & Discounts List'),
        ] },
        { label: 'Purchase', sub: true, children: [
            rp('403', 'pur_date', 'Purchase Invoice-wise'),
            rp('403', 'pur_product', 'Purchase Product-wise'),
            rp('403', 'pur_supplier', 'Purchase Supplier-wise'),
            rp('407', 'company_purchases', 'Purchase Company (Brand)-wise'),
            rp('403', 'po_date', 'Purchase Order Report'),
            rp('403', 'pret_date', 'Purchase Return Report'),
        ] },
        { label: 'Accounts', sub: true, children: [
            rp('406', 'trial_balance', 'Trial Balance'),
            rp('406', 'profit_loss', 'Income Statement (Profit & Loss)'),
            rp('406', 'balance_sheet', 'Balance Sheet'),
            rp('406', 'journal', 'General Journal'),
            rp('408', 'daily_cash_flow', 'Daily Cash Flow (Cash Closing)'),
            rp('408', 'saleman_day_closing', 'Saleman Day Closing'),
            rp('408', 'business_summary', 'Business Summary'),
            rp('413', 'day_close_summary', 'Day Close Summary (cash count)'),
            rp('413', 'adjustment_list', 'Customer / Supplier Adjustments'),
        ] },
        { label: 'Prints', sub: true, children: [
            rp('411', 'price_list', 'Price List Print'),
            rp('411', 'price_list_cost', 'Price List with Pur.Rate'),
            rp('413', 'price_list_offers', 'Price List with Offers (schemes)'),
            rp('401', 'stock_position', 'Stock Position Print'),
            rp('411', 'order_form', 'Order Form Print'),
            rp('412', 'recovery_sheet', 'Recovery Sheet Print'),
            rp('404', 'recovery_challan', 'Recovery Challan (bill-wise) Print'),
            rp('404', 'customer_list', 'Outlets (Customer) Listing Print'),
            rp('401', 'stock_taking', 'Inventory Audit Print'),
            rp('411', 'last_sale', 'Last Sale Detection Report'),
        ] },
        SEP,
        { label: 'Business Position (summary, balance sheet)', href: '/admin/trade/business' },
        { label: 'Booker Credit in Market', href: '/admin/trade/business?tab=credit' },
        { label: 'Companies — to pay / to take', href: '/admin/trade/business?tab=suppliers' },
        { label: 'Stock company-wise (pur. / sale value)', href: '/admin/trade/business?tab=stock' },
    ] },
    { title: 'About', items: [
        { label: 'About Me', action: 'about' },
    ] },
];

const num0 = (v: any) => { const n = parseFloat(v); return isFinite(n) ? n : 0; };

function MenuBar({ counts }: { counts?: { expiry: number; low: number } }) {
    const [cardDue, setCardDue] = useState<number | null>(null);
    const [shopNew, setShopNew] = useState<number | null>(null);   // shop orders waiting in Online Orders
    const [booked, setBooked] = useState<number | null>(null);     // bookers' orders waiting to be finalized
    const [recov, setRecov] = useState(0);                         // bookers' recoveries waiting to be confirmed
    useEffect(() => {
        const load = () => {
            api.get('v1/sales/trade-booked-orders/').then(({ data }) => { setBooked(num0(data.waiting)); setRecov(num0(data.recoveries)); }).catch(() => setBooked(null));
            api.get('v1/sales/trade-cards/dues/').then(({ data }) => setCardDue(num0(data.alert))).catch(() => setCardDue(null));
            api.get('v1/sales/trade-online-orders/', { params: { show: 'new' } }).then(({ data }) => setShopNew(num0(data.waiting))).catch(() => setShopNew(null));
        };
        load();
        window.addEventListener('focus', load);
        return () => window.removeEventListener('focus', load);
    }, []);
    const [open, setOpen] = useState<string | null>(null);
    const router = useRouter();
    const ref = useRef<HTMLDivElement>(null);
    useEffect(() => {
        const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(null); };
        document.addEventListener('mousedown', h);
        return () => document.removeEventListener('mousedown', h);
    }, []);
    const [about, setAbout] = useState(false);
    const perms = usePerms();
    const off = (it: MenuLink) => !!it.disabled || (!!it.href && !canOpen(perms, it.href));
    const offTitle = (it: MenuLink) => (it.disabled ? 'Not available yet' : off(it) ? 'No permission' : undefined);
    const [flyout, setFlyout] = useState<string | null>(null);   // open sub-menu (Opening entries ›)
    useEffect(() => { setFlyout(null); }, [open]);
    const go = (it: MenuLink) => {
        if (off(it) || it.sep) return;
        if (it.children) { setFlyout((f) => (f === it.label ? null : it.label!)); return; }
        setOpen(null);
        if (it.action === 'about') { setAbout(true); return; }
        if (it.action === 'logon' || it.action === 'logoff') { authService.logout(); router.push('/login'); return; }
        if (it.action === 'exit') {
            authService.logout();
            window.close();                       // closes when the console was opened as its own window
            setTimeout(() => router.push('/login'), 300);
            return;
        }
        if (!it.href) return;
        if (it.inPlace) router.push(it.href);
        else openPopup(it.href);
    };
    return (
        <div ref={ref} className="sticky top-0 z-30 flex flex-wrap items-center gap-1 border-b-[3px] border-[#FFD21F] bg-[#2B2F8F] px-3 py-1.5">
            {MENUS.map((m) => (
                <div key={m.title} className="relative">
                    <button
                        type="button"
                        onClick={() => setOpen(open === m.title ? null : m.title)}
                        className={`flex items-center gap-1.5 rounded-lg px-4 py-2 text-[16px] font-semibold transition-colors ${open === m.title ? 'bg-[#FFD21F] text-[#1F2370]' : 'text-white hover:bg-white/15'}`}
                    >
                        {m.title}
                        <ChevronDown size={15} className={`transition-transform ${open === m.title ? 'rotate-180' : ''}`} />
                    </button>
                    {open === m.title && (
                        <div className="absolute left-0 top-full mt-1 w-[22rem] rounded-xl border border-slate-100 bg-white py-1 shadow-[0_16px_40px_-12px_rgba(0,0,0,0.3)] animate-in fade-in zoom-in-95 duration-150">
                            {m.items.map((it, i) => (it.sep ? (
                                <div key={`sep${i}`} className="mx-3 my-1 border-t border-slate-200" />
                            ) : (
                                <div key={it.label} className="relative" onMouseEnter={() => setFlyout(it.children ? it.label! : null)}>
                                    <button
                                        type="button"
                                        onClick={() => go(it)}
                                        disabled={off(it)}
                                        title={offTitle(it)}
                                        className={`flex w-full items-center px-4 py-2 text-left text-[16px] font-medium hover:bg-[#2B2F8F]/5 hover:text-[#2B2F8F] disabled:cursor-not-allowed disabled:text-slate-300 disabled:hover:bg-transparent disabled:hover:text-slate-300 ${flyout === it.label ? 'bg-[#2B2F8F]/10 text-[#2B2F8F]' : 'text-slate-800'}`}
                                    >
                                        <span className="flex-1 whitespace-pre">{it.label}</span>
                                        {it.sub && <ChevronRight size={16} className="shrink-0" />}
                                    </button>
                                    {it.children && flyout === it.label && (
                                        <div className="absolute left-full top-0 z-40 ml-1 max-h-[80vh] w-[24rem] overflow-y-auto rounded-xl border border-slate-100 bg-white py-1 shadow-[0_16px_40px_-12px_rgba(0,0,0,0.3)]">
                                            {it.children.map((c, k) => (c.sep ? (
                                                <div key={`csep${k}`} className="mx-3 my-1 border-t border-slate-200" />
                                            ) : (
                                                <button key={c.label} type="button" onClick={() => go(c)} disabled={off(c)}
                                                    title={offTitle(c)}
                                                    className="flex w-full items-center px-4 py-2 text-left text-[16px] font-medium text-slate-800 hover:bg-[#2B2F8F]/5 hover:text-[#2B2F8F] disabled:cursor-not-allowed disabled:text-slate-300 disabled:hover:bg-transparent disabled:hover:text-slate-300">
                                                    <span className="flex-1 whitespace-pre">{c.label}</span>
                                                </button>
                                            )))}
                                        </div>
                                    )}
                                </div>
                            )))}
                        </div>
                    )}
                </div>
            ))}
            <div className="ml-auto flex items-center gap-2">
                {/* The shop's new orders, waiting to be confirmed in Online Orders. */}
                {shopNew !== null && (
                    <button type="button" onClick={() => openPopup('/admin/trade/online-orders')} title="Orders from the shop — confirm them into sale invoices"
                        className={`flex items-center gap-2 rounded-lg border px-3 py-1.5 text-[14px] font-semibold text-white ${shopNew ? 'animate-pulse border-emerald-300 bg-emerald-600 hover:bg-emerald-500' : 'border-white/30 bg-white/10 hover:bg-white/20'}`}>
                        <ShoppingBag size={15} /> Online Orders
                        <span className={`min-w-[26px] rounded-full px-1.5 text-center text-[12px] font-bold ${shopNew ? 'bg-white text-emerald-700' : 'bg-white/25'}`}>{shopNew}</span>
                    </button>
                )}
                {/* Orders the bookers booked at the shops, waiting to be finalized into sale invoices. */}
                {booked !== null && (
                    <button type="button" onClick={() => openPopup(!booked && recov ? '/admin/trade/bookers?tab=recoveries' : '/admin/trade/bookers')}
                        title="Orders booked by the order bookers (finalize them into sale invoices) and the money they collected (confirm it into receipt vouchers)"
                        className={`flex items-center gap-2 rounded-lg border px-3 py-1.5 text-[14px] font-semibold text-white ${booked || recov ? 'animate-pulse border-sky-300 bg-sky-600 hover:bg-sky-500' : 'border-white/30 bg-white/10 hover:bg-white/20'}`}>
                        <ClipboardList size={15} /> Booked Orders
                        <span className={`min-w-[26px] rounded-full px-1.5 text-center text-[12px] font-bold ${booked ? 'bg-white text-sky-700' : 'bg-white/25'}`}>{booked}</span>
                        {recov > 0 && <span className="rounded-full bg-violet-200 px-1.5 text-center text-[12px] font-bold text-violet-800" title="Recoveries waiting">Recovery {recov}</span>}
                    </button>
                )}
                {/* Credit card due dates: red from 4 days before (as the Expiry List). */}
                {cardDue !== null && (
                    <button type="button" onClick={() => openPopup('/admin/trade/card-due')} title="Credit card due dates — due within 4 days or late"
                        className={`flex items-center gap-2 rounded-lg border px-3 py-1.5 text-[14px] font-semibold text-white ${cardDue ? 'animate-pulse border-red-300 bg-red-600 hover:bg-red-500' : 'border-white/30 bg-white/10 hover:bg-white/20'}`}>
                        <CreditCard size={15} /> Card Due
                        <span className={`min-w-[26px] rounded-full px-1.5 text-center text-[12px] font-bold ${cardDue ? 'bg-white text-red-700' : 'bg-white/25'}`}>{cardDue}</span>
                    </button>
                )}
                {[
                    { label: 'Expiry List', href: '/admin/trade/expiry-list', n: counts?.expiry, Icon: CalendarClock },
                    { label: 'Stock Minimum List', href: '/admin/trade/stock-minimum', n: counts?.low, Icon: Boxes },
                ].map(({ label, href, n, Icon }) => (
                    <button key={href} type="button" onClick={() => openPopup(href)}
                        className="flex items-center gap-2 rounded-lg border border-white/30 bg-white/10 px-3 py-1.5 text-[14px] font-semibold text-white hover:bg-white/20">
                        <Icon size={15} /> {label}
                        {n !== undefined && <span className={`min-w-[26px] rounded-full px-1.5 text-center text-[12px] font-bold ${n ? 'bg-[#FFD21F] text-[#1F2370]' : 'bg-white/25'}`}>{n}</span>}
                    </button>
                ))}
            </div>
            {about && <AboutBox onClose={() => setAbout(false)} />}
        </div>
    );
}

/* About Me — who the program is for and who to call. */
function AboutBox({ onClose }: { onClose: () => void }) {
    useEffect(() => {
        const h = (e: KeyboardEvent) => { if (e.key === 'Escape' || e.key === 'Enter') onClose(); };
        window.addEventListener('keydown', h);
        return () => window.removeEventListener('keydown', h);
    }, [onClose]);
    return (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-900/40 p-6" onMouseDown={onClose}>
            <div className="w-full max-w-sm overflow-hidden rounded-xl border border-slate-300 bg-white shadow-2xl" onMouseDown={(e) => e.stopPropagation()}>
                <div className="flex items-center gap-2 bg-[#2B2F8F] px-4 py-2 text-[13px] font-semibold text-white">
                    <span className="flex-1">About AL-QAVI TRADERS</span>
                    <button type="button" onClick={onClose} aria-label="Close" className="rounded p-0.5 hover:bg-white/15"><X size={15} /></button>
                </div>
                <div className="flex flex-col items-center gap-2 px-6 py-5 text-center">
                    <img src="/brand/aqt-monogram-card.png" alt="Al-Qavi Traders" className="h-16 w-auto" />
                    <div className="text-[18px] font-bold text-[#1F2370]">AL-QAVI TRADERS</div>
                    <div className="text-[13px] text-slate-600">Trade 1.0 — Distribution Management</div>
                    <div className="text-[13px] text-slate-600">Gilgit-Baltistan · Contact 03138692190</div>
                    <div className="text-[12px] text-slate-400">alqavitraders.com</div>
                </div>
                <div className="flex justify-end border-t border-slate-200 bg-slate-50 px-4 py-2.5">
                    <button type="button" autoFocus onClick={onClose} className="h-8 min-w-[88px] rounded-md border border-[#2B2F8F] bg-[#2B2F8F] px-4 text-[13px] font-semibold text-white hover:bg-[#1F2370]">OK</button>
                </div>
            </div>
        </div>
    );
}

/* ───────────────────────── Expiry count helper ───────────────────────── */
function parseExpiry(v: any): Date | null {
    if (!v) return null;
    const s = String(v).trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(s)) { const d = new Date(s); return isNaN(d.getTime()) ? null : d; }
    const m = s.match(/^(\d{4})(\d{2})(\d{2})$/);
    if (m) { const d = new Date(+m[1], +m[2] - 1, +m[3]); return isNaN(d.getTime()) ? null : d; }
    const d = new Date(s);
    return isNaN(d.getTime()) ? null : d;
}

/* Dashboard motion: hero entrance, a slow sheen, drifting blobs, staggered tiles. */
const DASH_CSS = `
@import url('https://fonts.googleapis.com/css2?family=Noto+Naskh+Arabic:wght@700&display=swap');
@keyframes aq-pop { 0% { opacity: 0; transform: scale(.6) rotate(-8deg); } 70% { transform: scale(1.06) rotate(1deg); } 100% { opacity: 1; transform: none; } }
@keyframes aq-float { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-4px); } }
@keyframes aq-in-l { from { opacity: 0; transform: translateX(-24px); } to { opacity: 1; transform: none; } }
@keyframes aq-in-r { from { opacity: 0; transform: translateX(24px); } to { opacity: 1; transform: none; } }
@keyframes aq-line { from { width: 0; } to { width: 100%; } }
@keyframes aq-sheen { 0%, 70% { transform: translateX(0); } 100% { transform: translateX(450%); } }
@keyframes aq-drift { 0%, 100% { transform: translate(0, 0); } 50% { transform: translate(-30px, 18px); } }
@keyframes aq-rise { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: none; } }
.aq-mono { animation: aq-pop .8s cubic-bezier(.2,.9,.3,1.2) both, aq-float 5s ease-in-out 1s infinite; }
.aq-rise-l { animation: aq-in-l .7s .15s ease-out both; }
.aq-rise-r { animation: aq-in-r .7s .25s ease-out both; }
.aq-line { animation: aq-line 1s .6s ease-out both; }
.aq-sheen { animation: aq-sheen 7s 1.2s ease-in-out infinite; }
.aq-blob { animation: aq-drift 14s ease-in-out infinite; }
.aq-blob-2 { animation-duration: 18s; animation-direction: reverse; }
.aq-tile { animation: aq-rise .45s ease-out both; }
.aq-hero:hover .aq-mono { animation-play-state: paused; }
@media (prefers-reduced-motion: reduce) {
  .aq-mono, .aq-rise-l, .aq-rise-r, .aq-line, .aq-sheen, .aq-blob, .aq-tile { animation: none !important; }
  .aq-line { width: 100%; }
}
`;

/* ───────────────────────── Page ───────────────────────── */
export default function AdminDashboard() {
    // Cheques received and due to be cashed (cash date reached): a red alert.
    const [chq, setChq] = useState<{ due: number; amount: number; names: string[] }>({ due: 0, amount: 0, names: [] });
    useEffect(() => {
        const load = () => api.get('v1/sales/vouchers/pending_cheques/').then(({ data }) => {
            const due = (data.rows || []).filter((r: any) => r.due);
            setChq({ due: due.length, amount: due.reduce((s: number, r: any) => s + (parseFloat(r.amount) || 0), 0), names: due.slice(0, 3).map((r: any) => r.account) });
        }).catch(() => { /* no alert */ });
        load();
        window.addEventListener('focus', load);
        return () => window.removeEventListener('focus', load);
    }, []);

    const [counts, setCounts] = useState<{ expiry: number; low: number } | undefined>(undefined);
    useEffect(() => {
        let cancelled = false;
        // Expiry count: batches expiring within 6 months (the list window's default date).
        const until = new Date(); until.setMonth(until.getMonth() + 6); until.setHours(23, 59, 59, 999);
        productService.getDashboardLists().then((d) => {
            if (cancelled) return;
            const exp = (d.expiry || []).filter((it: any) => { const e = parseExpiry(it.exp); return e && e.getTime() <= until.getTime(); }).length;
            setCounts({ expiry: exp, low: (d.low_stock || []).length });
        }).catch(() => { /* no counts */ });
        return () => { cancelled = true; };
    }, []);

    const [overLimit, setOverLimit] = useState<number | undefined>(undefined);
    const alerts = [
        { label: 'Cheques due for cashing', n: chq.due, href: '/admin/trade/receipt-voucher?cheques=1' },
        { label: 'Customers over credit limit', n: overLimit, href: '/admin/trade/reports?cat=409&report=over_limit' },
        { label: 'Low stock items (below minimum)', n: counts?.low, href: '/admin/trade/stock-minimum', tone: 'bg-amber-400 text-amber-950' },
        { label: 'Expiring within 6 months', n: counts?.expiry, href: '/admin/trade/expiry-list', tone: 'bg-amber-400 text-amber-950' },
    ];
    const status = [
        { label: 'Over Limit Customers', n: overLimit, href: '/admin/trade/reports?cat=409&report=over_limit', warn: true },
        { label: 'Low Stock', n: counts?.low, href: '/admin/trade/stock-minimum' },
        { label: 'Expiring (6 months)', n: counts?.expiry, href: '/admin/trade/expiry-list' },
        { label: 'Cheques Due', n: chq.due, href: '/admin/trade/receipt-voucher?cheques=1', warn: true },
    ];

    return (
        // Desktop: scale the whole dashboard to the window in proportion to the
        // screen (same look on a laptop and a big monitor). Phones keep the
        // normal responsive layout.
        <FitStage width={1440} height={810} minViewport={1024}>
        <div className="flex min-h-full flex-col bg-white font-sans text-slate-800 lg:h-full lg:min-h-0 lg:overflow-hidden">
            <style>{DASH_CSS}</style>
            <MenuBar counts={counts} />
            {chq.due > 0 && (
                <button type="button" onClick={() => openPopup('/admin/trade/receipt-voucher?cheques=1')}
                    className="flex shrink-0 items-center justify-center gap-3 border-y border-red-700 bg-red-600 px-4 py-1.5 text-[14px] font-bold text-white hover:bg-red-700">
                    <span className="animate-pulse">⚠</span>
                    {chq.due} cheque{chq.due > 1 ? 's' : ''} due for cashing — {chq.amount.toLocaleString('en-US', { maximumFractionDigits: 2 })}
                    {chq.names.length > 0 && <span className="font-semibold text-red-100">({chq.names.join(', ')}{chq.due > chq.names.length ? ' …' : ''})</span>}
                    <span className="underline">Show</span>
                </button>
            )}

            {/* Brand strip + quick buttons */}
            <div className="flex shrink-0 items-stretch border-b border-[#c9cdf0]">
                <div className="aq-hero relative flex w-[250px] shrink-0 items-center gap-2 overflow-hidden bg-gradient-to-br from-[#2B2F8F] to-[#1A1D63] px-3">
                    <span aria-hidden className="aq-sheen pointer-events-none absolute inset-y-0 -left-1/3 w-1/3 bg-gradient-to-r from-transparent via-white/15 to-transparent" />
                    <span className="flex h-[52px] w-[52px] shrink-0 items-center justify-center rounded-full bg-white shadow-[3px_0_0_0_#FFD21F]">
                        <img src="/brand/aqt-monogram-card.png" alt="Al-Qavi Traders" className="aq-mono h-[40px] w-auto" />
                    </span>
                    <div className="min-w-0">
                        <div className="whitespace-nowrap text-[19px] font-black leading-none tracking-tight text-white">AL-QAVI <span className="text-[#FFD21F]">TRADER&apos;S</span></div>
                        <div dir="rtl" className="mt-1 text-right text-[15px] font-bold leading-none text-white/90" style={{ fontFamily: "'Noto Naskh Arabic', serif" }}>القوی ٹریڈرز</div>
                        <div className="mt-1 text-[9.5px] font-semibold uppercase tracking-[0.2em] text-[#c9cdf0]">Management Console</div>
                    </div>
                    <span aria-hidden className="absolute inset-x-0 bottom-0 h-[4px] bg-gradient-to-r from-[#14935C] via-[#1fb070] to-[#14935C]" />
                </div>
                <div className="min-w-0 flex-1"><Ribbon /></div>
            </div>

            <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 p-3 lg:grid-cols-[minmax(0,1fr)_330px] lg:overflow-hidden">
                <PeriodBoard onData={(d) => setOverLimit(d.over_limit)} />
                <SidePanel alerts={alerts} />
            </div>
            <StatusBar items={status} />
        </div>
        </FitStage>
    );
}
