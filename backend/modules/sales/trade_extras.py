"""Trade 1.0 extras: Schemes & Discounts, Quotations, Day Close (cash count by
notes), Customer / Supplier Adjustment, and Salesman Targets & Salary."""
import datetime
from decimal import Decimal

from django.db import transaction
from django.db.models import Max, Q
from rest_framework import permissions, status, viewsets
from rest_framework.decorators import action
from rest_framework.response import Response

from core.scoping import scope_to_tenant, tenant_id_for
from .models import (SalesStaff, TradeDayClose, TradeQuotation, TradeSalesTarget, TradeScheme, Voucher,
                     VoucherLine)

Z = Decimal('0')
CASH_ACC = '12040001'
CASH_SHORT_EXCESS_ACC = '58010002'
NOTES = ['5000', '1000', '500', '100', '50', '20', '10']



def _pct(v):
    """2.00 → '2', 2.50 → '2.5' (a Decimal read back from the database keeps its zeros)."""
    s = f'{Decimal(str(v or 0)):f}'
    return s.rstrip('0').rstrip('.') if '.' in s else s

def _d(v):
    try:
        return Decimal(str(v).replace(',', '').strip()) if v not in (None, '') else Z
    except Exception:
        return Z


def _date(v, default=None):
    if not v:
        return default
    try:
        return datetime.date.fromisoformat(str(v)[:10])
    except ValueError:
        return None


def _clean(v, n):
    return str(v or '').strip()[:n]


def _bad(msg):
    return Response({'detail': msg}, status=status.HTTP_400_BAD_REQUEST)


class _Scope:
    """The little the ledger needs of a report context."""
    def __init__(self, user):
        self.user = user

    def scope(self, qs, field='tenant'):
        return scope_to_tenant(self.user, qs, field)


# ───────────────────────── Schemes & Discounts ─────────────────────────

def _scheme_row(s):
    on = (f'Product: {s.product.sku} {s.product.product_name}' if s.product_id else f'Company: {s.company.name}' if s.company_id
          else f'Category: {s.category.name}' if s.category_id else 'All products')
    if s.kind == 'bonus':
        offer = f'{s.buy_qty} + {s.free_qty} free'
    elif s.kind == 'discount':
        offer = f'{_pct(s.disc_pct)}% off' + (f' from {s.min_qty} pcs' if s.min_qty else '')
    else:
        offer = f'{_pct(s.disc_pct)}% off a bill of {s.min_amount:,.0f} or more'
    return {'id': s.id, 'name': s.name, 'kind': s.kind, 'on': on, 'offer': offer,
            'product': str(s.product_id) if s.product_id else None, 'product_name': s.product.product_name if s.product_id else '',
            'product_code': s.product.sku if s.product_id else '',
            'company': str(s.company_id) if s.company_id else None, 'company_name': s.company.name if s.company_id else '',
            'category': str(s.category_id) if s.category_id else None, 'category_name': s.category.name if s.category_id else '',
            'customer_class': s.customer_class, 'buy_qty': s.buy_qty, 'free_qty': s.free_qty, 'disc_pct': f'{_pct(s.disc_pct)}',
            'min_qty': s.min_qty, 'min_amount': f'{s.min_amount:.0f}',
            'date_from': s.date_from, 'date_to': s.date_to, 'active': s.active}


class TradeSchemeViewSet(viewsets.ViewSet):
    permission_classes = [permissions.IsAdminUser]

    def _qs(self):
        return scope_to_tenant(self.request.user, TradeScheme.objects.all(), 'tenant').select_related('product', 'company', 'category')

    def list(self, request):
        return Response([_scheme_row(s) for s in self._qs()])

    def _fields(self, d):
        from modules.company.models import Company
        from modules.products.models import Category, Product
        u = self.request.user
        kind = d.get('kind')
        if kind not in ('bonus', 'discount', 'slab'):
            return None, 'Select the scheme type.'
        f = {'kind': kind, 'name': _clean(d.get('name'), 120), 'customer_class': _clean(d.get('customer_class'), 40),
             'active': str(d.get('active', True)).lower() not in ('false', '0', 'no'),
             'product': None, 'company': None, 'category': None,
             'buy_qty': 0, 'free_qty': 0, 'disc_pct': Z, 'min_qty': 0, 'min_amount': Z}
        f['date_from'], f['date_to'] = _date(d.get('date_from')), _date(d.get('date_to'))
        if f['date_from'] and f['date_to'] and f['date_to'] < f['date_from']:
            return None, 'Date To is before Date From.'
        if kind != 'slab':
            if d.get('product'):
                f['product'] = scope_to_tenant(u, Product.objects.filter(pk=d['product']), 'tenant').first()
                if not f['product']:
                    return None, 'Product not found.'
            elif d.get('company'):
                f['company'] = scope_to_tenant(u, Company.objects.filter(pk=d['company']), 'tenant').first()
                if not f['company']:
                    return None, 'Company not found.'
            elif d.get('category'):
                f['category'] = Category.objects.filter(pk=d['category']).first()
                if not f['category']:
                    return None, 'Category not found.'
        try:
            if kind == 'bonus':
                f['buy_qty'], f['free_qty'] = int(d.get('buy_qty') or 0), int(d.get('free_qty') or 0)
                if f['buy_qty'] < 1 or f['free_qty'] < 1:
                    return None, 'Enter Buy and Free quantities (e.g. 12 and 1).'
            else:
                f['disc_pct'] = _d(d.get('disc_pct'))
                if not (Z < f['disc_pct'] < 100):
                    return None, 'Enter the discount % (more than 0, less than 100).'
                if kind == 'discount':
                    f['min_qty'] = int(d.get('min_qty') or 0)
                else:
                    f['min_amount'] = _d(d.get('min_amount'))
                    if f['min_amount'] <= 0:
                        return None, 'Enter the bill amount the slab starts from.'
        except (TypeError, ValueError):
            return None, 'Quantities must be whole numbers.'
        return f, None

    def create(self, request):
        f, err = self._fields(request.data)
        if err:
            return _bad(err)
        s = TradeScheme.objects.create(tenant_id=tenant_id_for(request.user), **f)
        return Response(_scheme_row(s), status=status.HTTP_201_CREATED)

    def partial_update(self, request, pk=None):
        s = self._qs().filter(pk=pk).first()
        if not s:
            return Response({'detail': 'Scheme not found.'}, status=404)
        f, err = self._fields(request.data)
        if err:
            return _bad(err)
        for k, v in f.items():
            setattr(s, k, v)
        s.save()
        return Response(_scheme_row(s))

    def destroy(self, request, pk=None):
        s = self._qs().filter(pk=pk).first()
        if not s:
            return Response({'detail': 'Scheme not found.'}, status=404)
        s.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)

    @action(detail=False, methods=['get'])
    def for_invoice(self, request):
        """The schemes running today for this customer (?customer = Customer id):
        the Sale Invoice matches them to each product it adds."""
        from modules.company.models import LedgerAccount
        on = _date(request.query_params.get('date'), datetime.date.today()) or datetime.date.today()
        cls = ''
        if request.query_params.get('customer'):
            acc = scope_to_tenant(request.user, LedgerAccount.objects.filter(customer_id=request.query_params['customer']), 'tenant').first()
            cls = (acc.customer_class if acc else '') or ''
        qs = self._qs().filter(active=True).filter(Q(date_from__isnull=True) | Q(date_from__lte=on)).filter(Q(date_to__isnull=True) | Q(date_to__gte=on))
        qs = qs.filter(Q(customer_class='') | Q(customer_class__iexact=cls)) if cls else qs.filter(customer_class='')
        return Response({'customer_class': cls, 'schemes': [_scheme_row(s) for s in qs]})


# ───────────────────────── Quotations ─────────────────────────

def _quote_row(q, items=False):
    out = {'id': q.id, 'quote_no': q.quote_no, 'date': q.date, 'customer': q.customer_id, 'customer_name': q.customer_name,
           'staff': q.staff_id, 'staff_name': q.staff.name if q.staff_id else '', 'total': f'{q.total:.2f}', 'detail': q.detail,
           'status': q.status, 'billed_as': q.billed_as, 'lines': len(q.items or [])}
    if items:
        out['items'] = q.items
    return out


class TradeQuotationViewSet(viewsets.ViewSet):
    permission_classes = [permissions.IsAdminUser]

    def _qs(self):
        return scope_to_tenant(self.request.user, TradeQuotation.objects.all(), 'tenant').select_related('staff')

    @staticmethod
    def next_no(date=None):
        prefix = f"Q{(date or datetime.date.today()).strftime('%y')}"
        last = TradeQuotation.objects.filter(quote_no__startswith=prefix).aggregate(m=Max('quote_no'))['m']
        n = int(last[3:]) if last and last[3:].isdigit() else 0
        return f'{prefix}{n + 1:05d}'

    @action(detail=False, methods=['get'])
    def next_quote_no(self, request):
        return Response({'quote_no': self.next_no()})

    def list(self, request):
        q = request.query_params
        qs = self._qs()
        if q.get('status'):
            qs = qs.filter(status=q['status'])
        if q.get('customer'):
            qs = qs.filter(customer_id=q['customer'])
        return Response([_quote_row(x) for x in qs[:500]])

    def retrieve(self, request, pk=None):
        x = self._qs().filter(pk=pk).first()
        if not x:
            return Response({'detail': 'Quotation not found.'}, status=404)
        return Response(_quote_row(x, items=True))

    def create(self, request):
        from modules.customer.models import Customer
        d = request.data
        items = d.get('items') or []
        if not isinstance(items, list) or not items:
            return _bad('Add products to the quotation first.')
        clean = []
        for it in items[:300]:
            if not isinstance(it, dict) or not it.get('code'):
                return _bad('A quotation line has no product.')
            clean.append({k: it.get(k) for k in ('productId', 'code', 'name', 'company', 'qty', 'bonus', 'tp', 'retail',
                                                  'discPct', 'shelfPct', 'unit', 'carton')})
        total = Z
        for it in clean:
            gross = _d(it['tp']) * _d(it['qty'])
            total += gross - gross * (_d(it['discPct']) + _d(it['shelfPct'])) / 100
        cust = scope_to_tenant(request.user, Customer.objects.filter(pk=d.get('customer')), 'tenant').first() if d.get('customer') else None
        staff = scope_to_tenant(request.user, SalesStaff.objects.filter(pk=d.get('staff')), 'tenant').first() if d.get('staff') else None
        name = _clean(d.get('customer_name'), 150) or (f'{cust.first_name or ""} {cust.last_name or ""}'.strip() if cust else '')
        with transaction.atomic():
            x = TradeQuotation.objects.create(
                quote_no=self.next_no(), date=_date(d.get('date'), datetime.date.today()) or datetime.date.today(),
                customer=cust, customer_name=name, staff=staff, items=clean, total=total.quantize(Decimal('0.01')),
                detail=_clean(d.get('detail'), 255), created_by=request.user, tenant_id=tenant_id_for(request.user))
        return Response(_quote_row(x), status=status.HTTP_201_CREATED)

    @action(detail=True, methods=['post'])
    def billed(self, request, pk=None):
        """Mark a quotation as made into a bill (from the Sale Invoice)."""
        x = self._qs().filter(pk=pk).first()
        if not x:
            return Response({'detail': 'Quotation not found.'}, status=404)
        x.status = 'billed'
        x.billed_as = _clean(request.data.get('invoices'), 120)
        x.save(update_fields=['status', 'billed_as'])
        return Response(_quote_row(x))

    def destroy(self, request, pk=None):
        x = self._qs().filter(pk=pk).first()
        if not x:
            return Response({'detail': 'Quotation not found.'}, status=404)
        x.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


# ───────────────────────── Day Close (cash count by notes) ─────────────────────────

def _cash_moves(user, d1, d2):
    """(cash in, cash out) between d1 and d2 (both inclusive) — the same entries as the Daily Cash Flow."""
    from .trade_reports import _ledger
    tin = tout = Z
    for d, no, acc, det, dr, cr, st in _ledger(_Scope(user), upto=d2, since=d1):
        if acc.acc_id == CASH_ACC and d >= d1:
            tin += dr; tout += cr
    return tin, tout


def _book_cash(user, upto):
    from .trade_reports import _ledger
    return sum((dr - cr for d, no, acc, det, dr, cr, st in _ledger(_Scope(user), upto=upto) if acc.acc_id == CASH_ACC), Z)


def _day_figures(user, day):
    """Morning cash (the last Day Close's counted cash carried on, else the books),
    today's cash in and out, and the cash that should be in hand."""
    qs = scope_to_tenant(user, TradeDayClose.objects.filter(date__lt=day), 'tenant')
    last = qs.order_by('-date').first()
    if last:
        gap_in, gap_out = _cash_moves(user, last.date + datetime.timedelta(days=1), day - datetime.timedelta(days=1)) \
            if last.date + datetime.timedelta(days=1) <= day - datetime.timedelta(days=1) else (Z, Z)
        opening, source = last.counted + gap_in - gap_out, f'cash counted at the Day Close of {last.date:%d-%m-%Y}'
    else:
        opening, source = _book_cash(user, day - datetime.timedelta(days=1)), 'the books (no Day Close before)'
    tin, tout = _cash_moves(user, day, day)
    return {'date': day, 'opening': opening, 'opening_from': source, 'first': last is None,
            'cash_in': tin, 'cash_out': tout, 'expected': opening + tin - tout}


def _close_row(c):
    return {'id': c.id, 'date': c.date, 'opening': f'{c.opening:.2f}', 'cash_in': f'{c.cash_in:.2f}', 'cash_out': f'{c.cash_out:.2f}',
            'expected': f'{c.expected:.2f}', 'counted': f'{c.counted:.2f}', 'difference': f'{c.difference:.2f}', 'notes': c.notes,
            'voucher_no': c.voucher.voucher_no if c.voucher_id else '', 'detail': c.detail,
            'by': (c.created_by.get_full_name() or c.created_by.username) if c.created_by_id else ''}


class TradeDayCloseViewSet(viewsets.ViewSet):
    permission_classes = [permissions.IsAdminUser]

    def _qs(self):
        return scope_to_tenant(self.request.user, TradeDayClose.objects.all(), 'tenant').select_related('voucher', 'created_by')

    def list(self, request):
        return Response([_close_row(c) for c in self._qs()[:400]])

    @action(detail=False, methods=['get'])
    def figures(self, request):
        day = _date(request.query_params.get('date'), datetime.date.today())
        if not day:
            return _bad('Invalid date.')
        done = self._qs().filter(date=day).first()
        f = _day_figures(request.user, day)
        return Response({**{k: (f'{v:.2f}' if isinstance(v, Decimal) else v) for k, v in f.items()},
                         'closed': _close_row(done) if done else None})

    def create(self, request):
        from modules.company.models import LedgerAccount
        from .vouchers import VoucherViewSet
        d = request.data
        day = _date(d.get('date'), datetime.date.today())
        if not day or day > datetime.date.today():
            return _bad('Pick today or a past day.')
        if self._qs().filter(date=day).exists():
            return _bad(f'The day {day:%d-%m-%Y} is already closed.')
        notes = {}
        counted = Z
        for k in NOTES:
            n = int(_d((d.get('notes') or {}).get(k)))
            if n < 0:
                return _bad('Note counts cannot be negative.')
            if n:
                notes[k] = n
                counted += Decimal(k) * n
        coins = _d((d.get('notes') or {}).get('coins')).quantize(Decimal('0.01'))
        if coins < 0:
            return _bad('Coins cannot be negative.')
        if coins:
            notes['coins'] = str(coins)
            counted += coins
        f = _day_figures(request.user, day)
        opening = f['opening']
        if f['first'] and d.get('opening') not in (None, ''):   # the first close: the morning cash as counted
            opening = _d(d.get('opening'))
        expected = opening + f['cash_in'] - f['cash_out']
        diff = counted - expected
        post = str(d.get('post_difference', '')).lower() in ('1', 'true', 'yes') and diff != 0
        with transaction.atomic():
            v = None
            if post:
                accounts = scope_to_tenant(request.user, LedgerAccount.objects.all(), 'tenant')
                cash, se = accounts.filter(acc_id=CASH_ACC).first(), accounts.filter(acc_id=CASH_SHORT_EXCESS_ACC).first()
                if not cash or not se:
                    return _bad('The Cash (12040001) or Cash Short/Excess (58010002) account is missing.')
                amt = abs(diff)
                dr, cr = (cash, se) if diff > 0 else (se, cash)
                v = Voucher.objects.create(voucher_no=VoucherViewSet.next_no(day), vtype='cash_access' if diff > 0 else 'cash_short',
                                           date=day, detail=f'Day Close {day:%d-%m-%Y}: cash {"excess" if diff > 0 else "short"}',
                                           total=amt, created_by=request.user, tenant_id=tenant_id_for(request.user) or cash.tenant_id)
                VoucherLine.objects.create(voucher=v, line=1, account=dr, debit=amt, detail=v.detail)
                VoucherLine.objects.create(voucher=v, line=2, account=cr, credit=amt, detail=v.detail)
            c = TradeDayClose.objects.create(date=day, opening=opening, cash_in=f['cash_in'], cash_out=f['cash_out'], expected=expected,
                                             counted=counted, notes=notes, difference=diff, voucher=v, detail=_clean(d.get('detail'), 255),
                                             created_by=request.user, tenant_id=tenant_id_for(request.user))
        return Response(_close_row(c), status=status.HTTP_201_CREATED)

    def destroy(self, request, pk=None):
        """Re-open a day: only the latest close, and its short / excess voucher goes with it."""
        c = self._qs().filter(pk=pk).first()
        if not c:
            return Response({'detail': 'Day Close not found.'}, status=404)
        if self._qs().filter(date__gt=c.date).exists():
            return _bad('Only the latest Day Close can be re-opened.')
        with transaction.atomic():
            if c.voucher_id:
                c.voucher.delete()
            c.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


# ───────────────────────── Customer / Supplier Adjustment ─────────────────────────

ADJ_NAME = 'Balance Adjustment'


def _adjust_account(user, sample):
    """The 'Balance Adjustment' account (beside Cash Short/Excess), made on first use."""
    from modules.company.models import LedgerAccount
    from modules.company.views import LedgerAccountViewSet
    accs = scope_to_tenant(user, LedgerAccount.objects.all(), 'tenant')
    acc = accs.filter(name__iexact=ADJ_NAME).first()
    if acc:
        return acc
    se = accs.filter(acc_id=CASH_SHORT_EXCESS_ACC).select_related('group').first()
    if not se:
        return None
    return LedgerAccount.objects.create(acc_id=LedgerAccountViewSet._next_acc_id(se.group, accs), name=ADJ_NAME, group=se.group,
                                        status='active', tenant_id=se.tenant_id or tenant_id_for(user))


class TradeAdjustmentViewSet(viewsets.ViewSet):
    """Raise or lower a customer's / supplier's balance (a correction, a discount
    after the bill, a rounding) against the Balance Adjustment account."""
    permission_classes = [permissions.IsAdminUser]

    def list(self, request):
        qs = scope_to_tenant(request.user, Voucher.objects.filter(vtype='adjustment'), 'tenant')
        lines = (VoucherLine.objects.filter(voucher__in=qs).exclude(account__name__iexact=ADJ_NAME)
                 .select_related('voucher', 'account').order_by('-voucher__date', '-voucher_id')[:1000])
        return Response([{'voucher_no': l.voucher.voucher_no, 'date': l.voucher.date, 'acc_id': l.account.acc_id, 'account': l.account.name,
                          'kind': 'Customer' if l.account.customer_id else 'Supplier' if l.account.supplier_id else 'Other',
                          'debit': f'{l.debit:.2f}', 'credit': f'{l.credit:.2f}', 'detail': l.detail or l.voucher.detail} for l in lines])

    def create(self, request):
        from modules.company.models import LedgerAccount
        from .vouchers import VoucherViewSet, account_balance
        d = request.data
        acc = scope_to_tenant(request.user, LedgerAccount.objects.all(), 'tenant').filter(pk=d.get('account')).first()
        if not acc or not (acc.customer_id or acc.supplier_id):
            return _bad('Pick a customer or a supplier account.')
        amt = _d(d.get('amount')).quantize(Decimal('0.01'))
        if amt <= 0:
            return _bad('Enter the amount.')
        way = d.get('direction')
        if way not in ('increase', 'decrease'):
            return _bad('Choose whether the balance goes up or down.')
        reason = _clean(d.get('reason'), 200)
        if not reason:
            return _bad('Write the reason for the adjustment.')
        day = _date(d.get('date'), datetime.date.today())
        if not day:
            return _bad('Invalid date.')
        adj = _adjust_account(request.user, acc)
        if not adj:
            return _bad('The Cash Short/Excess account (58010002) is missing, so the adjustment account cannot be made.')
        # Customer: owes more = Dr customer; supplier: we owe more = Cr supplier.
        party_dr = (way == 'increase') == bool(acc.customer_id)
        with transaction.atomic():
            v = Voucher.objects.create(voucher_no=VoucherViewSet.next_no(day), vtype='adjustment', date=day,
                                       detail=f'Adjustment: {reason}', total=amt, created_by=request.user,
                                       tenant_id=tenant_id_for(request.user) or acc.tenant_id)
            un = (-amt if party_dr else amt) if acc.customer_id else (amt if party_dr else -amt)
            VoucherLine.objects.create(voucher=v, line=1, account=acc, debit=amt if party_dr else Z, credit=Z if party_dr else amt,
                                       detail=reason, unallocated=un)
            VoucherLine.objects.create(voucher=v, line=2, account=adj, debit=Z if party_dr else amt, credit=amt if party_dr else Z, detail=reason)
        return Response({'voucher_no': v.voucher_no, 'balance': f'{account_balance(acc, request.user):.2f}'}, status=status.HTTP_201_CREATED)


# ───────────────────────── Salesman Targets & Salary ─────────────────────────

def _month(v):
    d = _date(f'{str(v)[:7]}-01') if v else None
    return d or datetime.date.today().replace(day=1)


class TradeTargetViewSet(viewsets.ViewSet):
    """One month's targets with each salesman's basic salary and commission %."""
    permission_classes = [permissions.IsAdminUser]

    def list(self, request):
        m = _month(request.query_params.get('month'))
        staff = scope_to_tenant(request.user, SalesStaff.objects.all(), 'tenant').order_by('legacy_id', 'id')
        t = {x.staff_id: x.target for x in TradeSalesTarget.objects.filter(staff__in=staff, month=m)}
        return Response({'month': m, 'rows': [
            {'staff': s.id, 'name': s.name, 'status': s.status, 'target': f'{t[s.id]:.0f}' if s.id in t else '',
             'basic_salary': f'{s.basic_salary:.0f}' if s.basic_salary else '', 'commission_pct': f'{_pct(s.commission_pct)}' if s.commission_pct else ''}
            for s in staff if s.status == 'active' or s.id in t]})

    def create(self, request):
        m = _month(request.data.get('month'))
        staff = {s.id: s for s in scope_to_tenant(request.user, SalesStaff.objects.all(), 'tenant')}
        rows = request.data.get('rows') or []
        with transaction.atomic():
            for r in rows:
                s = staff.get(int(r.get('staff') or 0))
                if not s:
                    continue
                tgt, sal, com = _d(r.get('target')), _d(r.get('basic_salary')), _d(r.get('commission_pct'))
                if tgt < 0 or sal < 0 or not (Z <= com < 100):
                    return _bad(f'{s.name}: check the figures (no negatives; commission under 100%).')
                if tgt > 0:
                    TradeSalesTarget.objects.update_or_create(staff=s, month=m, defaults={'target': tgt, 'tenant_id': s.tenant_id})
                else:
                    TradeSalesTarget.objects.filter(staff=s, month=m).delete()
                s.basic_salary, s.commission_pct = sal or None, com or None
                s.save(update_fields=['basic_salary', 'commission_pct'])
        return Response({'saved': len(rows), 'month': m})


# ───────────────────────── Delivery (who took the goods, delivered / returned) ─────────────────────────

def _delivery_rows(user, orders):
    """Each bill with its delivery boy, shop and what came back on Sale Returns."""
    from modules.company.models import LedgerAccount
    from .models import OrderItem, TradeSaleReturn, TradeSaleReturnItem
    orders = list(orders)
    ids = [o.id for o in orders]
    accs = {a.customer_id: a for a in scope_to_tenant(user, LedgerAccount.objects.filter(customer__isnull=False), 'tenant').select_related('area')}
    pcs = {}
    for oid, q, b in OrderItem.objects.filter(order_id__in=ids).values_list('order_id', 'quantity', 'bonus_quantity'):
        pcs[oid] = pcs.get(oid, 0) + (q or 0) + (b or 0)
    back = {}
    for r in TradeSaleReturn.objects.filter(order_id__in=ids).exclude(kind='legacy'):
        x = back.setdefault(r.order_id, [Z, 0, []])
        x[0] += r.net_amount or Z
        x[2].append(r.return_no)
    for oid, q, b in TradeSaleReturnItem.objects.filter(sale_return__order_id__in=ids).exclude(sale_return__kind='legacy') \
            .values_list('sale_return__order_id', 'quantity', 'bonus_quantity'):
        back.setdefault(oid, [Z, 0, []])[1] += (q or 0) + (b or 0)
    out = []
    for o in orders:
        a = accs.get(o.customer_id)
        ret = back.get(o.id, [Z, 0, []])
        sent = pcs.get(o.id, 0)
        if ret[1] and ret[1] >= sent:
            state = 'Returned'
        elif ret[1]:
            state = 'Part returned'
        elif o.delivery_status == 'delivered':
            state = 'Delivered'
        elif o.delivery_status == 'not_delivered':
            state = 'Not delivered'
        else:
            state = 'Sent'
        out.append({'id': str(o.id), 'invoice': o.tracking_id, 'date': o.sale_date or o.created_at.date(),
                    'acc_id': a.acc_id if a else '', 'shop': a.name if a else o.customer_name,
                    'area': a.area.name if (a and a.area_id) else '', 'pcs': sent, 'amount': f'{o.total_amount or 0:.2f}',
                    'staff': o.delivery_staff_id, 'boy': o.delivery_staff.name if o.delivery_staff_id else '',
                    'saleman': o.staff.name if o.staff_id else '', 'status': o.delivery_status, 'state': state,
                    'ret_pcs': ret[1], 'ret_amount': f'{ret[0]:.2f}', 'returns': ', '.join(ret[2])})
    return out


class TradeDeliveryViewSet(viewsets.ViewSet):
    """Bills by delivery boy and day: set the boy, mark delivered / not delivered."""
    permission_classes = [permissions.IsAdminUser]

    def _orders(self):
        from .models import Order
        return scope_to_tenant(self.request.user, Order.objects.filter(tracking_id__startswith='S')
                               .exclude(status__in=['CANCELLED', 'REJECTED']), 'tenant')

    def list(self, request):
        q = request.query_params
        d1 = _date(q.get('date_from'), datetime.date.today())
        d2 = _date(q.get('date_to'), d1)
        if not d1 or not d2:
            return _bad('Invalid date.')
        qs = self._orders().filter(Q(sale_date__gte=d1) | Q(sale_date__isnull=True, created_at__date__gte=d1)) \
            .filter(Q(sale_date__lte=d2) | Q(sale_date__isnull=True, created_at__date__lte=d2))
        if q.get('staff') == 'none':
            qs = qs.filter(delivery_staff__isnull=True)
        elif q.get('staff'):
            qs = qs.filter(delivery_staff_id=q['staff'])
        qs = qs.select_related('delivery_staff', 'staff').order_by('sale_date', 'created_at')[:1500]
        return Response(_delivery_rows(request.user, qs))

    def _pick(self, request):
        ids = request.data.get('orders') or []
        if not isinstance(ids, list) or not ids:
            return None
        return self._orders().filter(pk__in=[str(i) for i in ids[:1000]])

    @action(detail=False, methods=['post'])
    def assign(self, request):
        qs = self._pick(request)
        if qs is None:
            return _bad('Tick the bills first.')
        boy = None
        if request.data.get('staff'):
            boy = scope_to_tenant(request.user, SalesStaff.objects.filter(pk=request.data['staff']), 'tenant').first()
            if not boy:
                return _bad('Delivery boy not found.')
        n = qs.update(delivery_staff=boy)
        return Response({'updated': n})

    @action(detail=False, methods=['post'])
    def mark(self, request):
        from django.utils import timezone
        qs = self._pick(request)
        if qs is None:
            return _bad('Tick the bills first.')
        st = request.data.get('status') or ''
        if st not in ('', 'delivered', 'not_delivered'):
            return _bad('Unknown status.')
        n = qs.update(delivery_status=st, delivery_marked_at=timezone.now() if st else None)
        return Response({'updated': n})


# ───────────────────────── Attendance ─────────────────────────

class TradeAttendanceViewSet(viewsets.ViewSet):
    """A month of attendance: every staff member × every day (P / A / L / H)."""
    permission_classes = [permissions.IsAdminUser]

    def list(self, request):
        import calendar
        from .models import TradeAttendance
        m = _month(request.query_params.get('month'))
        days = calendar.monthrange(m.year, m.month)[1]
        staff = scope_to_tenant(request.user, SalesStaff.objects.all(), 'tenant').order_by('legacy_id', 'id')
        marks = {}
        for a in scope_to_tenant(request.user, TradeAttendance.objects.filter(date__year=m.year, date__month=m.month), 'tenant'):
            marks.setdefault(str(a.staff_id), {})[str(a.date.day)] = a.status
        return Response({'month': m, 'days': days,
                         'staff': [{'id': s.id, 'name': s.name, 'status': s.status,
                                    'basic_salary': f'{s.basic_salary:.0f}' if s.basic_salary else ''} for s in staff],
                         'marks': marks})

    def create(self, request):
        """{date, rows: [{staff, status}]} — status '' clears that day."""
        from .models import TradeAttendance
        day = _date(request.data.get('date'))
        if not day:
            return _bad('Pick the date.')
        if day > datetime.date.today():
            return _bad('Attendance cannot be marked for a future day.')
        staff = {s.id: s for s in scope_to_tenant(request.user, SalesStaff.objects.all(), 'tenant')}
        n = 0
        with transaction.atomic():
            for r in request.data.get('rows') or []:
                try:
                    sid = int(r.get('staff'))
                except (TypeError, ValueError, AttributeError):
                    continue
                if sid not in staff:
                    continue
                st = str(r.get('status') or '').upper()[:1]
                if st not in ('', 'P', 'A', 'L', 'H'):
                    return _bad('Status must be P, A, L or H.')
                if not st:
                    TradeAttendance.objects.filter(staff_id=sid, date=day).delete()
                else:
                    TradeAttendance.objects.update_or_create(staff_id=sid, date=day, defaults={
                        'status': st, 'note': _clean(r.get('note'), 120), 'marked_by': request.user,
                        'tenant_id': tenant_id_for(request.user) or staff[sid].tenant_id})
                n += 1
        return Response({'saved': n})
