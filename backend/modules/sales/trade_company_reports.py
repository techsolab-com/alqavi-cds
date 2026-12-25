"""414 — Company Sale / Profit / Sale Report.

Sale     : each company's products, per month, per year (net of sale returns).
Profit   : per company and product; total per day / month / year; and the same periods
           without and with the expenses (from the ledger, as the Income Statement).
Sale Report : what was bought from each company, sold, returned, damaged, what is left,
           since when it is lying there, and what the market still owes on its goods.

Each r_<key>(ctx) returns the shape of trade_reports; they are listed in trade_reports.CATEGORIES."""
import datetime
from collections import defaultdict

from .trade_reports import COGS_ACC, NO_CO, R, SALES_ACC, Z, _d, _dmy, _f, _is_pl, _ledger, _odate, _orders, _out, _purchases, _returns

DAY, MONTH, YEAR = 'day', 'month', 'year'
PERIOD_HEAD = {DAY: 'Date', MONTH: 'Month', YEAR: 'Year'}


def _pct(part, whole):
    return round(float(part / whole * 100), 1) if whole else 0


def _sub(ctx, note=''):
    return ctx.period() + (f' · {ctx.company_name}' if ctx.company_name else ' · All companies') + (f' · {note}' if note else '')


class _Prod:
    __slots__ = ('sku', 'name', 'cid', 'company', 'stock', 'cost')

    def __init__(self, sku='', name='(deleted)', cid=None, company=NO_CO, stock=0, cost=Z):
        self.sku, self.name, self.cid, self.company, self.stock, self.cost = sku or '', name, cid, company or NO_CO, stock, cost


def _prods(ctx):
    """{product id: _Prod} — every product, archived ones too (they were bought and sold)."""
    from modules.products.models import Product
    co = 'stock__product__company'
    return {pid: _Prod(sku, name, cid, cname, int(q or 0), _d(cost)) for pid, sku, name, cid, cname, q, cost in
            ctx.scope(Product.objects.all()).values_list('id', 'sku', 'product_name', f'{co}_id', f'{co}__name', 'total_quantity', 'cost_price')}


def _want(ctx, p):
    return not ctx.company or str(p.cid) == str(ctx.company)


def _facts(ctx, prods):
    """Every sold and returned line of the period:
    (date, product id, _Prod, sold qty, returned qty, sale, sale return, cost). Quantities include the bonus;
    cost is that of the goods sold (minus for a return). A return's Less Amount comes off its lines by their share."""
    from .models import OrderItem, TradeSaleReturnItem
    gone = _Prod()
    days = {o.pk: _odate(o) for o in _orders(ctx).only('id', 'sale_date', 'created_at')}
    for oid, pid, q, b, price, disc, cost in OrderItem.objects.filter(order__in=_orders(ctx)).values_list(
            'order_id', 'product_id', 'quantity', 'bonus_quantity', 'price', 'discount', 'cost_price'):
        p = prods.get(pid, gone)
        if oid in days and _want(ctx, p):
            n = (q or 0) + (b or 0)
            yield days[oid], pid, p, n, 0, _d(price) * (q or 0) - _d(disc), Z, _d(cost) * n
    rets = {r.pk: r for r in _returns(ctx)}
    lines = defaultdict(list)
    for rid, pid, q, b, price, disc, cost in TradeSaleReturnItem.objects.filter(sale_return__in=list(rets)).values_list(
            'sale_return_id', 'product_id', 'quantity', 'bonus_quantity', 'price', 'discount', 'cost_price'):
        n = (q or 0) + (b or 0)
        lines[rid].append((pid, n, _d(price) * (q or 0) - _d(disc), _d(cost) * n))
    for rid, its in lines.items():
        less, whole = _d(rets[rid].less_amount), sum((x[2] for x in its), Z)
        for pid, n, net, cost in its:
            p = prods.get(pid, gone)
            if _want(ctx, p):
                yield rets[rid].return_date, pid, p, 0, n, Z, net - (less * net / whole if whole else Z), -cost


def _key(d, per):
    return d if per == DAY else (d.year, d.month) if per == MONTH else (d.year,)


def _label(k, per):
    return _dmy(k) if per == DAY else datetime.date(k[0], k[1], 1).strftime('%B %Y') if per == MONTH else str(k[0])


def _over(k, per):
    """The bigger period a day / month is sub-totalled in (None for years)."""
    if per == DAY:
        return (k.year, k.month), k.strftime('%B %Y')
    return ((k[0],), str(k[0])) if per == MONTH else (None, '')


def _add(a, vals):
    for i, v in enumerate(vals):
        a[i] += v


# ───────────────────────── company-wise sale ─────────────────────────

SALE_COLS = [('Sold Qty', 'r'), ('Ret. Qty', 'r'), ('Sale', 'r'), ('Sale Return', 'r'), ('Net Sale', 'r')]


def _sale_cells(a):
    return [a[0], a[1], _f(a[2]), _f(a[3]), _f(a[2] - a[3])]


def _by_company(agg):
    """{(company, …rest): sums} -> [(company, [(rest, sums)])], companies and rows in order."""
    out = defaultdict(list)
    for k, v in agg.items():
        out[k[0]].append((k[1:], v))
    return [(c, out[c]) for c in sorted(out, key=lambda c: (c == NO_CO, c.lower()))]


def r_co_sale_products(ctx):
    agg = defaultdict(lambda: [0, 0, Z, Z])
    for _, pid, p, sq, rq, sale, ret, _c in _facts(ctx, _prods(ctx)):
        _add(agg[(p.company, p.sku, p.name, pid)], (sq, rq, sale, ret))
    rows, T, n = [], [0, 0, Z, Z], 0
    for co, items in _by_company(agg):
        rows.append(R(co, t='g'))
        s = [0, 0, Z, Z]
        for (sku, name, _), a in sorted(items, key=lambda x: x[0][1].lower()):
            rows.append(R(sku, name, *_sale_cells(a))); _add(s, a); n += 1
        rows.append(R('', f'Total {co} ({len(items)} products)', *_sale_cells(s), t='s')); _add(T, s)
    return _out('Company-wise Sale (All Products)', ctx, [('PID', 'l'), ('Product', 'l')] + SALE_COLS,
                rows or [R('No sales in these dates.')], ['', f'Grand Total ({n} products)', *_sale_cells(T)] if rows else None, subtitle=_sub(ctx))


def _co_sale_period(ctx, per, title):
    agg = defaultdict(lambda: [0, 0, Z, Z])
    for d, _, p, sq, rq, sale, ret, _c in _facts(ctx, _prods(ctx)):
        _add(agg[(p.company, _key(d, per))], (sq, rq, sale, ret))
    rows, T, by_per = [], [0, 0, Z, Z], defaultdict(lambda: [0, 0, Z, Z])
    comps = _by_company(agg)
    for co, items in comps:
        rows.append(R(co, t='g'))
        s = [0, 0, Z, Z]
        for (k,), a in sorted(items, key=lambda x: x[0]):
            rows.append(R(_label(k, per), *_sale_cells(a))); _add(s, a); _add(by_per[k], a)
        rows.append(R(f'Total {co}', *_sale_cells(s), t='s')); _add(T, s)
    if len(comps) > 1:
        rows.append(R('ALL COMPANIES', t='g'))
        rows += [R(_label(k, per), *_sale_cells(a)) for k, a in sorted(by_per.items())]
    return _out(title, ctx, [(PERIOD_HEAD[per], 'l')] + SALE_COLS, rows or [R('No sales in these dates.')],
                ['Grand Total', *_sale_cells(T)] if rows else None, subtitle=_sub(ctx))


def r_co_sale_monthly(ctx):
    return _co_sale_period(ctx, MONTH, 'Company-wise Sale (Per Month)')


def r_co_sale_yearly(ctx):
    return _co_sale_period(ctx, YEAR, 'Company-wise Sale (Yearly)')


# ───────────────────────── profit ─────────────────────────

def _bought(ctx, prods):
    """[(date, product id, _Prod, purchased units, returned units, purchase amount, return amount)] of the
    received purchases and the purchase returns; units include the bonus. A bill's discount / freight is
    shared to its lines by amount."""
    from modules.products.models import Product
    from .models import PurchaseOrderItem
    to_p = dict(ctx.scope(Product.objects.filter(stock__product__isnull=False)).values_list('stock__product_id', 'id'))
    out = []
    for letter, status in (('P', 'RECEIVED'), ('R', 'RETURNED')):
        pos = {po.pk: po for po in _purchases(ctx, letter, status).only('id', 'order_date', 'total_amount')}
        lines = defaultdict(list)
        for poid, spid, cid, cname, sname, pack, per, q, b, price in PurchaseOrderItem.objects.filter(purchase_order__in=list(pos)).values_list(
                'purchase_order_id', 'product_id', 'product__company_id', 'product__company__name', 'product__name', 'packaging_type',
                'items_per_carton', 'quantity', 'bonus_quantity', 'price'):
            units = (q or 0) * ((per or 1) if pack == 'CARTON' else 1)
            pid = to_p.get(spid)
            p = prods.get(pid) or _Prod('', sname or '(deleted)', cid, cname)
            lines[poid].append((pid or f'sp{spid}', p, units + (b or 0), _d(price) * units))
        for poid, its in lines.items():
            whole, total = sum((x[3] for x in its), Z), _d(pos[poid].total_amount)
            for pid, p, n, gross in its:
                if _want(ctx, p):
                    amt = total * gross / whole if whole else Z
                    out.append((pos[poid].order_date.date(), pid, p) + ((n, 0, amt, Z) if letter == 'P' else (0, n, Z, amt)))
    return out


def r_co_profit_products(ctx):
    prods = _prods(ctx)
    agg = defaultdict(lambda: [0, Z, 0, Z, Z])   # purchased qty, purchase, sold less returned, net sale, cost
    for _, pid, p, pq, rq, pa, ra in _bought(ctx, prods):
        _add(agg[(p.company, p.sku, p.name, pid)], (pq - rq, pa - ra))
    for _, pid, p, sq, rq, sale, ret, cost in _facts(ctx, prods):
        a = agg[(p.company, p.sku, p.name, pid)]
        a[2] += sq - rq; a[3] += sale - ret; a[4] += cost

    def cells(a):
        return [a[0], _f(a[1]), a[2], _f(a[3]), _f(a[4]), _f(a[3] - a[4]), _pct(a[3] - a[4], a[3])]
    rows, T = [], [0, Z, 0, Z, Z]
    for co, items in _by_company(agg):
        rows.append(R(co, t='g'))
        s = [0, Z, 0, Z, Z]
        for (sku, name, _), a in sorted(items, key=lambda x: -(x[1][3] - x[1][4])):
            rows.append(R(sku, name, *cells(a))); _add(s, a)
        rows.append(R('', f'Total {co}', *cells(s), t='s')); _add(T, s)
    cols = [('PID', 'l'), ('Product', 'l'), ('Pur. Qty', 'r'), ('Purchase', 'r'), ('Sold Qty', 'r'), ('Net Sale', 'r'), ('Cost', 'r'), ('Profit', 'r'), ('Profit %', 'r')]
    return _out('Company-wise Profit (Per Product)', ctx, cols, rows or [R('Nothing in these dates.')],
                ['', 'Grand Total', *cells(T)] if rows else None, subtitle=_sub(ctx, 'returns taken off; profit = net sale less the purchase cost of the goods sold'))


def _period_rows(agg, per, cells, zero):
    """Rows per period with a sub-total for each month (days) / year (months), and the grand total."""
    rows, T, s, cur, name = [], list(zero), list(zero), None, ''
    for k in sorted(agg):
        up, up_name = _over(k, per)
        if up != cur:
            if cur is not None:
                rows.append(R(f'Total {name}', *cells(s), t='s'))
            cur, name, s = up, up_name, list(zero)
        rows.append(R(_label(k, per), *cells(agg[k])))
        _add(s, agg[k]); _add(T, agg[k])
    if cur is not None:
        rows.append(R(f'Total {name}', *cells(s), t='s'))
    return rows, T


def _profit_period(ctx, per, title):
    agg = defaultdict(lambda: [Z, Z, Z])
    for d, _, p, sq, rq, sale, ret, cost in _facts(ctx, _prods(ctx)):
        _add(agg[_key(d, per)], (sale, ret, cost))

    def cells(a):
        net = a[0] - a[1]
        return [_f(a[0]), _f(a[1]), _f(net), _f(a[2]), _f(net - a[2]), _pct(net - a[2], net)]
    rows, T = _period_rows(agg, per, cells, (Z, Z, Z))
    cols = [(PERIOD_HEAD[per], 'l'), ('Sale', 'r'), ('Sale Return', 'r'), ('Net Sale', 'r'), ('Cost', 'r'), ('Profit', 'r'), ('Profit %', 'r')]
    return _out(title, ctx, cols, rows or [R('No sales in these dates.')], ['Grand Total', *cells(T)] if rows else None,
                subtitle=_sub(ctx, 'before expenses'))


def r_profit_daily(ctx):
    return _profit_period(ctx, DAY, 'Total Profit (Daily)')


def r_profit_monthly(ctx):
    return _profit_period(ctx, MONTH, 'Total Profit (Monthly)')


def r_profit_yearly(ctx):
    return _profit_period(ctx, YEAR, 'Total Profit (Yearly)')


def _expense_period(ctx, per, title):
    """From the ledger, so the totals are those of the Income Statement: income less cost of goods (51xx) is the
    profit without expense; less every other expense account it is the profit with expense."""
    agg = defaultdict(lambda: [Z, Z, Z, Z])   # sale, other income, cost, expense
    for d, no, acc, det, dr, cr, st in _ledger(ctx, upto=ctx.dto or datetime.date.today(), since=ctx.dfrom):
        if not _is_pl(acc):
            continue
        code = str(acc.group.code if acc.group_id else acc.acc_id)
        a = agg[_key(d, per)]
        if code[:1] == '4':
            a[0 if acc.acc_id == SALES_ACC else 1] += cr - dr
        else:
            if acc.acc_id != COGS_ACC and code[:2] == COGS_ACC[:2] and 'disc' in acc.name.lower():
                a[0] -= dr - cr   # legacy bills: the sale is booked before its discount, the discount on its own account
            else:
                a[2 if code[:2] == COGS_ACC[:2] else 3] += dr - cr

    def cells(a):
        gross = a[0] + a[1] - a[2]
        return [_f(a[0]), _f(a[1]), _f(a[2]), _f(gross), _f(a[3]), _f(gross - a[3])]
    rows, T = _period_rows(agg, per, cells, (Z, Z, Z, Z))
    cols = [(PERIOD_HEAD[per], 'l'), ('Net Sale', 'r'), ('Other Income', 'r'), ('Cost', 'r'), ('Profit Without Exp.', 'r'), ('Expense', 'r'), ('Profit With Exp.', 'r')]
    return _out(title, ctx, cols, rows or [R('Nothing in these dates.')], ['Grand Total', *cells(T)] if rows else None,
                subtitle=ctx.period() + ' · whole business · Profit With Exp. = profit left after all expenses')


def r_profit_expense_daily(ctx):
    return _expense_period(ctx, DAY, 'Profit Without / With Expense (Daily)')


def r_profit_expense_monthly(ctx):
    return _expense_period(ctx, MONTH, 'Profit Without / With Expense (Monthly)')


def r_profit_expense_yearly(ctx):
    return _expense_period(ctx, YEAR, 'Profit Without / With Expense (Yearly)')


# ───────────────────────── Sale Report ─────────────────────────

class _Dates:
    """The ctx with other dates (and no saleman: stock is the shop's, not a saleman's)."""
    def __init__(self, ctx, dfrom, dto):
        self._c, self.dfrom, self.dto, self.staff, self.areas = ctx, dfrom, dto, None, []

    def __getattr__(self, k):
        return getattr(self._c, k)


PUR, PRET, SOLD, SRET, DMG, ADJ, PAMT, SAMT = range(8)


def _flow(ctx, prods, dfrom, dto):
    """{product id: [purchased, purchase return, sold, sale return, damaged, other ±, purchase amount, net sale]}, and
    the _Prod of each. Purchase and sale amounts are less their returns."""
    c = _Dates(ctx, dfrom, dto)
    from .models import DamageStock, DamageStockItem
    out, who = defaultdict(lambda: [0, 0, 0, 0, 0, 0, Z, Z]), {}
    for _, pid, p, pq, rq, pa, ra in _bought(c, prods):
        a = out[pid]; who[pid] = p
        a[PUR] += pq; a[PRET] += rq; a[PAMT] += pa - ra
    for _, pid, p, sq, rq, sale, ret, _c in _facts(c, prods):
        a = out[pid]; who[pid] = p
        a[SOLD] += sq; a[SRET] += rq; a[SAMT] += sale - ret
    qs = DamageStockItem.objects.filter(damage__in=ctx.scope(DamageStock.objects.all()))
    if dfrom:
        qs = qs.filter(damage__date__gte=dfrom)
    if dto:
        qs = qs.filter(damage__date__lte=dto)
    for pid, kind, q in qs.values_list('product_id', 'damage__kind', 'qty'):
        p = prods.get(pid)
        if p and _want(ctx, p):
            who[pid] = p
            if kind in ('add', 'less'):
                out[pid][DMG] += q if kind == 'add' else -q
            else:
                out[pid][ADJ] += q if kind in ('oadd', 'sexc') else -q
    return out, who


def _in(a):
    """What a flow adds to the stock."""
    return a[PUR] - a[PRET] - a[SOLD] + a[SRET] - a[DMG] + a[ADJ]


def _sale_report(ctx):
    """[(product id, _Prod, flow, opening, remaining, lying since)] of every product that moved or is in stock."""
    prods = _prods(ctx)
    today = datetime.date.today()
    dto = min(ctx.dto or today, today)
    flow, who = _flow(ctx, prods, ctx.dfrom, dto)
    after, _ = _flow(ctx, prods, dto + datetime.timedelta(days=1), None)
    # The goods left are the ones bought last: go back over the purchases until they cover what is left.
    buys = defaultdict(list)
    for d, pid, _p, pq, _r, _a, _b in _bought(_Dates(ctx, None, dto), prods):
        if pq:
            buys[pid].append((d, pq))
    out = []
    for pid in set(flow) | {k for k, p in prods.items() if p.stock and _want(ctx, p)} | set(after):
        p = who.get(pid) or prods.get(pid)
        if p is None:
            continue
        a = flow.get(pid) or [0, 0, 0, 0, 0, 0, Z, Z]
        left = p.stock - (_in(after[pid]) if pid in after else 0)
        opening = left - _in(a)
        if not left and not opening and not any(a):
            continue
        since, need = None, left
        for d, q in sorted(buys.get(pid, ()), reverse=True):
            if need <= 0:
                break
            since, need = d, need - q
        out.append((pid, p, a, opening, left, since))
    return out, dto


def _rs(v):
    """Whole rupees — these reports have many columns on a half-A4 page."""
    return int(round(v))


def _report_sub(ctx, dto):
    return (f'From {_dmy(ctx.dfrom) if ctx.dfrom else "the start"} To {_dmy(dto)}' + (f' · {ctx.company_name}' if ctx.company_name else ' · All companies'))


def r_sale_report(ctx):
    """One line a company."""
    from .trade_closing import _company_credit
    data, dto = _sale_report(ctx)
    agg = defaultdict(lambda: [0, Z, 0, 0, Z, 0, 0, 0, 0, None, Z])
    for _, p, a, opening, left, since in data:
        x = agg[p.company]
        _add(x, (a[PUR], a[PAMT], a[PRET], a[SOLD], a[SAMT], a[SRET], a[DMG], opening + a[ADJ], left))
        if since and left > 0 and (x[9] is None or since < x[9]):
            x[9] = since
    owed, old, _u = _company_credit(_Dates(ctx, ctx.dfrom, dto))
    for cname, _s, _a, _b, v in owed:
        agg[cname][10] += v

    def cells(x):
        return [x[7], x[0], _rs(x[1]), x[2], x[3], _rs(x[4]), x[5], x[6], x[8], _dmy(x[9]), _rs(x[10])]
    rows, T = [], [0, Z, 0, 0, Z, 0, 0, 0, 0, None, Z]
    for co in sorted(agg, key=lambda c: (c == NO_CO, c.lower())):
        x = agg[co]
        rows.append(R(co, *cells(x)))
        _add(T, x[:9]); T[10] += x[10]
    if old:
        v = sum((o for _, o in old), Z)
        rows.append(R('Old balances (company not known)', *[''] * 10, _rs(v), t='p')); T[10] += v
    cols = [('Company', 'l'), ('Open ±', 'r'), ('Purch. Qty', 'r'), ('Purchase Rs', 'r'), ('Pur. Ret', 'r'), ('Sold Qty', 'r'), ('Net Sale Rs', 'r'),
            ('Sale Ret', 'r'), ('Damage', 'r'), ('Left Qty', 'r'), ('Pending Since', 'l'), ('Market Baqaya', 'r')]
    return _out('Sale Report (Company-wise)', ctx, cols, rows or [R('Nothing in these dates.')], ['Total', *cells(T)] if rows else None,
                subtitle=_report_sub(ctx, dto) + ' · Left = Open + Purchase − Pur. Ret − Sold + Sale Ret − Damage · Pending Since = oldest goods still unsold')


def r_sale_report_products(ctx):
    """The same, product by product under each company."""
    data, dto = _sale_report(ctx)
    groups = defaultdict(list)
    for x in data:
        groups[x[1].company].append(x)

    rows, T, n = [], [0] * 7 + [Z], 0
    for co in sorted(groups, key=lambda c: (c == NO_CO, c.lower())):
        rows.append(R(co, t='g'))
        s = [0] * 7 + [Z]
        for _, p, a, opening, left, since in sorted(groups[co], key=lambda x: x[1].name.lower()):
            v = (opening + a[ADJ], a[PUR], a[PRET], a[SOLD], a[SRET], a[DMG], left, p.cost * left)
            rows.append(R(p.sku, p.name, *v[:7], _rs(v[7]), (_dmy(since) or 'Opening') if left > 0 else '', (dto - since).days if since and left > 0 else ''))
            _add(s, v); n += 1
        rows.append(R('', f'Total {co}', *s[:7], _rs(s[7]), '', '', t='s')); _add(T, s)
    cols = [('PID', 'l'), ('Product', 'l'), ('Open ±', 'r'), ('Purch.', 'r'), ('Pur. Ret', 'r'), ('Sold', 'r'), ('Sale Ret', 'r'), ('Damage', 'r'),
            ('Left', 'r'), ('Left Rs', 'r'), ('Pending Since', 'l'), ('Days', 'r')]
    return _out('Sale Report (Per Product)', ctx, cols, rows or [R('Nothing in these dates.')],
                ['', f'Grand Total ({n} products)', *T[:7], _rs(T[7]), '', ''] if rows else None,
                subtitle=_report_sub(ctx, dto) + ' · quantities in pieces, bonus included · Pending Since = when the goods still unsold were bought')


def r_company_stock(ctx):
    """411: each company's stock — what was bought, sold, what is left, since when it is lying unsold,
    and how much of its goods is still unpaid in the market."""
    from modules.products.models import Product
    from .trade_closing import _company_credit
    data, dto = _sale_report(ctx)
    tp = {pid: _d(v) for pid, v in ctx.scope(Product.objects.all()).values_list('id', 'selling_price')}
    owed = defaultdict(lambda: Z)
    for cname, _s, _a, _b, v in _company_credit(_Dates(ctx, None, dto))[0]:
        owed[cname] += v
    groups = defaultdict(list)
    for x in data:
        groups[x[1].company].append(x)

    def blank():
        return [0, 0, 0, Z, 0, 0, Z, Z]
    rows, T, n = [], blank(), 0
    for co in sorted(groups, key=lambda c: (c == NO_CO, c.lower())):
        rows.append(R(co, t='g'))
        s, since_co = blank(), None
        for pid, p, a, opening, left, since in sorted(groups[co], key=lambda x: x[1].name.lower()):
            v = [opening + a[ADJ], a[PUR] - a[PRET], a[SOLD] - a[SRET], a[SAMT], a[DMG], left, p.cost * left, tp.get(pid, Z) * left]
            pend = since if left > 0 else None
            rows.append(R(p.sku, p.name, *v[:3], _rs(v[3]), *v[4:6], _rs(v[6]), _rs(v[7]),
                          (_dmy(pend) or 'Opening') if left > 0 else '', (dto - pend).days if pend else '', ''))
            _add(s, v); n += 1
            if pend and (since_co is None or pend < since_co):
                since_co = pend
        rows.append(R('', f'Total {co}', *s[:3], _rs(s[3]), *s[4:6], _rs(s[6]), _rs(s[7]), _dmy(since_co) if since_co else '',
                      (dto - since_co).days if since_co else '', _rs(owed.get(co, Z)), t='s'))
        _add(T, s)
    bq = sum((owed.get(co, Z) for co in groups), Z)
    cols = [('PID', 'l'), ('Product', 'l'), ('Opening', 'r'), ('Purchased', 'r'), ('Sold', 'r'), ('Sold Rs', 'r'), ('Damage', 'r'),
            ('Stock Left', 'r'), ('Stock Rs (Pur)', 'r'), ('Stock Rs (TP)', 'r'), ('Unsold Since', 'l'), ('Days', 'r'), ('Pending in Market', 'r')]
    return _out('Company-wise Stock Report', ctx, cols, rows or [R('Nothing in these dates.')],
                ['', f'Grand Total ({len(groups)} companies, {n} products)', *T[:3], _rs(T[3]), *T[4:6], _rs(T[6]), _rs(T[7]), '', '', _rs(bq)] if rows else None,
                subtitle=_report_sub(ctx, dto) + ' · pieces, bonus included · Purchased / Sold are less their returns · Stock Left = Opening + Purchased − Sold − Damage'
                ' · Unsold Since = when the goods still lying were bought · Pending in Market = this company\'s goods sold on credit and still unpaid')
