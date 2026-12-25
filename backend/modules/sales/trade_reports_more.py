"""More Data Reports: ledgers by party, aging and market outstanding, sales
analysis, stock movement, price list / order form.

Each r_<key>(ctx) returns the same shape as trade_reports: {title, subtitle,
columns, rows, total}. They are listed in trade_reports.CATEGORIES (409-411)."""
import datetime
from collections import defaultdict
from decimal import Decimal

from django.db.models import Q

from .trade_reports import (R, Z, _company, _cust_accounts, _d, _dmy, _f, _items, _ledger, _odate, _of_company, _orders, _out, _products,
                            _order_lines, _returns, _sup, _vline_date, r_ledger)

BUCKETS = [(30, '0-30'), (60, '31-60'), (90, '61-90'), (180, '91-180'), (None, 'Over 180')]


def _bucket(days):
    for i, (upto, _) in enumerate(BUCKETS):
        if upto is None or days <= upto:
            return i
    return len(BUCKETS) - 1


def _sum_cols(rows, idx):
    return [_f(sum(_d(r['c'][i]) for r in rows if r['t'] is None)) for i in idx]


def _upto(ctx):
    return ctx.dto or datetime.date.today()


def _staff_names(ctx):
    from .models import SalesStaff
    return {s.id: s.name for s in ctx.scope(SalesStaff.objects.all())}


def _dues(ctx):
    """customer_dues for the chosen areas / saleman, up to the To date."""
    from .trade_dues import customer_dues
    ids = None
    if ctx.areas:
        ids = [cid for cid, a in _cust_accounts(ctx).items() if a.area_id in ctx.areas]
    return customer_dues(ctx.user, customer_ids=ids, upto=_upto(ctx), staff=ctx.staff)


def _owed_parts(d, with_opening):
    """[(age days, amount, bill no, bill date, staff id)] of what a customer owes; the
    balance from before any bill (opening / old history) counts as the oldest."""
    upto = d['_upto']
    parts = [((upto - b['date']).days, b['owed'], b['no'], b['date'], b['staff']) for b in d['bills']]
    if with_opening and d['opening'] > 0:
        parts.insert(0, (10 ** 4, d['opening'], 'Old balance', None, None))
    return parts


def _dues_list(ctx):
    upto = _upto(ctx)
    out = _dues(ctx)
    for d in out.values():
        d['_upto'] = upto
    return out


# ───────────────────────── ledgers ─────────────────────────

def _party_ledger(ctx, acc, what):
    if not acc:
        return _out(f'{what} Ledger', ctx, [('', 'l')], [R(f'Find the {what.lower()} first.')], subtitle='')
    ctx.account = acc.acc_id
    out = r_ledger(ctx)
    out['title'] = f'{what} Ledger — {acc.acc_id} {acc.name}'
    return out


def r_customer_ledger(ctx):
    return _party_ledger(ctx, ctx.customer_acc, 'Customer')


def r_supplier_ledger(ctx):
    return _party_ledger(ctx, ctx.supplier_acc, 'Supplier')


def r_customer_detail_ledger(ctx):
    """Customer ledger with the products of every sale invoice under it."""
    out = r_customer_ledger(ctx)
    if not ctx.customer_acc:
        return out
    from .models import Order, OrderItem
    nos = [r['c'][1] for r in out['rows'] if r['t'] is None and str(r['c'][1] or '').startswith('S')]
    items = defaultdict(list)
    orders = {o.tracking_id: o.id for o in ctx.scope(Order.objects.filter(tracking_id__in=nos)).only('id', 'tracking_id')}
    for it in OrderItem.objects.filter(order_id__in=list(orders.values())).select_related('product').order_by('id'):
        items[it.order_id].append(it)
    rows = []
    for r in out['rows']:
        rows.append(r)
        oid = orders.get(r['c'][1]) if r['t'] is None else None
        for it in items.get(oid, []):
            p = it.product
            qty = f"{it.quantity}{f' + {it.bonus_quantity}' if it.bonus_quantity else ''}"
            net = _d(it.price) * (it.quantity or 0) - _d(it.discount)
            rows.append(R('', '', f"      {p.sku if p else ''} {p.product_name if p else '(deleted)'}  ·  {qty} × {_f(it.price)} = {_f(net)}", '', '', '', ''))
    out['rows'] = rows
    out['title'] = out['title'].replace('Customer Ledger', 'Customer Detailed Ledger')
    return out


# ───────────────────────── aging / outstanding ─────────────────────────

def r_receivable_aging(ctx):
    dues = _dues_list(ctx)
    rows, cur = [], None
    for cid, d in sorted(dues.items(), key=lambda x: ((x[1]['acc'].area.name if x[1]['acc'].area_id else '~').lower(), x[1]['acc'].name.lower())):
        a = d['acc']
        b = [Z] * len(BUCKETS)
        for days, amt, *_ in _owed_parts(d, not ctx.staff):
            b[_bucket(days)] += amt
        total = sum(b, Z)
        if total <= 0:
            continue
        area = a.area.name if a.area_id else '(no area)'
        if area != cur:
            rows.append(R(area, t='g')); cur = area
        rows.append(R(a.acc_id, a.name, _f(total), *[_f(x) if x else '' for x in b]))
    tot = ['Total', f"{sum(1 for r in rows if r['t'] is None)} customers"] + _sum_cols(rows, range(2, 3 + len(BUCKETS)))
    return _out('Receivable Aging Report', ctx, [('Acc ID', 'l'), ('Customer', 'l'), ('Balance', 'r')] + [(f'{h} days' if h[0].isdigit() else h, 'r') for _, h in BUCKETS],
                rows, tot, subtitle=f'Owed on {_dmy(_upto(ctx))}, by age of the bill (days since the sale)')


def r_payable_aging(ctx):
    """What we owe each supplier, by age of the unpaid purchase."""
    from .models import PurchaseOrder
    from .vouchers import account_balance
    from modules.company.models import LedgerAccount
    upto = _upto(ctx)
    by_sup = defaultdict(lambda: [Z] * len(BUCKETS))
    for po in ctx.scope(PurchaseOrder.objects.filter(status='RECEIVED', order_date__date__lte=upto)).only('supplier_id', 'order_date', 'total_amount', 'paid_amount'):
        rem = _d(po.total_amount) - _d(po.paid_amount)
        if rem > 0 and po.supplier_id:
            by_sup[po.supplier_id][_bucket((upto - po.order_date.date()).days)] += rem
    rows = []
    for a in sorted(ctx.scope(LedgerAccount.objects.filter(supplier__isnull=False)), key=lambda a: a.name.lower()):
        bal = account_balance(a, ctx.user)
        b = by_sup.get(a.supplier_id)
        if not b and bal == 0:
            continue
        b = b or [Z] * len(BUCKETS)
        owed = sum(b, Z)
        rows.append(R(a.acc_id, a.name, _f(bal), _f(owed - bal) if owed - bal else '', *[_f(x) if x else '' for x in b]))
    tot = ['Total', f'{len(rows)} suppliers'] + _sum_cols(rows, range(2, 4 + len(BUCKETS)))
    return _out('Payable Aging Report', ctx, [('Acc ID', 'l'), ('Supplier', 'l'), ('Balance (to pay)', 'r'), ('Advance paid', 'r')]
                + [(f'{h} days' if h[0].isdigit() else h, 'r') for _, h in BUCKETS], rows, tot,
                subtitle=f'Unpaid purchases on {_dmy(upto)}, by age of the purchase')


def r_saleman_aging(ctx):
    """Market credit per saleman (from his bills), by age, with customers over their limit."""
    dues = _dues_list(ctx)
    names = _staff_names(ctx)
    agg = defaultdict(lambda: [set(), set(), [Z] * len(BUCKETS)])
    for cid, d in dues.items():
        a = d['acc']
        lim = _d(a.credit_limit)
        for days, amt, no, day, sid in _owed_parts(d, not ctx.staff):
            g = agg[names.get(sid, '(old balance / no saleman)') if sid else '(old balance / no saleman)']
            g[0].add(cid)
            if lim > 0 and d['balance'] > lim:
                g[1].add(cid)
            g[2][_bucket(days)] += amt
    rows = []
    for k, (cs, over, b) in sorted(agg.items(), key=lambda x: x[0].lower()):
        rows.append(R(k, len(cs), len(over), _f(sum(b, Z)), *[_f(x) if x else '' for x in b]))
    tot = ['Total', sum(r['c'][1] for r in rows), sum(r['c'][2] for r in rows)] + _sum_cols(rows, range(3, 4 + len(BUCKETS)))
    return _out('Saleman Credit & Aging', ctx, [('Saleman', 'l'), ('Customers', 'r'), ('Over Limit', 'r'), ('Credit', 'r')]
                + [(f'{h} days' if h[0].isdigit() else h, 'r') for _, h in BUCKETS], rows, tot,
                subtitle=f'Market credit on {_dmy(_upto(ctx))}, by the saleman of each bill')


def r_over_limit(ctx):
    dues = _dues_list(ctx)
    names = _staff_names(ctx)
    rows = []
    for cid, d in dues.items():
        a = d['acc']
        lim = _d(a.credit_limit)
        if lim <= 0 or d['balance'] <= lim:
            continue
        last = d['bills'][-1] if d['bills'] else None
        oldest = d['bills'][0] if d['bills'] else None
        rows.append(R(a.acc_id, a.name, a.area.name if a.area_id else '', names.get(last['staff'], '') if last else '',
                      _f(lim), _f(d['balance']), _f(d['balance'] - lim), (d['_upto'] - oldest['date']).days if oldest else ''))
    rows.sort(key=lambda r: -_d(r['c'][6]))
    tot = ['Total', f'{len(rows)} customers', '', '', *_sum_cols(rows, range(4, 7)), '']
    return _out('Customers Over Credit Limit', ctx, [('Acc ID', 'l'), ('Customer', 'l'), ('Area', 'l'), ('Saleman', 'l'), ('Credit Limit', 'r'),
                                                     ('Balance', 'r'), ('Over by', 'r'), ('Oldest bill (days)', 'r')], rows, tot,
                subtitle=f'On {_dmy(_upto(ctx))} — only customers with a credit limit set')


def r_outstanding_invoice(ctx):
    """Every unpaid bill in the market, area > customer > bills."""
    dues = _dues_list(ctx)
    names = _staff_names(ctx)
    rows, cur = [], None
    n = 0
    for cid, d in sorted(dues.items(), key=lambda x: ((x[1]['acc'].area.name if x[1]['acc'].area_id else '~').lower(), x[1]['acc'].name.lower())):
        a = d['acc']
        parts = _owed_parts(d, not ctx.staff)
        if not parts:
            continue
        area = a.area.name if a.area_id else '(no area)'
        if area != cur:
            rows.append(R(area, t='g')); cur = area
        owed = sum((p[1] for p in parts), Z)
        rows.append(R(a.acc_id, a.name, '', '', '', '', _f(owed), t='s'))
        for days, amt, no, day, sid in parts:
            n += 1
            rows.append(R('', no, _dmy(day), days if day else '', names.get(sid, '') if sid else '', '', _f(amt)))
    tot = ['Total', f'{n} bills', '', '', '', '', _f(sum(_d(r['c'][6]) for r in rows if r['t'] is None))]
    return _out('Market Outstanding (Invoice-wise)', ctx, [('Acc ID', 'l'), ('Invoice', 'l'), ('Date', 'l'), ('Days', 'r'), ('Saleman', 'l'),
                                                           ('', 'l'), ('Owed', 'r')], rows, tot, subtitle=f'Unpaid bills on {_dmy(_upto(ctx))}')


def r_dead_parties(ctx):
    """Customers who bought before the From date but nothing in the period."""
    from .models import Order
    accs = _cust_accounts(ctx)
    if ctx.areas:
        accs = {k: v for k, v in accs.items() if v.area_id in ctx.areas}
    in_period = set(_orders(ctx).values_list('customer_id', flat=True))
    last = {}
    qs = ctx.scope(Order.objects.exclude(status__in=['CANCELLED', 'REJECTED']).filter(tracking_id__startswith='S', customer_id__in=list(accs)))
    if ctx.staff:
        qs = qs.filter(staff_id=ctx.staff)
    for cid, sd, ca in qs.values_list('customer_id', 'sale_date', 'created_at'):
        d = sd or ca.date()
        if cid not in last or d > last[cid]:
            last[cid] = d
    from .trade_dues import customer_dues
    bal = {cid: d['balance'] for cid, d in customer_dues(ctx.user, customer_ids=list(accs)).items()}
    today = _upto(ctx)
    rows, cur = [], None
    for cid, a in sorted(accs.items(), key=lambda x: ((x[1].area.name if x[1].area_id else '~').lower(), x[1].name.lower())):
        if cid in in_period or cid not in last:
            continue
        area = a.area.name if a.area_id else '(no area)'
        if area != cur:
            rows.append(R(area, t='g')); cur = area
        rows.append(R(a.acc_id, a.name, a.cell_no or '', _dmy(last[cid]), (today - last[cid]).days, _f(bal.get(cid, Z))))
    tot = ['Total', f"{sum(1 for r in rows if r['t'] is None)} customers", '', '', '', _f(sum(_d(r['c'][5]) for r in rows if r['t'] is None))]
    return _out('Dead Parties (no sale in the period)', ctx, [('Acc ID', 'l'), ('Customer', 'l'), ('Cell', 'l'), ('Last Sale', 'l'),
                                                             ('Days since', 'r'), ('Balance', 'r')], rows, tot,
                subtitle=f'{ctx.period()} — customers with earlier sales but none in these dates')


def r_customer_monthly(ctx):
    """Month by month: what each customer was billed (Dr) and paid / returned (Cr)."""
    accs = _cust_accounts(ctx)
    if ctx.customer_acc:
        accs = {ctx.customer_acc.customer_id: ctx.customer_acc}
    elif ctx.areas:
        accs = {k: v for k, v in accs.items() if v.area_id in ctx.areas}
    pks = {a.pk: a for a in accs.values()}
    opening = defaultdict(lambda: Z)
    months = defaultdict(lambda: [Z, Z])
    for d, no, acc, det, dr, cr, st in _ledger(ctx, upto=ctx.dto):
        if acc.pk not in pks:
            continue
        if ctx.dfrom and d < ctx.dfrom:
            opening[acc.pk] += dr - cr
            continue
        m = months[(acc.pk, d.year, d.month)]
        m[0] += dr; m[1] += cr
    rows = []
    for pk, a in sorted(pks.items(), key=lambda x: x[1].name.lower()):
        keys = sorted(k for k in months if k[0] == pk)
        if not keys and not opening[pk]:
            continue
        rows.append(R(f'{a.acc_id}  {a.name}', t='g'))
        bal = opening[pk]
        rows.append(R('Opening', '', '', _f(bal), t='s'))
        for k in keys:
            dr, cr = months[k]
            bal += dr - cr
            rows.append(R(datetime.date(k[1], k[2], 1).strftime('%b %Y'), _f(dr), _f(cr), _f(bal)))
    tot = ['Total', *_sum_cols(rows, (1, 2)), '']
    return _out('Customer Monthly Summary', ctx, [('Month', 'l'), ('Billed (Dr)', 'r'), ('Paid / Returned (Cr)', 'r'), ('Balance', 'r')], rows, tot)


def r_supplier_outstanding(ctx):
    from .models import PurchaseOrder
    from .vouchers import account_balance
    from modules.company.models import LedgerAccount
    pur, ret, paid = defaultdict(lambda: Z), defaultdict(lambda: Z), defaultdict(lambda: Z)
    pos = ctx.scope(PurchaseOrder.objects.filter(status__in=['RECEIVED', 'RETURNED']))
    if ctx.dfrom:
        pos = pos.filter(order_date__date__gte=ctx.dfrom)
    if ctx.dto:
        pos = pos.filter(order_date__date__lte=ctx.dto)
    for po in pos.only('supplier_id', 'status', 'total_amount', 'paid_amount'):
        (pur if po.status == 'RECEIVED' else ret)[po.supplier_id] += _d(po.total_amount)
        if po.status == 'RECEIVED':
            paid[po.supplier_id] += _d(po.paid_amount)
    rows = []
    for a in sorted(ctx.scope(LedgerAccount.objects.filter(supplier__isnull=False)), key=lambda a: a.name.lower()):
        bal = account_balance(a, ctx.user)
        s = a.supplier_id
        if not (pur[s] or ret[s] or bal):
            continue
        rows.append(R(a.acc_id, a.name, a.cell_no or '', _f(pur[s]), _f(ret[s]), _f(paid[s]), _f(bal)))
    tot = ['Total', f'{len(rows)} suppliers', '', *_sum_cols(rows, range(3, 7))]
    return _out('Supplier Outstanding Report', ctx, [('Acc ID', 'l'), ('Supplier', 'l'), ('Cell', 'l'), ('Purchases', 'r'), ('Returns', 'r'),
                                                     ('Paid on bills', 'r'), ('Balance (to pay)', 'r')], rows, tot, subtitle=f'Purchases, returns and paid: {ctx.period()} · balance as on today')


def r_supplier_payments(ctx):
    from .models import VoucherLine
    from modules.company.models import LedgerAccount
    sup = ctx.scope(LedgerAccount.objects.filter(supplier__isnull=False))
    if ctx.supplier_acc:
        sup = sup.filter(pk=ctx.supplier_acc.pk)
    sup = {a.pk: a for a in sup}
    qs = (ctx.scope(VoucherLine.objects.filter(account_id__in=list(sup), debit__gt=0, voucher__vtype='payment'), 'voucher__tenant')
          .exclude(voucher__chq_status='pending').annotate(on=_vline_date()).select_related('voucher'))
    if ctx.dfrom:
        qs = qs.filter(on__gte=ctx.dfrom)
    if ctx.dto:
        qs = qs.filter(on__lte=ctx.dto)
    lines = list(qs.order_by('on', 'voucher__voucher_no'))
    paid_from = defaultdict(list)
    for v_id, name in VoucherLine.objects.filter(voucher_id__in={l.voucher_id for l in lines}, credit__gt=0).values_list('voucher_id', 'account__name'):
        paid_from[v_id].append(name)
    rows = [R(_dmy(l.on), l.voucher.voucher_no, sup[l.account_id].acc_id, sup[l.account_id].name, ', '.join(paid_from[l.voucher_id]),
              l.detail or l.voucher.detail or '', _f(l.debit)) for l in lines]
    tot = ['Total', f'{len(rows)} payments', '', '', '', '', _f(sum(_d(r['c'][6]) for r in rows))]
    return _out('Supplier Payment History', ctx, [('Date', 'l'), ('Voucher', 'l'), ('Acc ID', 'l'), ('Supplier', 'l'), ('Paid from', 'l'),
                                                  ('Detail', 'l'), ('Amount', 'r')], rows, tot)


# ───────────────────────── sales analysis ─────────────────────────

def _line(it):
    q, b = it.quantity or 0, it.bonus_quantity or 0
    net = _d(it.price) * q - _d(it.discount)
    return q, b, net, _d(it.cost_price) * (q + b)


def _ptxt(v):
    """2.00 → '2', 2.50 → '2.5' (a Decimal read back from the database keeps its zeros)."""
    s = f'{Decimal(str(v or 0)):f}'
    return s.rstrip('0').rstrip('.') if '.' in s else s


def _pct(pr, net):
    return round(float(pr / net * 100), 1) if net else 0


def _items_for(ctx):
    items = _items(ctx)
    if ctx.company:
        items = [it for it in items if _of_company(it.product, ctx.company) or str(it.order.company_id) == str(ctx.company)]
    if ctx.product:
        items = [it for it in items if it.product_id == ctx.product.pk]
    return items


def r_sale_category(ctx):
    agg = defaultdict(lambda: [0, 0, Z, Z])
    for it in _items_for(ctx):
        p = it.product
        a = agg[(p.category.name if p and p.category_id else '(no category)')]
        q, b, net, cost = _line(it)
        a[0] += q; a[1] += b; a[2] += net; a[3] += cost
    rows = [R(k, v[0], v[1], _f(v[2]), _f(v[3]), _f(v[2] - v[3]), _pct(v[2] - v[3], v[2])) for k, v in sorted(agg.items(), key=lambda x: -x[1][2])]
    net, pr = sum((v[2] for v in agg.values()), Z), sum((v[2] - v[3] for v in agg.values()), Z)
    tot = ['Total', sum(r['c'][1] for r in rows), sum(r['c'][2] for r in rows), *_sum_cols(rows, (3, 4, 5)), _pct(pr, net)]
    return _out('Category-wise Sale', ctx, [('Category', 'l'), ('Qty', 'r'), ('Bonus', 'r'), ('Net Sale', 'r'), ('Cost', 'r'), ('Profit', 'r'), ('Profit %', 'r')], rows, tot)


def r_area_product(ctx):
    accs = _cust_accounts(ctx)
    agg = defaultdict(lambda: [0, 0, Z])
    for it in _items_for(ctx):
        a = accs.get(it.order.customer_id)
        area = a.area.name if a and a.area_id else '(no area)'
        p = it.product
        q, b, net, _ = _line(it)
        x = agg[(area, p.sku if p else '', p.product_name if p else '(deleted)')]
        x[0] += q; x[1] += b; x[2] += net
    rows, cur, sub = [], None, None

    def close():
        if cur is not None:
            rows.append(R(f'{cur} total', '', sub[0], sub[1], _f(sub[2]), t='s'))
    for (area, sku, name), v in sorted(agg.items(), key=lambda x: (x[0][0].lower(), x[0][2].lower())):
        if area != cur:
            close()
            rows.append(R(area, t='g')); cur, sub = area, [0, 0, Z]
        rows.append(R(sku, name, v[0], v[1], _f(v[2])))
        sub[0] += v[0]; sub[1] += v[1]; sub[2] += v[2]
    close()
    tot = ['Total', '', sum(r['c'][2] for r in rows if r['t'] is None), sum(r['c'][3] for r in rows if r['t'] is None),
           _f(sum(_d(r['c'][4]) for r in rows if r['t'] is None))]
    return _out('Area-wise Product Sale', ctx, [('PID', 'l'), ('Product', 'l'), ('Qty', 'r'), ('Bonus', 'r'), ('Net Sale', 'r')], rows, tot,
                subtitle=ctx.period() + (f' · {ctx.company_name}' if ctx.company_name else ''))


def r_company_monthly(ctx):
    agg = defaultdict(lambda: defaultdict(lambda: Z))
    months = set()
    for it in _items_for(ctx):
        d = _odate(it.order)
        m = (d.year, d.month)
        months.add(m)
        agg[(_company(it.product) if it.product else '') or '(No company)'][m] += _line(it)[2]
    months = sorted(months)[-12:]
    rows = []
    for k in sorted(agg, key=str.lower):
        vals = [agg[k].get(m, Z) for m in months]
        rows.append(R(k, *[_f(v) if v else '' for v in vals], _f(sum(vals, Z))))
    tot = ['Total', *_sum_cols(rows, range(1, len(months) + 2))]
    return _out('Company-wise Monthly Sale', ctx, [('Company', 'l')] + [(datetime.date(y, m, 1).strftime('%b %y'), 'r') for y, m in months] + [('Total', 'r')],
                rows, tot, subtitle=ctx.period() + (' (last 12 months shown)' if len(agg) and len(months) == 12 else ''))


def r_product_customer(ctx):
    accs = _cust_accounts(ctx)
    agg = defaultdict(lambda: [0, 0, Z])
    for it in _items_for(ctx):
        p = it.product
        a = accs.get(it.order.customer_id)
        k = (f"{p.sku if p else ''} {p.product_name if p else '(deleted)'}", a.acc_id if a else '', a.name if a else (it.order.customer_name or 'Cash Customer'),
             a.area.name if a and a.area_id else '')
        q, b, net, _ = _line(it)
        x = agg[k]; x[0] += q; x[1] += b; x[2] += net
    rows, cur = [], None
    for k, v in sorted(agg.items(), key=lambda x: (x[0][0].lower(), -x[1][0])):
        if k[0] != cur:
            rows.append(R(k[0], t='g')); cur = k[0]
        rows.append(R(k[1], k[2], k[3], v[0], v[1], _f(v[2])))
    tot = ['Total', '', '', sum(r['c'][3] for r in rows if r['t'] is None), sum(r['c'][4] for r in rows if r['t'] is None),
           _f(sum(_d(r['c'][5]) for r in rows if r['t'] is None))]
    return _out('Product & Customer Sale', ctx, [('Acc ID', 'l'), ('Customer', 'l'), ('Area', 'l'), ('Qty', 'r'), ('Bonus', 'r'), ('Net Sale', 'r')], rows, tot,
                subtitle=ctx.period() + (f' · {ctx.product.product_name}' if ctx.product else ''))


def r_saleman_company_profit(ctx):
    agg = defaultdict(lambda: [Z, Z])
    for it in _items_for(ctx):
        o = it.order
        _, _, net, cost = _line(it)
        x = agg[(o.staff.name if o.staff_id else '(none)', (_company(it.product) if it.product else '') or '(No company)')]
        x[0] += net; x[1] += cost
    rows, cur = [], None
    for (sm, co), (net, cost) in sorted(agg.items(), key=lambda x: (x[0][0].lower(), x[0][1].lower())):
        if sm != cur:
            if cur is not None:
                rows.append(_sub(rows, cur))
            rows.append(R(sm, t='g')); cur = sm
        r = R(co, _f(net), _f(cost), _f(net - cost), _pct(net - cost, net)); r['_g'] = sm
        rows.append(r)
    if cur is not None:
        rows.append(_sub(rows, cur))
    for r in rows:
        r.pop('_g', None)
    net = sum((v[0] for v in agg.values()), Z); pr = sum((v[0] - v[1] for v in agg.values()), Z)
    tot = ['Total', *_sum_cols(rows, (1, 2, 3)), _pct(pr, net)]
    return _out('Saleman Profit Company-wise', ctx, [('Company', 'l'), ('Net Sale', 'r'), ('Cost', 'r'), ('Profit', 'r'), ('Profit %', 'r')], rows, tot)


def _sub(rows, g):
    mine = [r for r in rows if r.get('_g') == g]
    net = sum(_d(r['c'][1]) for r in mine); pr = sum(_d(r['c'][3]) for r in mine)
    return R(f'{g} total', _f(net), _f(sum(_d(r['c'][2]) for r in mine)), _f(pr), _pct(pr, net), t='s')


def r_saleman_invoice_count(ctx):
    agg = defaultdict(lambda: [set(), set(), Z])
    for it in _items_for(ctx):
        o = it.order
        x = agg[(o.staff.name if o.staff_id else '(none)', (_company(it.product) if it.product else '') or '(No company)')]
        x[0].add(o.id); x[1].add(o.customer_id); x[2] += _line(it)[2]
    rows, cur = [], None
    for (sm, co), (inv, cust, net) in sorted(agg.items(), key=lambda x: (x[0][0].lower(), x[0][1].lower())):
        if sm != cur:
            rows.append(R(sm, t='g')); cur = sm
        rows.append(R(co, len(inv), len(cust), _f(net), _f(net / len(inv)) if inv else 0))
    tot = ['Total', sum(r['c'][1] for r in rows if r['t'] is None), '', _f(sum(_d(r['c'][3]) for r in rows if r['t'] is None)), '']
    return _out('Saleman Invoices Count Company-wise', ctx, [('Company', 'l'), ('Invoices', 'r'), ('Shops', 'r'), ('Net Sale', 'r'), ('Avg. Bill', 'r')], rows, tot)


def r_saleman_daily(ctx):
    agg = defaultdict(lambda: [0, set(), Z, Z])
    for o in _orders(ctx).select_related('staff'):
        x = agg[(o.staff.name if o.staff_id else '(none)', _odate(o))]
        x[0] += 1; x[1].add(o.customer_id); x[2] += _d(o.total_amount)
        x[3] += _d(o.paid_at_sale if o.paid_at_sale is not None else o.amount_paid)
    rows, cur = [], None
    for (sm, d), (n, shops, net, cash) in sorted(agg.items(), key=lambda x: (x[0][0].lower(), x[0][1])):
        if sm != cur:
            rows.append(R(sm, t='g')); cur = sm
        rows.append(R(_dmy(d), n, len(shops), _f(net), _f(cash), _f(net - cash)))
    tot = ['Total', sum(r['c'][1] for r in rows if r['t'] is None), '', *_sum_cols(rows, (3, 4, 5))]
    return _out('Saleman-wise Daily Sale Summary', ctx, [('Date', 'l'), ('Invoices', 'r'), ('Shops', 'r'), ('Net Sale', 'r'), ('Cash at Sale', 'r'), ('Credit', 'r')], rows, tot)


def r_sale_return_saleman(ctx):
    agg = defaultdict(lambda: [0, Z, 0, Z, Z])
    for o in _orders(ctx).select_related('staff'):
        x = agg[o.staff.name if o.staff_id else '(none)']
        x[0] += 1; x[1] += _d(o.total_amount)
    for r in _returns(ctx):
        x = agg[r.staff.name if r.staff_id else '(none)']
        x[2] += 1; x[3] += _d(r.net_amount) - _d(r.less_amount); x[4] += _d(r.cash_returned)
    rows = [R(k, v[0], _f(v[1]), v[2], _f(v[3]), _f(v[1] - v[3]), round(float(v[3] / v[1] * 100), 1) if v[1] else 0)
            for k, v in sorted(agg.items(), key=lambda x: x[0].lower())]
    s, rt = sum((v[1] for v in agg.values()), Z), sum((v[3] for v in agg.values()), Z)
    tot = ['Total', sum(r['c'][1] for r in rows), _f(s), sum(r['c'][3] for r in rows), _f(rt), _f(s - rt), round(float(rt / s * 100), 1) if s else 0]
    return _out('Sales & Return Summary (Saleman-wise)', ctx, [('Saleman', 'l'), ('Invoices', 'r'), ('Sale', 'r'), ('Returns', 'r'), ('Return Amt', 'r'),
                                                              ('Net Sale', 'r'), ('Return %', 'r')], rows, tot)


# ───────────────────────── inventory ─────────────────────────

def _moves(ctx, d1, d2):
    """{product id: [in, out]} of stock moved between d1 and d2 (either may be None)."""
    from .models import PurchaseOrder, PurchaseOrderItem, OrderItem, Order, TradeSaleReturn, TradeSaleReturnItem, DamageStock, DamageStockItem
    from modules.products.models import Product
    sp_to_p = dict(ctx.scope(Product.objects.filter(stock__product__isnull=False)).values_list('stock__product_id', 'id'))
    mv = defaultdict(lambda: [0, 0, 0, 0, 0, 0])   # purchased, pur.return, sold, sale return, adj in, adj out
    pi = PurchaseOrderItem.objects.filter(purchase_order__in=ctx.scope(PurchaseOrder.objects.filter(status__in=['RECEIVED', 'RETURNED'])))
    if d1:
        pi = pi.filter(purchase_order__order_date__date__gte=d1)
    if d2:
        pi = pi.filter(purchase_order__order_date__date__lte=d2)
    for sp_id, st, q, b in pi.values_list('product_id', 'purchase_order__status', 'quantity', 'bonus_quantity'):
        pid = sp_to_p.get(sp_id)
        if pid:
            mv[pid][0 if st == 'RECEIVED' else 1] += (q or 0) + (b or 0)
    oq = ctx.scope(Order.objects.exclude(status__in=['CANCELLED', 'REJECTED']).filter(tracking_id__startswith='S'))
    if d1:
        oq = oq.filter(Q(sale_date__gte=d1) | Q(sale_date__isnull=True, created_at__date__gte=d1))
    if d2:
        oq = oq.filter(Q(sale_date__lte=d2) | Q(sale_date__isnull=True, created_at__date__lte=d2))
    for pid, q, b in OrderItem.objects.filter(order__in=oq).values_list('product_id', 'quantity', 'bonus_quantity'):
        mv[pid][2] += (q or 0) + (b or 0)
    rq = ctx.scope(TradeSaleReturn.objects.all())
    if d1:
        rq = rq.filter(return_date__gte=d1)
    if d2:
        rq = rq.filter(return_date__lte=d2)
    for pid, q, b in TradeSaleReturnItem.objects.filter(sale_return__in=rq).values_list('product_id', 'quantity', 'bonus_quantity'):
        mv[pid][3] += (q or 0) + (b or 0)
    dq = DamageStockItem.objects.filter(damage__in=ctx.scope(DamageStock.objects.all()))
    if d1:
        dq = dq.filter(damage__date__gte=d1)
    if d2:
        dq = dq.filter(damage__date__lte=d2)
    for pid, kind, q in dq.values_list('product_id', 'damage__kind', 'qty'):
        mv[pid][4 if kind in ('less', 'oadd', 'sexc') else 5] += q
    return mv


def _net(m):
    return m[0] - m[1] - m[2] + m[3] + m[4] - m[5]


def _co_products(ctx):
    ps = _products(ctx)
    if ctx.company:
        ps = ps.filter(stock__product__company_id=ctx.company)
    return sorted(ps, key=lambda p: (_company(p).lower(), p.product_name.lower()))


def r_stock_movement(ctx):
    """Opening + purchased − returned − sold + sale returns ± adjustments = closing."""
    today = datetime.date.today()
    dfrom = ctx.dfrom or datetime.date(2000, 1, 1)
    dto = min(ctx.dto or today, today)
    period = _moves(ctx, dfrom, dto)
    after = _moves(ctx, dto + datetime.timedelta(days=1), None)
    rows, cur = [], None
    for p in _co_products(ctx):
        m = period.get(p.id, [0] * 6)
        now = int(p.total_quantity or 0)
        close = now - _net(after.get(p.id, [0] * 6))
        opening = close - _net(m)
        if not any(m) and not close and not opening:
            continue
        c = _company(p) or '(No company)'
        if c != cur:
            rows.append(R(c, t='g')); cur = c
        rows.append(R(p.sku or '', p.product_name, opening, m[0], m[1], m[2], m[3], m[4] - m[5], close,
                      _f(_d(p.cost_price) * close)))
    tot = ['Total', f"{sum(1 for r in rows if r['t'] is None)} products"] + [sum(r['c'][i] for r in rows if r['t'] is None) for i in range(2, 9)] \
        + [_f(sum(_d(r['c'][9]) for r in rows if r['t'] is None))]
    return _out('Inventory Trans & Stock Summary', ctx, [('PID', 'l'), ('Product', 'l'), ('Opening', 'r'), ('Purchased', 'r'), ('Pur.Ret', 'r'),
                                                         ('Sold', 'r'), ('Sale Ret', 'r'), ('Adjust ±', 'r'), ('Closing', 'r'), ('Value (pur)', 'r')], rows, tot,
                subtitle=f'From {_dmy(dfrom) if ctx.dfrom else "the start"} To {_dmy(dto)}' + (f' · {ctx.company_name}' if ctx.company_name else ''))


def r_sale_stock(ctx):
    agg = defaultdict(lambda: [0, 0, Z, Z])
    for it in _items_for(ctx):
        q, b, net, cost = _line(it)
        x = agg[it.product_id]; x[0] += q; x[1] += b; x[2] += net; x[3] += cost
    rows, cur = [], None
    for p in _co_products(ctx):
        s = agg.get(p.id)
        stock = int(p.total_quantity or 0)
        if not s and not stock:
            continue
        s = s or [0, 0, Z, Z]
        c = _company(p) or '(No company)'
        if c != cur:
            rows.append(R(c, t='g')); cur = c
        rows.append(R(p.sku or '', p.product_name, s[0], s[1], _f(s[2]), _f(s[2] - s[3]), stock, _f(_d(p.selling_price) * stock)))
    tot = ['Total', ''] + [sum(r['c'][i] for r in rows if r['t'] is None) for i in (2, 3)] + _sum_cols(rows, (4, 5)) \
        + [sum(r['c'][6] for r in rows if r['t'] is None)] + _sum_cols(rows, (7,))
    return _out('Sales & Stock Summary', ctx, [('PID', 'l'), ('Product', 'l'), ('Sold', 'r'), ('Bonus', 'r'), ('Net Sale', 'r'), ('Profit', 'r'),
                                               ('Stock Now', 'r'), ('Stock Value (TP)', 'r')], rows, tot,
                subtitle=ctx.period() + (f' · {ctx.company_name}' if ctx.company_name else ''))


def r_company_sale_stock(ctx):
    sale = defaultdict(lambda: [Z, Z])
    for it in _items(ctx):
        _, _, net, cost = _line(it)
        x = sale[(_company(it.product) if it.product else '') or '(No company)']; x[0] += net; x[1] += cost
    stock = defaultdict(lambda: [0, Z, Z])
    for p in _products(ctx).filter(total_quantity__gt=0):
        q = int(p.total_quantity or 0)
        x = stock[_company(p) or '(No company)']; x[0] += q; x[1] += _d(p.cost_price) * q; x[2] += _d(p.selling_price) * q
    rows = []
    for k in sorted(set(sale) | set(stock), key=str.lower):
        s, st = sale.get(k, [Z, Z]), stock.get(k, [0, Z, Z])
        rows.append(R(k, _f(s[0]), _f(s[0] - s[1]), _pct(s[0] - s[1], s[0]), st[0], _f(st[1]), _f(st[2])))
    tot = ['Total', *_sum_cols(rows, (1, 2)), '', sum(r['c'][4] for r in rows), *_sum_cols(rows, (5, 6))]
    return _out('Company-wise Sale & Stock', ctx, [('Company', 'l'), ('Net Sale', 'r'), ('Profit', 'r'), ('Profit %', 'r'), ('Stock Qty', 'r'),
                                                   ('Stock (pur)', 'r'), ('Stock (TP)', 'r')], rows, tot,
                subtitle=f'Sale {ctx.period()} · stock as on today')


def r_last_sale(ctx):
    """Products in stock that have not sold since the From date (or ever)."""
    from .models import Order, OrderItem
    last = {}
    for pid, sd, ca in OrderItem.objects.filter(order__in=ctx.scope(Order.objects.exclude(status__in=['CANCELLED', 'REJECTED']).filter(tracking_id__startswith='S'))) \
            .values_list('product_id', 'order__sale_date', 'order__created_at'):
        d = sd or ca.date()
        if pid not in last or d > last[pid]:
            last[pid] = d
    since = ctx.dfrom or (datetime.date.today() - datetime.timedelta(days=60))
    today = datetime.date.today()
    rows, cur = [], None
    for p in _co_products(ctx):
        q = int(p.total_quantity or 0)
        ls = last.get(p.id)
        if q <= 0 or (ls and ls >= since):
            continue
        c = _company(p) or '(No company)'
        if c != cur:
            rows.append(R(c, t='g')); cur = c
        rows.append(R(p.sku or '', p.product_name, _dmy(ls) if ls else 'Never', (today - ls).days if ls else '', q, _f(_d(p.cost_price) * q)))
    tot = ['Total', f"{sum(1 for r in rows if r['t'] is None)} products", '', '', sum(r['c'][4] for r in rows if r['t'] is None),
           _f(sum(_d(r['c'][5]) for r in rows if r['t'] is None))]
    return _out('Last Sale Detection (slow / dead stock)', ctx, [('PID', 'l'), ('Product', 'l'), ('Last Sold', 'l'), ('Days', 'r'), ('Stock', 'r'), ('Value (pur)', 'r')],
                rows, tot, subtitle=f'In stock but not sold since {_dmy(since)}' + (f' · {ctx.company_name}' if ctx.company_name else ''))


# ───────────────────────── prints ─────────────────────────

def _price_rows(ctx, cost):
    rows, cur = [], None
    for p in _co_products(ctx):
        if p.status not in (None, '', 'ACTIVE', 'active') and not p.total_quantity:
            continue
        c = _company(p) or '(No company)'
        if c != cur:
            rows.append(R(c, t='g')); cur = c
        tp, rt = _d(p.selling_price), _d(p.original_price)
        cells = [p.sku or '', p.product_name, p.carton_qty or '', _f(tp), _f(rt), round(float((1 - tp / rt) * 100), 1) if rt > 0 and tp > 0 else '']
        if cost:
            cells.insert(3, _f(p.cost_price))
        rows.append(R(*cells))
    return rows


def r_price_list(ctx):
    rows = _price_rows(ctx, False)
    return _out('Price List', ctx, [('PID', 'l'), ('Product', 'l'), ('Carton', 'r'), ('T.P', 'r'), ('Retail', 'r'), ('Disc %', 'r')], rows, None,
                subtitle=f'As on {_dmy(datetime.date.today())}' + (f' · {ctx.company_name}' if ctx.company_name else ''))


def r_price_list_cost(ctx):
    rows = _price_rows(ctx, True)
    return _out('Price List with Pur.Rate', ctx, [('PID', 'l'), ('Product', 'l'), ('Carton', 'r'), ('Pur.Rate', 'r'), ('T.P', 'r'), ('Retail', 'r'), ('Disc %', 'r')],
                rows, None, subtitle=f'As on {_dmy(datetime.date.today())}' + (f' · {ctx.company_name}' if ctx.company_name else ''))


def r_order_form(ctx):
    rows, cur = [], None
    for p in _co_products(ctx):
        if not p.total_quantity:
            continue
        c = _company(p) or '(No company)'
        if c != cur:
            rows.append(R(c, t='g')); cur = c
        rows.append(R(p.sku or '', p.product_name, int(p.total_quantity or 0), _f(p.selling_price), '', '', ''))
    return _out('Order Form', ctx, [('PID', 'l'), ('Product', 'l'), ('Stock', 'r'), ('T.P', 'r'), ('Qty', 'l'), ('Bonus', 'l'), ('Remarks', 'l')], rows, None,
                subtitle='Shop: ______________________   Date: ____________   Booker: ______________' + (f'   ({ctx.company_name})' if ctx.company_name else ''))


# ───────────────────────── 412: profit & loss by month, saleman, market outstanding ─────────────────────────

def _months_back(ctx, n=12):
    """(from, to) of the period; with no From date, the last n months up to To."""
    dto = _upto(ctx)
    if ctx.dfrom:
        return ctx.dfrom, dto
    y, m = dto.year, dto.month - (n - 1)
    while m < 1:
        m += 12; y -= 1
    return datetime.date(y, m, 1), dto


def _pl_by_month(ctx):
    """{account: {(y, m): income-or-expense amount}} and the months, from the ledger."""
    from .trade_reports import _is_pl
    d1, d2 = _months_back(ctx)
    agg = defaultdict(lambda: defaultdict(lambda: Z))
    months = set()
    for d, no, acc, det, dr, cr, st in _ledger(ctx, upto=d2, since=d1):
        if not _is_pl(acc):
            continue
        m = (d.year, d.month)
        months.add(m)
        inc = str(acc.group.code if acc.group_id else acc.acc_id)[:1] == '4'
        agg[acc][m] += (cr - dr) if inc else (dr - cr)
    return agg, sorted(months)[-12:], d1, d2


def _monthly_pl(ctx, detail):
    from modules.company.models import AccountGroup
    agg, months, d1, d2 = _pl_by_month(ctx)
    groups = {g.id: g for g in ctx.scope(AccountGroup.objects.all())}
    rows, totals = [], {}
    for head, digit in (('Income', '4'), ('Expenses', '5')):
        rows.append(R(head, t='g'))
        lines = defaultdict(lambda: defaultdict(lambda: Z))
        for acc, by_m in agg.items():
            if str(acc.group.code if acc.group_id else acc.acc_id)[:1] != digit:
                continue
            key = (acc.acc_id, acc.name) if detail else ((str(groups[acc.group_id].code), groups[acc.group_id].name) if acc.group_id in groups else ('', acc.name))
            for m, v in by_m.items():
                lines[key][m] += v
        t = defaultdict(lambda: Z)
        for key in sorted(lines):
            vals = [lines[key].get(m, Z) for m in months]
            if not any(abs(v) >= Decimal('0.005') for v in vals):
                continue
            rows.append(R(key[0], key[1], *[_f(v) if v else '' for v in vals], _f(sum(vals, Z))))
            for m, v in zip(months, vals):
                t[m] += v
        tv = [t[m] for m in months]
        rows.append(R('', f'Total {head}', *[_f(v) for v in tv], _f(sum(tv, Z)), t='s'))
        totals[digit] = tv
    net = [a - b for a, b in zip(totals['4'], totals['5'])]
    cols = [('Acc ID' if detail else 'Group', 'l'), ('Account' if detail else 'Account Group', 'l')] + \
        [(datetime.date(y, m, 1).strftime('%b %y'), 'r') for y, m in months] + [('Total', 'r')]
    return _out('Monthly Profit Loss - ' + ('Detail' if detail else 'Summary'), ctx, cols, rows,
                ['', 'Net Profit / (Loss)', *[_f(v) for v in net], _f(sum(net, Z))],
                subtitle=f'From {_dmy(d1)} To {_dmy(d2)}' + (' (last 12 months shown)' if len(months) == 12 else ''))


def r_monthly_pl(ctx):
    return _monthly_pl(ctx, False)


def r_monthly_pl_detail(ctx):
    return _monthly_pl(ctx, True)


def r_supplier_profit(ctx):
    """Sale, cost and profit of the goods of each supplier."""
    from .models import PurchaseOrder, PurchaseOrderItem
    # A product's supplier: the one it was last bought from (else the one set on the product).
    last = {}
    for sp, name in (PurchaseOrderItem.objects.filter(purchase_order__in=ctx.scope(PurchaseOrder.objects.filter(status='RECEIVED', supplier__isnull=False)))
                     .order_by('purchase_order__order_date', 'id').values_list('product_id', 'purchase_order__supplier__name')):
        last[sp] = name
    agg = defaultdict(lambda: [0, 0, Z, Z])
    for it in _items_for(ctx):
        p = it.product
        sp = getattr(getattr(p, 'stock', None), 'product_id', None) if p else None
        name = last.get(sp) or (p.supplier.name if p and p.supplier_id else '') or '(no purchase found)'
        q, b, net, cost = _line(it)
        a = agg[name]; a[0] += q; a[1] += b; a[2] += net; a[3] += cost
    rows = [R(k, v[0], v[1], _f(v[2]), _f(v[3]), _f(v[2] - v[3]), _pct(v[2] - v[3], v[2])) for k, v in sorted(agg.items(), key=lambda x: -(x[1][2] - x[1][3]))]
    net, pr = sum((v[2] for v in agg.values()), Z), sum((v[2] - v[3] for v in agg.values()), Z)
    tot = ['Total', sum(r['c'][1] for r in rows), sum(r['c'][2] for r in rows), *_sum_cols(rows, (3, 4, 5)), _pct(pr, net)]
    return _out('Supplier Wise Profit', ctx, [('Supplier', 'l'), ('Qty', 'r'), ('Bonus', 'r'), ('Net Sale', 'r'), ('Cost', 'r'), ('Profit', 'r'), ('Profit %', 'r')],
                rows or [R('No sales in these dates.')], tot if rows else None)


def _receipts(ctx):
    """[(voucher, cash amount, bank / cheque amount)] of receipt vouchers in the period."""
    from .models import Voucher, VoucherLine
    qs = ctx.scope(Voucher.objects.filter(vtype='receipt')).exclude(chq_status='pending').select_related('staff')
    if ctx.dfrom:
        qs = qs.filter(date__gte=ctx.dfrom)
    if ctx.dto:
        qs = qs.filter(date__lte=ctx.dto)
    if ctx.staff:
        qs = qs.filter(staff_id=ctx.staff)
    split = defaultdict(lambda: [Z, Z])
    for l in VoucherLine.objects.filter(voucher__in=qs, debit__gt=0).select_related('account').only('voucher_id', 'debit', 'account__acc_id'):
        split[l.voucher_id][0 if l.account.acc_id == '12040001' else 1] += _d(l.debit)
    return [(v, *split[v.id]) for v in qs]


def r_recovery_summary(ctx):
    agg = defaultdict(lambda: [0, Z, Z])
    for v, cash, bank in _receipts(ctx):
        a = agg[v.staff.name if v.staff_id else '(no saleman)']
        a[0] += 1; a[1] += cash; a[2] += bank
    rows = [R(k, v[0], _f(v[1]), _f(v[2]), _f(v[1] + v[2])) for k, v in sorted(agg.items(), key=lambda x: x[0].lower())]
    tot = ['Total', sum(r['c'][1] for r in rows), *_sum_cols(rows, (2, 3, 4))]
    return _out('Recovery Summary (Saleman-wise)', ctx, [('Saleman', 'l'), ('Vouchers', 'r'), ('Cash', 'r'), ('Bank / Cheque', 'r'), ('Total Recovery', 'r')],
                rows or [R('No recovery in these dates.')], tot if rows else None)


def r_dsr(ctx):
    """Daily Sales Report: each saleman's sale, returns and recovery per day."""
    agg = defaultdict(lambda: [0, Z, Z, Z])
    nm = lambda s: s.name if s else '(none)'
    for o in _orders(ctx).select_related('staff'):
        x = agg[(nm(o.staff if o.staff_id else None), _odate(o))]
        x[0] += 1; x[1] += _d(o.total_amount)
    for r in _returns(ctx):
        agg[(nm(r.staff if r.staff_id else None), r.return_date)][2] += _d(r.net_amount) - _d(r.less_amount)
    for v, cash, bank in _receipts(ctx):
        agg[(nm(v.staff if v.staff_id else None), v.date)][3] += cash + bank
    rows, cur = [], None
    for (sm, d), (n, sale, ret, rec) in sorted(agg.items(), key=lambda x: (x[0][0].lower(), x[0][1])):
        if sm != cur:
            rows.append(R(sm, t='g')); cur = sm
        rows.append(R(_dmy(d), n, _f(sale), _f(ret), _f(sale - ret), _f(rec), _f(sale - ret - rec)))
    tot = ['Total', sum(r['c'][1] for r in rows if r['t'] is None), *_sum_cols(rows, (2, 3, 4, 5, 6))]
    return _out('DSR — Daily Sales Report (Saleman-wise)', ctx, [('Date', 'l'), ('Invoices', 'r'), ('Sale', 'r'), ('Returns', 'r'), ('Net Sale', 'r'),
                                                                ('Recovery', 'r'), ('Credit Added', 'r')], rows or [R('Nothing in these dates.')], tot if rows else None)


def r_outstanding_simple(ctx):
    dues = _dues_list(ctx)
    rows = []
    for cid, d in sorted(dues.items(), key=lambda x: x[1]['acc'].name.lower()):
        a = d['acc']
        owed = sum((p[1] for p in _owed_parts(d, not ctx.staff)), Z)
        if owed <= 0:
            continue
        rows.append(R(a.acc_id, a.name, a.area.name if a.area_id else '', a.cell_no or '', _f(owed)))
    tot = ['Total', f'{len(rows)} customers', '', '', *_sum_cols(rows, (4,))]
    return _out('Market Outstanding (Simple)', ctx, [('Acc ID', 'l'), ('Customer', 'l'), ('Area', 'l'), ('Cell No', 'l'), ('Balance', 'r')], rows, tot,
                subtitle=f'On {_dmy(_upto(ctx))}')


def r_outstanding_date(ctx):
    """Unpaid bills by the date of the bill (oldest first)."""
    dues = _dues_list(ctx)
    names = _staff_names(ctx)
    bills = []
    for cid, d in dues.items():
        a = d['acc']
        for days, amt, no, day, sid in _owed_parts(d, not ctx.staff):
            bills.append((day or datetime.date(1900, 1, 1), no, a, days, names.get(sid, '') if sid else '', amt))
    rows, cur, sub = [], None, Z
    for day, no, a, days, sm, amt in sorted(bills, key=lambda b: (b[0], b[1])):
        label = _dmy(day) if day.year > 1900 else 'Old balance'
        if label != cur:
            if cur is not None:
                rows.append(R('', '', f'Total {cur}', '', '', _f(sub), t='s'))
            rows.append(R(label, t='g')); cur, sub = label, Z
        rows.append(R(no, a.acc_id, a.name, days if day.year > 1900 else '', sm, _f(amt)))
        sub += amt
    if cur is not None:
        rows.append(R('', '', f'Total {cur}', '', '', _f(sub), t='s'))
    tot = ['Total', f'{len(bills)} bills', '', '', '', _f(sum((b[5] for b in bills), Z))]
    return _out('Market Outstanding (Date-wise)', ctx, [('Invoice', 'l'), ('Acc ID', 'l'), ('Customer', 'l'), ('Days', 'r'), ('Saleman', 'l'), ('Owed', 'r')],
                rows, tot, subtitle=f'Unpaid bills on {_dmy(_upto(ctx))}, by bill date')


def r_saleman_customer_outstanding(ctx):
    """Saleman > customer: what each shop owes on that saleman's bills."""
    dues = _dues_list(ctx)
    names = _staff_names(ctx)
    agg = defaultdict(lambda: [0, Z, None])
    for cid, d in dues.items():
        a = d['acc']
        for days, amt, no, day, sid in _owed_parts(d, not ctx.staff):
            x = agg[(names.get(sid, '(old balance / no saleman)') if sid else '(old balance / no saleman)', a.acc_id, a.name, a.area.name if a.area_id else '')]
            x[0] += 1; x[1] += amt
            if day and (x[2] is None or day < x[2]):
                x[2] = day
    rows, cur, sub = [], None, Z
    for (sm, aid, name, area), (n, owed, oldest) in sorted(agg.items(), key=lambda x: (x[0][0].lower(), x[0][2].lower())):
        if sm != cur:
            if cur is not None:
                rows.append(R('', f'Total {cur}', '', '', '', _f(sub), t='s'))
            rows.append(R(sm, t='g')); cur, sub = sm, Z
        rows.append(R(aid, name, area, n, _dmy(oldest) if oldest else '', _f(owed)))
        sub += owed
    if cur is not None:
        rows.append(R('', f'Total {cur}', '', '', '', _f(sub), t='s'))
    tot = ['Total', f"{sum(1 for r in rows if r['t'] is None)} shops", '', '', '', _f(sum((v[1] for v in agg.values()), Z))]
    return _out('Saleman-wise Customer Outstanding', ctx, [('Acc ID', 'l'), ('Customer', 'l'), ('Area', 'l'), ('Bills', 'r'), ('Oldest Bill', 'l'), ('Owed', 'r')],
                rows, tot, subtitle=f'On {_dmy(_upto(ctx))}, by the saleman of each bill')


def _last_bills_and_recoveries(ctx, customer_ids, upto):
    """{customer id: (no, date, amount)} of the last sale bill, and {account pk: (date, amount)} of the last recovery."""
    from .models import Order, VoucherLine
    bills = {}
    for o in (ctx.scope(Order.objects.filter(customer_id__in=list(customer_ids), tracking_id__startswith='S'))
              .exclude(status__in=['CANCELLED', 'REJECTED']).only('customer_id', 'tracking_id', 'total_amount', 'sale_date', 'created_at')):
        d = _odate(o)
        if d <= upto and (o.customer_id not in bills or (d, o.tracking_id) > (bills[o.customer_id][1], bills[o.customer_id][0])):
            bills[o.customer_id] = (o.tracking_id, d, _d(o.total_amount))
    recs = {}
    for acc_id, d, amt in (ctx.scope(VoucherLine.objects.filter(voucher__vtype='receipt', credit__gt=0, account__customer_id__in=list(customer_ids)), 'voucher__tenant')
                           .exclude(voucher__chq_status='pending').filter(voucher__date__lte=upto)
                           .order_by('voucher__date', 'id').values_list('account_id', 'voucher__date', 'credit')):
        recs[acc_id] = (d, _d(amt))
    return bills, recs


def r_recovery_sheet(ctx):
    """One line a shop for the salesman to take: last bill, last recovery and the balance, area by area."""
    dues = _dues_list(ctx)
    upto = _upto(ctx)
    bills, recs = _last_bills_and_recoveries(ctx, dues.keys(), upto)
    by_area = defaultdict(list)
    for cid, d in dues.items():
        bal = sum((p[1] for p in _owed_parts(d, not ctx.staff)), Z)
        if bal <= 0:
            continue
        a = d['acc']
        by_area[a.area.name if a.area_id else '(no area)'].append((a, bal, bills.get(cid), recs.get(a.pk)))
    rows, n, total = [], 0, Z
    for area in sorted(by_area, key=str.lower):
        items = sorted(by_area[area], key=lambda x: x[0].name.lower())
        sub = sum((x[1] for x in items), Z)
        rows.append(R(f'{area}   ·   {_f(sub)}', t='g'))
        for a, bal, b, r in items:
            n += 1
            rows.append(R(n, a.acc_id, a.name, a.customer_class or '', a.cell_no or '', _f(b[2]) if b else '', _dmy(b[1]) if b else '',
                          _f(r[1]) if r else '', _dmy(r[0]) if r else '', _f(bal), ''))
            total += bal
    return _out('Recovery Sheet', ctx, [('Sr', 'r'), ('Acc ID', 'l'), ('Customer', 'l'), ('Class', 'l'), ('Cell', 'l'), ('Last Bill', 'r'), ('Last Bill Date', 'l'),
                                        ('Last Recovery', 'r'), ('Last Rec. Date', 'l'), ('Balance', 'r'), ('Received', 'l')],
                rows or [R('Nothing owed.')], ['Total', '', f'{n} shops', '', '', '', '', '', '', _f(total), ''] if rows else None,
                subtitle=f'On {_dmy(upto)}' + (' · selected areas' if ctx.areas else ''))


def r_saleman_credit_limit(ctx):
    """Each salesman's market credit (on his bills) against the credit limit set on him."""
    from .models import SalesStaff
    dues = _dues_list(ctx)
    staff = {s.id: s for s in ctx.scope(SalesStaff.objects.all())}
    agg = defaultdict(lambda: [set(), Z, Z])   # shops, credit, late (> 30 days)
    for cid, d in dues.items():
        for days, amt, no, day, sid in _owed_parts(d, False):
            if not sid:
                continue
            g = agg[sid]; g[0].add(cid); g[1] += amt
            if days > 30:
                g[2] += amt
    rows = []
    for sid, s in sorted(staff.items(), key=lambda x: x[1].name.lower()):
        if ctx.staff and str(sid) != str(ctx.staff):
            continue
        shops, credit, late = agg.get(sid, [set(), Z, Z])
        if not credit and s.status != 'active':
            continue
        lim = _d(s.credit_limit)
        over = credit - lim if lim > 0 and credit > lim else Z
        rows.append(R(s.name, len(shops), _f(credit), _f(late), _f(lim) if lim else 'no limit', _f(over) if over else '',
                      f'{round(float(credit / lim * 100))}%' if lim > 0 else '', t='p' if over else None))
    tot = ['Total', sum(r['c'][1] for r in rows), *_sum_cols(rows, (2, 3)), '', _f(sum(_d(r['c'][5] or 0) for r in rows)), '']
    return _out('Salesman Credit Limit Report', ctx, [('Salesman', 'l'), ('Shops', 'r'), ('Market Credit', 'r'), ('Over 30 days', 'r'),
                                                     ('Credit Limit', 'r'), ('Over Limit by', 'r'), ('Used', 'r')], rows, tot,
                subtitle=f'On {_dmy(_upto(ctx))} — set the limit in File › Sale Man; red = over the limit')


# ───────────────────────── 413: schemes, quotations, day close, adjustments, targets & salary ─────────────────────────

def r_scheme_list(ctx):
    from .models import TradeScheme
    from .trade_extras import _scheme_row
    today = datetime.date.today()
    rows, cur = [], None
    LABEL = {'bonus': 'Bonus schemes (buy + free)', 'discount': 'Discount offers', 'slab': 'Invoice slab discounts'}
    for s in ctx.scope(TradeScheme.objects.all()).select_related('product', 'company', 'category').order_by('kind', '-active', 'id'):
        if s.kind != cur:
            rows.append(R(LABEL[s.kind], t='g')); cur = s.kind
        x = _scheme_row(s)
        running = s.active and (not s.date_from or s.date_from <= today) and (not s.date_to or s.date_to >= today)
        rows.append(R(x['name'], x['on'], x['offer'], s.customer_class or 'All', _dmy(s.date_from) if s.date_from else '', _dmy(s.date_to) if s.date_to else '',
                      'Running' if running else ('Off' if not s.active else 'Not in dates'), t=None if running else 'p'))
    return _out('Schemes & Discounts', ctx, [('Name', 'l'), ('On', 'l'), ('Offer', 'l'), ('Customer Class', 'l'), ('From', 'l'), ('To', 'l'), ('Status', 'l')],
                rows or [R('No schemes yet — add them in Product › Schemes & Discounts.')], None, subtitle=f'On {_dmy(today)}')


def r_price_list_offers(ctx):
    """Price list with the schemes running today on each product."""
    from .models import TradeScheme
    from .trade_extras import _scheme_row
    today = datetime.date.today()
    run = lambda s: (not s.date_from or s.date_from <= today) and (not s.date_to or s.date_to >= today)
    sch = [s for s in ctx.scope(TradeScheme.objects.filter(active=True, customer_class='')).select_related('product', 'company', 'category') if run(s)]
    item = [s for s in sch if s.kind != 'slab']
    rows, cur = [], None
    for p in _co_products(ctx):
        if p.status not in (None, '', 'ACTIVE', 'active') and not p.total_quantity:
            continue
        c = _company(p) or '(No company)'
        if c != cur:
            rows.append(R(c, t='g')); cur = c
        co = _co_id(p)
        offers = [_scheme_row(s)['offer'] for s in item if (s.product_id == p.id) or (s.company_id and s.company_id == co)
                  or (s.category_id and s.category_id == p.category_id) or not (s.product_id or s.company_id or s.category_id)]
        tp, rt = _d(p.selling_price), _d(p.original_price)
        rows.append(R(p.sku or '', p.product_name, p.carton_qty or '', _f(tp), _f(rt), ', '.join(offers)))
    slabs = [s for s in sch if s.kind == 'slab']
    sub = f'Offers running on {_dmy(today)}' + (' · bill slabs: ' + ', '.join(f'{_ptxt(s.disc_pct)}% on {s.min_amount:,.0f}+' for s in slabs) if slabs else '') + \
        (f' · {ctx.company_name}' if ctx.company_name else '')
    return _out('Price List With Offers', ctx, [('PID', 'l'), ('Product', 'l'), ('Carton', 'r'), ('T.P', 'r'), ('Retail', 'r'), ('Offer', 'l')], rows, None, subtitle=sub)


def _co_id(p):
    st = getattr(p, 'stock', None)
    sp = getattr(st, 'product', None)
    return getattr(sp, 'company_id', None)


def r_quotation_list(ctx):
    from .models import TradeQuotation
    qs = ctx.scope(TradeQuotation.objects.all()).select_related('staff')
    if ctx.dfrom:
        qs = qs.filter(date__gte=ctx.dfrom)
    if ctx.dto:
        qs = qs.filter(date__lte=ctx.dto)
    if ctx.staff:
        qs = qs.filter(staff_id=ctx.staff)
    rows = [R(q.quote_no, _dmy(q.date), q.customer_name or 'Walk-in', q.staff.name if q.staff_id else '', len(q.items or []), _f(q.total),
              'Billed ' + q.billed_as if q.status == 'billed' else 'Open') for q in qs]
    return _out('Quotation List', ctx, [('Quotation', 'l'), ('Date', 'l'), ('Customer', 'l'), ('Saleman', 'l'), ('Lines', 'r'), ('Amount', 'r'), ('Status', 'l')],
                rows or [R('No quotations in these dates.')], ['Total', f'{len(rows)}', '', '', '', _f(sum((q.total for q in qs), Z)), ''] if rows else None)


def r_day_close_summary(ctx):
    from .models import TradeDayClose
    qs = ctx.scope(TradeDayClose.objects.all()).select_related('voucher')
    if ctx.dfrom:
        qs = qs.filter(date__gte=ctx.dfrom)
    if ctx.dto:
        qs = qs.filter(date__lte=ctx.dto)
    rows = []
    for c in qs.order_by('date'):
        notes = ', '.join(f'{k}×{v}' for k, v in (c.notes or {}).items() if k != 'coins') + (f', coins {c.notes["coins"]}' if (c.notes or {}).get('coins') else '')
        rows.append(R(_dmy(c.date), _f(c.opening), _f(c.cash_in), _f(c.cash_out), _f(c.expected), _f(c.counted), _f(c.difference),
                      c.voucher.voucher_no if c.voucher_id else '', notes, t='p' if c.difference < 0 else None))
    return _out('Day Close Summary', ctx, [('Date', 'l'), ('Morning Cash', 'r'), ('Cash In', 'r'), ('Cash Out', 'r'), ('Should Be', 'r'), ('Counted', 'r'),
                                           ('Short (−) / Excess', 'r'), ('Voucher', 'l'), ('Notes counted', 'l')],
                rows or [R('No Day Close in these dates.')], ['Total', '', *_sum_cols(rows, (2, 3)), '', '', _sum_cols(rows, (6,))[0], '', ''] if rows else None)


def r_adjustment_list(ctx):
    from .models import Voucher, VoucherLine
    from .trade_extras import ADJ_NAME
    qs = ctx.scope(Voucher.objects.filter(vtype='adjustment'))
    if ctx.dfrom:
        qs = qs.filter(date__gte=ctx.dfrom)
    if ctx.dto:
        qs = qs.filter(date__lte=ctx.dto)
    rows = []
    for l in VoucherLine.objects.filter(voucher__in=qs).exclude(account__name__iexact=ADJ_NAME).select_related('voucher', 'account').order_by('voucher__date', 'id'):
        cust = bool(l.account.customer_id)
        up = (l.debit > 0) if cust else (l.credit > 0)
        rows.append(R(l.voucher.voucher_no, _dmy(l.voucher.date), l.account.acc_id, l.account.name, 'Customer' if cust else 'Supplier',
                      'Raised' if up else 'Lowered', _f(l.debit or l.credit), l.detail))
    return _out('Customer / Supplier Adjustments', ctx, [('Voucher', 'l'), ('Date', 'l'), ('Acc ID', 'l'), ('Account', 'l'), ('Party', 'l'), ('Balance', 'l'),
                                                         ('Amount', 'r'), ('Reason', 'l')], rows or [R('No adjustments in these dates.')], None)


def _month_range(ctx):
    d2 = ctx.dto or datetime.date.today()
    d1 = ctx.dfrom or d2.replace(day=1)
    return d1, d2


def _net_sale_by_staff(ctx, d1, d2):
    saved = ctx.dfrom, ctx.dto
    ctx.dfrom, ctx.dto = d1, d2
    agg = defaultdict(lambda: [Z, Z])
    try:
        for o in _orders(ctx):
            agg[o.staff_id][0] += _d(o.total_amount)
        for r in _returns(ctx):
            agg[r.staff_id][1] += _d(r.net_amount) - _d(r.less_amount)
    finally:
        ctx.dfrom, ctx.dto = saved
    return agg


def r_target_achievement(ctx):
    """Each salesman's target for the month(s) against his net sale (sale − returns)."""
    from .models import SalesStaff, TradeSalesTarget
    d1, d2 = _month_range(ctx)
    sale = _net_sale_by_staff(ctx, d1, d2)
    targets = defaultdict(lambda: Z)
    for t in ctx.scope(TradeSalesTarget.objects.filter(month__gte=d1.replace(day=1), month__lte=d2), 'tenant'):
        targets[t.staff_id] += t.target
    rows = []
    for s in ctx.scope(SalesStaff.objects.all()).order_by('name'):
        if ctx.staff and str(s.id) != str(ctx.staff):
            continue
        gross, ret = sale.get(s.id, [Z, Z])
        net, tgt = gross - ret, targets.get(s.id, Z)
        if not net and not tgt:
            continue
        pct = round(float(net / tgt * 100)) if tgt else None
        rows.append(R(s.name, _f(tgt) if tgt else 'no target', _f(gross), _f(ret), _f(net), f'{pct}%' if pct is not None else '',
                      _f(tgt - net) if tgt and net < tgt else '', t='p' if pct is not None and pct < 100 else None))
    tot = ['Total', *_sum_cols(rows, (1, 2, 3, 4)), '', _sum_cols(rows, (6,))[0]]
    return _out('Salesman Target Achievement', ctx, [('Salesman', 'l'), ('Target', 'r'), ('Sale', 'r'), ('Returns', 'r'), ('Net Sale', 'r'),
                                                    ('Achieved', 'r'), ('Short of Target', 'r')], rows or [R('No sale or target in these dates.')],
                tot if rows else None, subtitle=f'From {_dmy(d1)} To {_dmy(d2)} — set targets in File › Salesman Targets & Salary; red = under target')


def r_salary_sheet(ctx):
    """Basic salary + commission (% of net sale) = what each salesman earns for the month."""
    from .models import SalesStaff, TradeSalesTarget
    d1, d2 = _month_range(ctx)
    sale = _net_sale_by_staff(ctx, d1, d2)
    targets = defaultdict(lambda: Z)
    for t in ctx.scope(TradeSalesTarget.objects.filter(month__gte=d1.replace(day=1), month__lte=d2), 'tenant'):
        targets[t.staff_id] += t.target
    months = (d2.year - d1.year) * 12 + d2.month - d1.month + 1
    rows = []
    for s in ctx.scope(SalesStaff.objects.all()).order_by('name'):
        if ctx.staff and str(s.id) != str(ctx.staff):
            continue
        basic = _d(s.basic_salary) * months
        pct = _d(s.commission_pct)
        gross, ret = sale.get(s.id, [Z, Z])
        net = gross - ret
        if not basic and not pct and s.status != 'active':
            continue
        com = (net * pct / 100).quantize(Decimal('1')) if net > 0 else Z
        tgt = targets.get(s.id, Z)
        rows.append(R(s.name, _f(basic), _f(net), f'{_ptxt(pct)}%' if pct else '', _f(com), f'{round(float(net / tgt * 100))}%' if tgt else '', _f(basic + com)))
    tot = ['Total', *_sum_cols(rows, (1, 2)), '', _sum_cols(rows, (4,))[0], '', _sum_cols(rows, (6,))[0]]
    return _out('Salary Summary With Commission', ctx, [('Salesman', 'l'), ('Basic Salary', 'r'), ('Net Sale', 'r'), ('Commission %', 'r'), ('Commission', 'r'),
                                                       ('Target Achieved', 'r'), ('Total Payable', 'r')], rows or [R('No salesmen.')], tot if rows else None,
                subtitle=f'From {_dmy(d1)} To {_dmy(d2)}' + (f' ({months} months of basic salary)' if months > 1 else '') +
                ' — pay it with an Expense Voucher (Staff Salaries)')


def r_sale_customer_class(ctx):
    accs = _cust_accounts(ctx)
    agg = defaultdict(lambda: [set(), 0, Z])
    for o in _orders(ctx):
        a = accs.get(o.customer_id)
        k = (a.customer_class if a else '') or '(no class)'
        agg[k][0].add(o.customer_id); agg[k][1] += 1; agg[k][2] += _d(o.total_amount)
    rows = [R(k, len(v[0]), v[1], _f(v[2])) for k, v in sorted(agg.items(), key=lambda x: -x[1][2])]
    tot = ['Total', sum(r['c'][1] for r in rows), sum(r['c'][2] for r in rows), _sum_cols(rows, (3,))[0]]
    return _out('Sale by Customer Class', ctx, [('Customer Class', 'l'), ('Shops', 'r'), ('Invoices', 'r'), ('Net Sale', 'r')], rows, tot)


# ───────────────────────── Delivery boys: what they took, delivered / returned, profit, salary, attendance ─────────────────────────

def _attendance(ctx, d1, d2):
    """{staff_id: {'P': n, 'A': n, 'L': n, 'H': n, 'absent': [dates]}}"""
    from .models import TradeAttendance
    out = defaultdict(lambda: {'P': 0, 'A': 0, 'L': 0, 'H': 0, 'absent': []})
    for a in ctx.scope(TradeAttendance.objects.filter(date__gte=d1, date__lte=d2)).order_by('date'):
        x = out[a.staff_id]
        x[a.status] = x.get(a.status, 0) + 1
        if a.status == 'A':
            x['absent'].append(a.date)
    return out


def _earned(basic, att, d1):
    """Salary for the marked days: a day = monthly salary / days in the month; present and
    leave paid in full, half day half, absent not paid."""
    import calendar
    if not basic or not att or not (att['P'] + att['A'] + att['L'] + att['H']):
        return None
    per_day = _d(basic) / calendar.monthrange(d1.year, d1.month)[1]
    return per_day * (att['P'] + att['L'] + Decimal('0.5') * att['H'])


def _att_text(att):
    if not att or not (att['P'] + att['A'] + att['L'] + att['H']):
        return 'attendance not marked'
    return f"Present {att['P']} · Half {att['H']} · Leave {att['L']} · Absent {att['A']}"


def r_delivery_report(ctx):
    """Per delivery boy: each bill he took (date, shop), delivered / returned, pieces sold,
    profit — with his salary and attendance for the dates."""
    from .models import SalesStaff, TradeSaleReturn, TradeSaleReturnItem
    from .trade_extras import _delivery_rows
    d1, d2 = _month_range(ctx)
    saved = ctx.dfrom, ctx.dto, ctx.staff
    ctx.dfrom, ctx.dto, ctx.staff = d1, d2, None
    try:
        qs = _orders(ctx).select_related('delivery_staff', 'staff')
    finally:
        ctx.dfrom, ctx.dto, ctx.staff = saved
    if ctx.staff:
        qs = qs.filter(delivery_staff_id=ctx.staff)
    orders = sorted(qs, key=lambda o: (o.delivery_staff.name.lower() if o.delivery_staff_id else '~', _odate(o), o.tracking_id))
    lines = _order_lines(orders)
    ret_cost = defaultdict(lambda: Z)
    for oid, q, b, c in TradeSaleReturnItem.objects.filter(sale_return__order__in=orders).exclude(sale_return__kind='legacy') \
            .values_list('sale_return__order_id', 'quantity', 'bonus_quantity', 'cost_price'):
        ret_cost[oid] += _d(c) * ((q or 0) + (b or 0))
    info = {r['id']: r for r in _delivery_rows(ctx.user, orders)}
    att = _attendance(ctx, d1, d2)
    staff = {s.id: s for s in ctx.scope(SalesStaff.objects.all())}
    rows, grand = [], [0, Z, 0, Z, 0, Z, Z]
    cur, sub = 'start', None

    def close():
        if sub and cur != 'start':
            rows.append(R('', 'Total', f'{sub[7]} bills', '', sub[0], _f(sub[1]), f'{sub[8]} delivered', sub[2], _f(sub[3]), sub[4], _f(sub[5]), _f(sub[6]), t='s'))

    for o in orders:
        k = o.delivery_staff_id
        if k != cur:
            close()
            cur, sub = k, [0, Z, 0, Z, 0, Z, Z, 0, 0]
            s = staff.get(k)
            if s:
                earned = _earned(s.basic_salary, att.get(k), d1)
                rows.append(R(f'{s.name}   ·   Salary {f"{_d(s.basic_salary):,.0f}" if s.basic_salary else "not set"}   ·   {_att_text(att.get(k))}'
                              + (f'   ·   Earned for these days {earned:,.0f}' if earned is not None else ''), t='g'))
            else:
                rows.append(R('No delivery boy set on these bills', t='g'))
        r = info[str(o.id)]
        g = lines[o.id]
        net = _d(o.total_amount)
        back = _d(r['ret_amount'])
        profit = (net - g[2]) - (back - ret_cost[o.id])
        sold = r['pcs'] - r['ret_pcs']
        rows.append(R(_odate(o).strftime('%d-%m'), o.tracking_id, r['shop'], r['area'], r['pcs'], _f(net), r['state'],
                      r['ret_pcs'] or '', _f(back) if back else '', sold, _f(net - back), _f(profit),
                      t='p' if r['state'] in ('Returned', 'Not delivered') else None))
        for i, v in enumerate((r['pcs'], net, r['ret_pcs'], back, sold, net - back, profit)):
            sub[i] += v
            grand[i] += v
        sub[7] += 1
        sub[8] += r['state'] == 'Delivered'
    close()
    cols = [('Sent On', 'l'), ('Invoice', 'l'), ('Shop', 'l'), ('Area', 'l'), ('Pcs', 'r'), ('Amount', 'r'),
            ('Status', 'l'), ('Back', 'r'), ('Returned', 'r'), ('Sold', 'r'), ('Net Sale', 'r'), ('Profit', 'r')]
    tot = ['Total', f'{len(orders)} bills', '', '', grand[0], _f(grand[1]), '', grand[2], _f(grand[3]), grand[4], _f(grand[5]), _f(grand[6])] if orders else None
    return _out('Delivery Report', ctx, cols, rows or [R('No bills in these dates.')], tot,
                subtitle=f'From {_dmy(d1)} To {_dmy(d2)} — Status: Sent = not reported yet; Returned comes from Sale Returns; '
                         f'red = returned / not delivered')


def r_attendance(ctx):
    """Staff attendance for the dates, with the salary those days earn."""
    from .models import SalesStaff
    d1, d2 = _month_range(ctx)
    att = _attendance(ctx, d1, d2)
    days = (d2 - d1).days + 1
    rows = []
    tot_basic = tot_earn = Z
    for s in ctx.scope(SalesStaff.objects.all()).order_by('name'):
        if ctx.staff and str(s.id) != str(ctx.staff):
            continue
        a = att.get(s.id)
        if s.status != 'active' and not a:
            continue
        a = a or {'P': 0, 'A': 0, 'L': 0, 'H': 0, 'absent': []}
        marked = a['P'] + a['A'] + a['L'] + a['H']
        earned = _earned(s.basic_salary, a, d1)
        tot_basic += _d(s.basic_salary)
        tot_earn += earned or Z
        rows.append(R(s.name, a['P'], a['H'], a['L'], a['A'], days - marked if days > marked else 0,
                      _f(s.basic_salary) if s.basic_salary else '', _f(earned) if earned is not None else '',
                      ', '.join(x.strftime('%d') for x in a['absent'][:20]),
                      t='p' if a['A'] else None))
    return _out('Staff Attendance', ctx, [('Staff', 'l'), ('Present', 'r'), ('Half Day', 'r'), ('Leave', 'r'), ('Absent', 'r'), ('Not Marked', 'r'),
                                          ('Monthly Salary', 'r'), ('Earned (these days)', 'r'), ('Absent on (day)', 'l')],
                rows or [R('No staff.')], ['Total', '', '', '', '', '', _f(tot_basic), _f(tot_earn), ''] if rows else None,
                subtitle=f'From {_dmy(d1)} To {_dmy(d2)} — a day = monthly salary ÷ days in the month; leave paid, half day half, absent not paid')


# ───────────────────────── 407: Credit Card (card-wise) ─────────────────────────
# A company credit card is a liability account (what is owed on the card). Money
# taken on the card (cash loan, purchase) is its credit; money paid back, or a
# customer's card payment received on it, is its debit. Its tax / late fees are
# expense accounts named after the card (e.g. "Credit card HBL tax").

_CARD_STOP = {'credit', 'card', 'cards', 'tax', 'tex', 'tx', 'charges', 'charge', 'exp', 'ex', 'expense', 'expenses',
              'fee', 'fees', 'the', 'of', 'and', 'a', 'c'}


def _card_words(name):
    import re
    w = {w for w in re.findall(r'[a-z0-9]+', (name or '').lower()) if w not in _CARD_STOP}
    if {'al', 'qavi'} <= w:
        w.add('aqt')   # AQT = Al Qavi Traders
    return w


def _card_setup(ctx):
    """(card accounts, {charge account: card account | None}, {TradeCard id: card account})."""
    from modules.company.models import LedgerAccount
    from .models import CardPayment, PurchaseOrder, TradeCard
    accs = list(ctx.scope(LedgerAccount.objects.all()).select_related('group'))
    code = lambda a: str(a.group.code if a.group_id else '')
    used = set(ctx.scope(CardPayment.objects.filter(receiver_acc__isnull=False)).values_list('receiver_acc_id', flat=True)) | \
        set(ctx.scope(PurchaseOrder.objects.filter(card_acc__isnull=False)).values_list('card_acc_id', flat=True))
    cards = [a for a in accs if a.pk in used or (code(a)[:1] == '2' and 'card' in a.name.lower())]
    cards.sort(key=lambda a: a.name.lower())
    charges = {}
    for a in accs:
        if code(a)[:1] != '5' or not ({'card', 'credit'} & set((a.name or '').lower().replace('(', ' ').split())):
            continue
        w = _card_words(a.name)
        score = sorted(((len(w & _card_words(c.name)), c) for c in cards), key=lambda x: -x[0])
        best = score[0] if score else (0, None)
        tie = len(score) > 1 and score[1][0] == best[0]
        charges[a] = best[1] if best[0] and not tie else None
    by_name = {c.name.strip().lower(): c for c in cards}
    tcards = {}
    for t in ctx.scope(TradeCard.objects.all()):
        tcards[t.id] = by_name.get((t.holder_name or '').strip().lower())
    return cards, charges, tcards


def _card_lines(ctx, accs, upto=None):
    """Voucher lines of these accounts (cheques not cashed left out): [(date, voucher no, vtype, account id, detail, dr, cr)]."""
    from .models import VoucherLine
    qs = ctx.scope(VoucherLine.objects.filter(account__in=accs), 'voucher__tenant').exclude(voucher__chq_status='pending') \
        .annotate(on=_vline_date())
    if upto:
        qs = qs.filter(on__lte=upto)
    return [(d, no, vt, aid, det or vdet or '', _d(dr), _d(cr)) for d, no, vt, aid, det, vdet, dr, cr in
            qs.order_by('on', 'voucher_id', 'line').values_list('on', 'voucher__voucher_no', 'voucher__vtype', 'account_id',
                                                                  'detail', 'voucher__detail', 'debit', 'credit')]


def _card_data(ctx):
    from .trade_reports import _card_purchase_parts, _card_sale_parts
    cards, charges, tcards = _card_setup(ctx)
    f, t = ctx.dfrom, ctx.dto or datetime.date.today()
    keep_co, ctx.company = ctx.company, None   # every company's card sales / purchases
    try:
        sales, buys = _card_sale_parts(ctx), _card_purchase_parts(ctx)
    finally:
        ctx.company = keep_co
    ids = {c.pk: c for c in cards}
    for x in sales:
        x['card'] = x['recv_acc'] if x['recv_acc'] in ids else (tcards.get(x['recv_card']).pk if tcards.get(x['recv_card']) else None)
    for x in buys:
        x['card'] = x['card_acc'] if x['card_acc'] in ids else None
    lines = _card_lines(ctx, cards + list(charges), upto=t)
    return cards, charges, sales, buys, lines, f, t


def _card_kind(vt, det, dr, cr):
    if vt == 'card_payment':
        return 'Card sale received'
    if 'paid by card' in det.lower():
        return 'Purchase by card'
    return 'Credit taken' if cr > dr else 'Paid back'


def r_card_wise(ctx):
    """Each company credit card: owed at the start, credit taken, bought and sold by card, paid back,
    owed at the end, the profit on goods sold by card, the tax / charges, and the net profit or loss."""
    cards, charges, sales, buys, lines, f, t = _card_data(ctx)
    a = {c.pk: defaultdict(lambda: Z) for c in cards}
    a[None] = defaultdict(lambda: Z)
    card_of_charge = {ch.pk: (c.pk if c else None) for ch, c in charges.items()}
    for d, no, vt, aid, det, dr, cr in lines:
        if aid in card_of_charge:
            if not f or d >= f:
                a[card_of_charge[aid]]['charges'] += dr - cr
            continue
        x = a[aid]
        if f and d < f:
            x['open'] += cr - dr
            continue
        k = _card_kind(vt, det, dr, cr)
        x['sold_l' if k == 'Card sale received' else 'bought_l' if k == 'Purchase by card' else 'taken' if cr > dr else 'paid'] += \
            (dr - cr) if k in ('Card sale received', 'Paid back') else (cr - dr)
    for x in sales:
        y = a[x['card']]; y['margin'] += x['margin']; y['tax'] += x['tax']; y['sold'] += x['amount']
    for x in buys:
        y = a[x['card']]; y['tax'] += x['tax']; y['bought'] += x['amount']
    rows, tot = [], [Z] * 10
    for key in [c.pk for c in cards] + [None]:
        x = a[key]
        sold = x['sold'] if x['sold'] else x['sold_l']
        bought = x['bought'] if x['bought'] else x['bought_l']
        if key is not None:
            # what the ledger moved, so the owed figure always agrees with the account
            end = x['open'] + x['taken'] + x['bought_l'] - x['paid'] - x['sold_l']
        else:
            end = Z
        loss = x['tax'] + x['charges']
        vals = [x['open'], x['taken'], bought, sold, x['paid'], end, x['margin'], loss, x['margin'] - loss]
        if not any(vals):
            continue
        name = next((c.name for c in cards if c.pk == key), 'Not linked to a card account')
        rows.append(R(name, *[_f(v) for v in vals], t='p' if vals[-1] < 0 else None))
        tot = [p + q for p, q in zip(tot, vals)]
    cols = [('Card', 'l'), ('Owed at Start', 'r'), ('Credit Taken', 'r'), ('Purchase by Card', 'r'), ('Sale by Card', 'r'),
            ('Paid Back', 'r'), ('Owed at End', 'r'), ('Profit (sale margin)', 'r'), ('Loss (tax & charges)', 'r'), ('Net Profit / Loss', 'r')]
    sub = (f'From {_dmy(f)} To {_dmy(t)}' if f else f'Up to {_dmy(t)}') + \
        ' · Loss = card tax on card sales / purchases + tax & fees paid (expense a/c named after the card) · Net = Profit − Loss'
    return _out('Credit Card Report (Card-wise) — Credit, Sale, Purchase, Profit / Loss', ctx, cols,
                rows or [R('No credit card in use in these dates.')], ['Total'] + [_f(v) for v in tot[:9]] if rows else None, subtitle=sub)


def r_card_wise_detail(ctx):
    """Every entry of each credit card, with what is owed after it, and the profit / tax on it."""
    cards, charges, sales, buys, lines, f, t = _card_data(ctx)
    card_of_charge = {ch.pk: (c.pk if c else None) for ch, c in charges.items()}
    charge_name = {ch.pk: ch.name for ch in charges}
    ids = {c.pk for c in cards}
    sale_by_v = defaultdict(lambda: [Z, Z])
    for x in sales:
        sale_by_v[(x['vno'], x['card'])][0] += x['margin']; sale_by_v[(x['vno'], x['card'])][1] += x['tax']
    tax_by_po = defaultdict(lambda: Z)
    for x in buys:
        tax_by_po[(x['ref'], x['card'])] += x['tax']
    groups, owed = defaultdict(list), defaultdict(lambda: Z)
    for d, no, vt, aid, det, dr, cr in lines:
        if aid in card_of_charge:
            if not f or d >= f:
                groups[card_of_charge[aid]].append([d, no, 'Tax / charges paid', f'{charge_name[aid]}: {det}', Z, Z, None, Z, dr - cr])
            continue
        if aid not in ids:
            continue
        if f and d < f:
            owed[aid] += cr - dr
            continue
        owed[aid] += cr - dr
        k = _card_kind(vt, det, dr, cr)
        profit, tax = Z, Z
        if k == 'Card sale received':
            profit, tax = sale_by_v.get((no, aid), (Z, Z))
        elif k == 'Purchase by card':
            import re
            m = re.search(r'(P\d{6,})', det)
            tax = tax_by_po.get((m.group(1), aid), Z) if m else Z
        groups[aid].append([d, no, k, det, cr, dr, owed[aid], profit, tax])
    names = {c.pk: c.name for c in cards}
    rows, g = [], defaultdict(lambda: Z)
    for key in [c.pk for c in cards] + [None]:
        items = groups.get(key)
        if not items:
            continue
        name = names.get(key, 'Tax / charges not linked to a card')
        rows.append(R(name + (f" — owed at start {owed[key] - sum((i[4] - i[5] for i in items), Z):,.0f}" if key else ''), t='g'))
        s = defaultdict(lambda: Z)
        for d, no, k, det, used, paid, bal, profit, tax in items:
            rows.append(R(_dmy(d), no, k, det[:45], _f(used) if used else '', _f(paid) if paid else '',
                          _f(bal) if bal is not None else '', _f(profit) if profit else '', _f(tax) if tax else '',
                          t='p' if k == 'Tax / charges paid' else None))
            for i, v in ((4, used), (5, paid), (7, profit), (8, tax)):
                s[i] += v; g[i] += v
        rows.append(R(f'Total {name}', '', '', '', _f(s[4]), _f(s[5]), _f(owed[key]) if key else '', _f(s[7]), _f(s[8]), t='s'))
    cols = [('Date', 'l'), ('Voucher', 'l'), ('Type', 'l'), ('Detail', 'l'), ('Taken / Used', 'r'), ('Paid / Received', 'r'),
            ('Owed', 'r'), ('Profit', 'r'), ('Tax / Charges', 'r')]
    sub = (f'From {_dmy(f)} To {_dmy(t)}' if f else f'Up to {_dmy(t)}') + \
        ' · Tax on card sales / purchases is the bank % kept on the entry (not posted); tax paid is from the expense accounts'
    return _out('Credit Card Report (Detail)', ctx, cols, rows or [R('No credit card entries in these dates.')],
                ['Grand Total', '', '', '', _f(g[4]), _f(g[5]), '', _f(g[7]), _f(g[8])] if rows else None, subtitle=sub)


# ───────────────────────── 412: Profit distribution, before and after expenses ─────────────────────────

def r_profit_distribution(ctx):
    """The period's profit shared among the partners and investors twice: on the profit before
    expenses (sales less cost of goods) and on the net profit after every expense."""
    from types import SimpleNamespace
    from .models import Partner
    from .trade_partners import _active_days, profit_statement, share_out
    f = ctx.dfrom
    t = min(ctx.dto or datetime.date.today(), datetime.date.today())
    if not f:
        return _out('Profit Distribution', ctx, [('', 'l')], [R('Choose the From date.')])
    _, groups = profit_statement(ctx.user, f, t)
    income = sum((g['amount'] for g in groups if g['kind'] == 'income'), Z)
    cogs = [g for g in groups if g['kind'] == 'expense' and str(g['code'])[:2] == '51']
    exps = [g for g in groups if g['kind'] == 'expense' and str(g['code'])[:2] != '51']
    gross = income - sum((g['amount'] for g in cogs), Z)
    net = gross - sum((g['amount'] for g in exps), Z)
    ps = [p for p in ctx.scope(Partner.objects.all()).select_related('account')
          if (p.status == 'active' or (p.leaving_date and p.leaving_date >= f)) and _active_days(p, f, t)[0]]
    before = {r['partner']: r for r in share_out(ps, f, t, 'capital', gross)}
    after = {r['partner']: r for r in share_out(ps, f, t, 'capital', net)}
    blank = ['', '', '']
    rows = [R('Profit', t='g')]
    for g in groups:
        if g['kind'] == 'income':
            rows.append(R(f"{g['code']} {g['name']}", *blank, _f(g['amount']), '', _f(g['amount']), ''))
    for g in cogs:
        rows.append(R(f"less {g['code']} {g['name']}", *blank, _f(-g['amount']), '', _f(-g['amount']), ''))
    rows.append(R('Profit before expenses', *blank, _f(gross), '100', '', '', t='s'))
    for g in exps:
        rows.append(R(f"less {g['code']} {g['name']}", *blank, '', '', _f(-g['amount']), ''))
    rows.append(R('Net profit after all expenses' if net >= 0 else 'Net loss after all expenses', *blank, '', '', _f(net), '100', t='s'))
    rows.append(R('Shared to partners / investors', t='g'))
    tb = ta = Z
    for p in sorted(ps, key=lambda p: (p.kind != 'partner', p.name.lower())):
        b, a = before.get(p.id), after.get(p.id)
        if not b and not a:
            continue
        r = b or a
        if p.kind == 'investor':
            how = f"Investor {_ptxt(p.share_pct)}% a year"
        elif p.share_pct is not None:
            how = f"Agreed {_ptxt(p.share_pct)}%"
        else:
            how = 'By capital'
        ba, aa = (b['amount'] if b else Z), (a['amount'] if a else Z)
        tb += ba; ta += aa
        rows.append(R(p.name, 'Investor' if p.kind == 'investor' else 'Partner', how, _f(r['capital']),
                      _f(ba), f"{_d(b['weight_pct']) if b else Z:g}", _f(aa), f"{_d(a['weight_pct']) if a else Z:g}",
                      t='p' if aa < 0 else None))
    cols = [('Name', 'l'), ('Type', 'l'), ('Share by', 'l'), ('Capital', 'r'), ('Before Expenses', 'r'), ('%', 'r'),
            ('After All Expenses', 'r'), ('%', 'r')]
    sub = f'From {_dmy(f)} To {_dmy(t)} · Before expenses = sales and other income less cost of goods (51xx) · ' \
          'After = less every other expense (salaries, rent, fares, card tax …) · investors get their yearly % first, partners share the rest'
    return _out('Profit Distribution — Before and After Expenses', ctx, cols, rows,
                ['Total shared', '', '', '', _f(tb), '', _f(ta), ''], subtitle=sub)
