"""Offline working for office PCs (Skardu / Gilgit load-shedding).

A PC is set up once while online (register/). It gets a code such as SKD1; every
sale invoice / receipt it makes offline is numbered from its own series —
S26-SKD1-00045, V26-SKD1-00012 — so no two PCs (and neither office) can ever
make the same number, and none can clash with the online S26000913 / V26001723.

When the internet is back the PC sends each entry to sync/ once. client_ref
makes a resend harmless: the second time the first result is returned. The
entry is replayed through the same views the screens use (same checks, same
accounting), with its own numbers, inside one transaction — all of it is saved
or none. A stock shortfall does not refuse it (the goods have already left);
it is noted. If the server cannot save it, it is kept as a problem for the
office (problems/), never lost."""
import datetime
import re
import uuid
from decimal import Decimal

from django.db import transaction
from django.db.models import Max
from django.urls import resolve
from django.utils import timezone
from rest_framework import status
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import AllowAny, IsAdminUser
from rest_framework.response import Response
from rest_framework.test import APIRequestFactory, force_authenticate

from core.scoping import scope_to_tenant, tenant_id_for
from .models import OfflineDevice, OfflineEntry
from .offline_ctx import offline
from .trade_perms import allowed

OFFICE_NAMES = dict(OfflineDevice.OFFICES)
KIND_PERM = {'sale': 'sale.save', 'receipt': 'receipt_voucher.save', 'payment': 'payment_voucher.save', 'purchase': 'purchase.save'}
NO_RX = {'sale': r'^S(\d\d)-{code}-(\d{{5}})$', 'receipt': r'^V(\d\d)-{code}-(\d{{5}})$',
         'payment': r'^V(\d\d)-{code}-(\d{{5}})$', 'purchase': r'^P(\d\d)-{code}-(\d{{5}})$'}
# Number series of a PC: receipts and payments share the voucher series (V…), as online.
SERIES = {'sale': ['sale'], 'receipt': ['receipt', 'payment'], 'purchase': ['purchase']}


def _tenant(user):
    return tenant_id_for(user) or user.pk


def _dev_out(d, with_counts=False):
    out = {'id': d.id, 'code': d.code, 'office': d.office, 'office_name': OFFICE_NAMES.get(d.office, d.office),
           'name': d.name, 'active': d.active, 'registered_at': d.registered_at,
           'last_seen': d.last_seen, 'registered_by': getattr(d.registered_by, 'username', '') if d.registered_by_id else ''}
    if with_counts:
        qs = d.entries.all()
        out.update(saved=qs.filter(status='done').count(), problems=qs.filter(status='problem').count())
    return out


def _last_seqs(device):
    """Highest sequence each series of this PC has used, from what reached the server."""
    out = {}
    for series, kinds in SERIES.items():
        out[series] = device.entries.filter(kind__in=kinds).aggregate(m=Max('seq_max'))['m'] or 0
    return out


@api_view(['GET'])
@permission_classes([AllowAny])
def ping(request):
    """The PC's "is the server reachable?" check (no login needed, no data)."""
    return Response({'ok': True})


@api_view(['POST'])
@permission_classes([IsAdminUser])
def register(request):
    """Set up this PC for offline work. Body: {office: 'SKD'|'GLT', name}. Always a new code."""
    if not (allowed(request.user, 'sale.save') or allowed(request.user, 'receipt_voucher.save')):
        return Response({'detail': 'Only a user who can save Sale Invoices or Receipts can set up a PC.'}, status=403)
    office = str(request.data.get('office') or '').upper()
    if office not in OFFICE_NAMES:
        return Response({'detail': 'Choose the office: Skardu or Gilgit.'}, status=400)
    name = str(request.data.get('name') or '').strip()[:80]
    with transaction.atomic():
        used = set(OfflineDevice.objects.select_for_update().filter(office=office).values_list('code', flat=True))
        n = 1
        while f'{office}{n}' in used:
            n += 1
        d = OfflineDevice.objects.create(code=f'{office}{n}', office=office, name=name, registered_by=request.user,
                                         last_seen=timezone.now(), tenant_id=_tenant(request.user))
    return Response(dict(_dev_out(d), seqs={'sale': 0, 'receipt': 0, 'purchase': 0}), status=201)


def _device(request, code):
    return scope_to_tenant(request.user, OfflineDevice.objects.filter(code=code), 'tenant').first()


@api_view(['GET'])
@permission_classes([IsAdminUser])
def device_info(request, code):
    """This PC's state: still active? and the highest numbers the server has from it."""
    d = _device(request, code)
    if not d:
        return Response({'detail': 'This PC is not set up for offline work (unknown code).'}, status=404)
    OfflineDevice.objects.filter(pk=d.pk).update(last_seen=timezone.now())
    return Response(dict(_dev_out(d), seqs=_last_seqs(d)))


@api_view(['GET'])
@permission_classes([IsAdminUser])
def devices(request):
    qs = scope_to_tenant(request.user, OfflineDevice.objects.select_related('registered_by'), 'tenant')
    return Response([_dev_out(d, True) for d in qs])


@api_view(['POST'])
@permission_classes([IsAdminUser])
def device_retire(request, pk):
    """Stop a PC (lost, replaced, browser data cleared). Its numbers are never reused."""
    from .trade_perms import is_owner
    if not is_owner(request.user):
        return Response({'detail': 'Only the main admin can stop a PC.'}, status=403)
    d = scope_to_tenant(request.user, OfflineDevice.objects.filter(pk=pk), 'tenant').first()
    if not d:
        return Response({'detail': 'Not found.'}, status=404)
    d.active = False
    d.save(update_fields=['active'])
    return Response(_dev_out(d, True))


# ───────────────────────── data for working offline ─────────────────────────

@api_view(['GET'])
@permission_classes([IsAdminUser])
def snapshot(request):
    """What a PC needs to make bills offline: every active product (with its
    in-stock batches and rates, as the Sale Invoice's product lookup returns
    them) and every customer's balance."""
    from modules.products.models import Product, ProductBatch
    from .trade_dues import customer_dues
    from modules.company.models import LedgerAccount
    user = request.user
    prods = list(scope_to_tenant(user, Product.objects.filter(status='ACTIVE'), 'tenant')
                 .select_related('stock__product__company', 'category').order_by('product_name'))
    batches = {}
    for b in ProductBatch.objects.filter(product__in=prods, quantity__gt=0).order_by('expiry_date'):
        batches.setdefault(b.product_id, []).append({
            'id': str(b.id), 'expiry_date': b.expiry_date, 'quantity': b.quantity,
            'cost_price': b.cost_price, 'selling_price': b.selling_price, 'retail_price': b.retail_price,
        })
    products = []
    for p in prods:
        stock = getattr(p, 'stock', None)
        sp = getattr(stock, 'product', None)
        products.append({
            'id': str(p.id), 'code': p.sku or '', 'barcode': p.barcode or '', 'name': p.product_name,
            'company': sp.company.name if (sp and sp.company_id) else '',
            'company_id': str(sp.company_id) if (sp and sp.company_id) else '',
            'packing': max(1, int(getattr(stock, 'items_per_carton', None) or 1)),
            'carton': p.carton_qty or 0, 'expiry_apply': p.expiry_apply,
            'category': p.category.name if p.category_id else '',
            'stock': int(p.total_quantity or 0),
            'cost_price': p.cost_price or 0, 'selling_price': p.selling_price or 0,
            'retail_price': p.original_price or 0,
            'batches': batches.get(p.id, []),
        })
    dues = customer_dues(user)
    balances = {str(cid): float(v['balance']) for cid, v in dues.items()}
    # Customers as the printed invoice shows them (+ region, the district above the area).
    customers = {}
    for a in (scope_to_tenant(user, LedgerAccount.objects.filter(customer__isnull=False), 'tenant')
              .select_related('customer__area__parent__parent__parent')):
        c = a.customer
        district = c.area if c else None
        while district is not None and not str(district.code or '').upper().startswith('D'):
            district = district.parent
        skd = bool(district and 'skardu' in (district.name or '').lower())
        customers[str(a.customer_id)] = {
            'account': a.id, 'acc_id': (c.username[4:] if str(c.username).startswith('cust') else a.acc_id) or '',
            'contact': a.contact_person or '', 'credit_limit': float(a.credit_limit or 0),
            'name': f"{c.first_name or ''} {c.last_name or ''}".strip() or a.name,
            'address': (c.address or '').strip(), 'area': c.area.name if c.area_id else '', 'phone': c.phone or '',
            'region': 'SKD' if skd else 'GLT',
        }
    # Every other account (suppliers, cash, bank, expenses …): its balance as the
    # vouchers show it — [balance, 1 if supplier (positive = we owe them)].
    from .vouchers import account_balance
    accounts = {str(a.id): [float(account_balance(a, user)), 1 if a.supplier_id else 0]
                for a in scope_to_tenant(user, LedgerAccount.objects.filter(customer__isnull=True), 'tenant')}
    from .models import SalesStaff
    from .views import OrderViewSet
    staff = {str(x.id): {'name': x.name, 'cell': getattr(x, 'cell', '') or ''}
             for x in scope_to_tenant(user, SalesStaff.objects.all(), 'tenant')}
    profile = OrderViewSet._invoice_profile(tenant_id_for(user) or user.pk).as_dict()
    return Response({'at': timezone.now(), 'products': products, 'balances': balances, 'accounts': accounts, 'customers': customers,
                     'staff': staff, 'profile': profile})


# ───────────────────────── replaying an offline entry ─────────────────────────

class _Fail(Exception):
    def __init__(self, msg):
        super().__init__(msg)
        self.msg = msg


def _call(user, method, path, data):
    """Run one API view in-process for `user` (same view the screen calls)."""
    req = getattr(APIRequestFactory(), method.lower())(path, data, format='json')
    force_authenticate(req, user=user)
    m = resolve(path)
    resp = m.func(req, *m.args, **m.kwargs)
    if hasattr(resp, 'render'):
        resp.render()
    if resp.status_code >= 400:
        d = getattr(resp, 'data', None)
        msg = d if isinstance(d, str) else (d or {}).get('detail') if isinstance(d, dict) else None
        if not msg and isinstance(d, dict) and d:
            v = next(iter(d.values()))
            msg = v[0] if isinstance(v, list) and v else v
        if not msg and isinstance(d, list) and d:
            msg = d[0]
        raise _Fail(str(msg or f'Server refused it (HTTP {resp.status_code}).'))
    return resp.data


def _check_numbers(device, kind, numbers):
    rx = re.compile(NO_RX[kind].format(code=re.escape(device.code)))
    seqs = []
    for n in numbers:
        m = rx.match(str(n))
        if not m:
            raise _Fail(f'Number {n} does not belong to PC {device.code}.')
        seqs.append(int(m.group(2)))
    return max(seqs) if seqs else 0


def _replay_sale(user, p, ctx_numbers):
    """p = {bill: <trade_split body>, numbers: {company_id: no}, card: {receiver_card, date, staff}, made_at}"""
    bill = dict(p.get('bill') or {})
    bill['items'] = [dict(i, batch_id=_offline_batch(i.get('batch_id'))) for i in (bill.get('items') or [])]
    bill['allow_below_cost'] = True     # the user was warned on the PC; the bill is already given
    bill['allow_over_limit'] = True
    with offline(sale_numbers=ctx_numbers) as ctx:
        out = _call(user, 'POST', '/api/v1/sales/orders/trade_split/', bill)
        notes = list(ctx.notes)
    invs = out.get('invoices') or []
    # What the Sale Invoice screen does after saving, with the server's own split:
    # a part-payment in cash is recorded as an installment; a card payment is posted.
    card = p.get('card') or {}
    paid_at = p.get('made_at') or timezone.now().isoformat()
    for inv in invs:
        c, k, nt = Decimal(str(inv['cash'])), Decimal(str(inv['card'])), Decimal(str(inv['net']))
        if c > 0 and c + Decimal('0.001') < nt:
            _call(user, 'POST', '/api/v1/payments/installments/', {
                'source_type': 'order', 'source_id': str(inv['id']), 'amount': str(c), 'method': 'cash',
                'status': 'confirmed', 'direction': 'inbound', 'paid_at': paid_at, 'reference': inv['tracking_id']})
        if k > 0:
            if not card.get('receiver_card'):
                raise _Fail('Paid by card, but the Receiver Card is missing.')
            _call(user, 'POST', '/api/v1/sales/trade-cards/payments/', {
                'order': str(inv['id']), 'amount': str(k), 'receiver_card': card['receiver_card'],
                'date': card.get('date') or bill.get('sale_date'), 'staff': card.get('staff') or bill.get('staff'),
                'note': f"Sale {inv['tracking_id']}"})
    # Saved "now" — keep the time it was really made on the PC.
    return {'bill_ref': out.get('bill_ref', ''),
            'invoices': [{k: (str(v) if isinstance(v, Decimal) else v) for k, v in inv.items()} for inv in invs]}, notes


def _offline_batch(bid):
    """A batch bought on an offline PC is called offb-<purchase ref>-<line>; once that
    purchase is saved it is the real batch it created."""
    bid = str(bid or '')
    m = re.match(r'^offb-(.+)-(\d+)$', bid)
    if not m:
        return bid or None
    e = OfflineEntry.objects.filter(client_ref=m.group(1), status='done').first()
    real = ((e.result or {}).get('batch_map') or {}).get(m.group(2)) if e else None
    if not real:
        raise _Fail('Sold from stock bought offline, but that purchase is not saved yet — save (or retry) the purchase first, then retry this.')
    return real


def _replay_receipt(user, p, number):
    """Receipt or payment voucher (the body says which: vtype)."""
    with offline(voucher_no=number):
        out = _call(user, 'POST', '/api/v1/sales/vouchers/', dict(p.get('body') or {}))
    return {k: (str(v) if isinstance(v, Decimal) else v) for k, v in out.items()}, []


def _replay_purchase(user, p):
    """p = {body: <trade-purchases body>, numbers: {company_id: no}}"""
    body = dict(p.get('body') or {})
    with offline(purchase_numbers=p.get('numbers') or {}) as ctx:
        out = _call(user, 'POST', '/api/v1/sales/trade-purchases/', body)
        made = list(ctx.batches)
    # Which batch each line of the bill became (so sales made offline from it can find it).
    batch_map, used = {}, set()
    for i, ln in enumerate(body.get('lines') or []):
        units = int(_dec(ln.get('qty')) + _dec(ln.get('bonus')))
        exp = str(ln.get('expiry_date') or '')[:10]
        for k, (pid, e, u, bid) in enumerate(made):
            if k not in used and pid == str(ln.get('product')) and e[:10] == exp and u == units:
                used.add(k)
                batch_map[str(i)] = bid
                break
    res = {k: (str(v) if isinstance(v, Decimal) else v) for k, v in out.items() if k != 'purchases'}
    res['purchases'] = [{k: (str(v) if isinstance(v, Decimal) else v) for k, v in x.items()} for x in (out.get('purchases') or [])]
    res['batch_map'] = batch_map
    return res, []


def _dec(v):
    try:
        return Decimal(str(v if v not in (None, '') else 0))
    except Exception:
        return Decimal('0')


def _save(entry, user):
    """Try to save `entry` (status → done, or problem with the reason)."""
    p = entry.payload or {}
    try:
        with transaction.atomic():
            if entry.kind == 'sale':
                result, notes = _replay_sale(user, p, p.get('numbers') or {})
            elif entry.kind == 'purchase':
                result, notes = _replay_purchase(user, p)
            else:
                result, notes = _replay_receipt(user, p, (entry.numbers or [None])[0])
    except _Fail as e:
        entry.status, entry.problem = 'problem', e.msg
    except Exception as e:   # never lose an entry over an unexpected error
        entry.status, entry.problem = 'problem', f'Unexpected error: {e}'
    else:
        entry.status, entry.problem, entry.result, entry.notes = 'done', '', result, '\n'.join(notes)
    entry.done_by = user
    entry.save()
    return entry


def _entry_out(e):
    return {'id': e.id, 'client_ref': e.client_ref, 'device': e.device.code, 'office': e.device.get_office_display(),
            'kind': e.kind, 'numbers': e.numbers, 'status': e.status, 'problem': e.problem, 'notes': e.notes,
            'result': e.result, 'made_at': e.made_at, 'synced_at': e.synced_at, 'updated_at': e.updated_at,
            'made_by': getattr(e.made_by, 'username', '') if e.made_by_id else '',
            'summary': (e.payload or {}).get('summary', '')}


@api_view(['POST'])
@permission_classes([IsAdminUser])
def sync(request):
    """Send one offline entry. Body: {device, client_ref, kind, numbers, payload, made_at}.
    -> the entry: status 'done' (with the saved numbers) or 'problem' (kept on the
    server for the office to fix). Sending the same client_ref again returns it."""
    d = request.data
    ref = str(d.get('client_ref') or '').strip()[:40]
    kind = str(d.get('kind') or '')
    if not ref or kind not in KIND_PERM:
        return Response({'detail': 'Bad offline entry.'}, status=400)
    old = OfflineEntry.objects.filter(client_ref=ref).select_related('device').first()
    if old:
        return Response(_entry_out(old))
    device = _device(request, str(d.get('device') or ''))
    if not device:
        return Response({'detail': 'This PC is not set up for offline work (unknown code).'}, status=404)
    if not allowed(request.user, KIND_PERM[kind]):
        return Response({'detail': 'You do not have permission to save this entry.'}, status=403)
    numbers = [str(n) for n in (d.get('numbers') or [])]
    payload = d.get('payload') if isinstance(d.get('payload'), dict) else {}
    if d.get('made_at') and not payload.get('made_at'):
        payload['made_at'] = str(d.get('made_at'))
    try:
        made_at = datetime.datetime.fromisoformat(str(d.get('made_at')).replace('Z', '+00:00')) if d.get('made_at') else None
    except ValueError:
        made_at = None
    with transaction.atomic():
        # Two sends of the same entry at once: the row lock makes the second wait, then return the first.
        OfflineDevice.objects.select_for_update().filter(pk=device.pk).first()
        old = OfflineEntry.objects.filter(client_ref=ref).first()
        if old:
            return Response(_entry_out(old))
        entry = OfflineEntry(device=device, client_ref=ref, kind=kind, numbers=numbers, payload=payload,
                             made_at=made_at, made_by=request.user, tenant_id=device.tenant_id)
        try:
            entry.seq_max = _check_numbers(device, kind, numbers)
            if kind in ('sale', 'purchase') and sorted((payload.get('numbers') or {}).values()) != sorted(numbers):
                raise _Fail('The bill\'s numbers do not match.')
            if kind in ('receipt', 'payment'):
                vt = str((payload.get('body') or {}).get('vtype') or 'receipt')
                if vt != kind:
                    raise _Fail('The voucher type does not match.')
        except _Fail as e:
            entry.status, entry.problem = 'problem', e.msg
            entry.save()
        else:
            entry.save()
            _save(entry, request.user)
        OfflineDevice.objects.filter(pk=device.pk).update(last_seen=timezone.now())
    return Response(_entry_out(entry))


@api_view(['GET'])
@permission_classes([IsAdminUser])
def entries(request):
    """Offline entries on the server. ?status=problem|done|discarded, ?device=CODE."""
    qs = scope_to_tenant(request.user, OfflineEntry.objects.select_related('device', 'made_by'), 'tenant')
    if request.query_params.get('status'):
        qs = qs.filter(status=request.query_params['status'])
    if request.query_params.get('device'):
        qs = qs.filter(device__code=request.query_params['device'])
    return Response([_entry_out(e) for e in qs[:500]])


@api_view(['POST'])
@permission_classes([IsAdminUser])
def entry_retry(request, pk):
    """Try a problem entry again (after fixing the cause, e.g. re-adding a product).
    Body may carry an edited payload."""
    e = scope_to_tenant(request.user, OfflineEntry.objects.filter(pk=pk, status='problem'), 'tenant').select_related('device').first()
    if not e:
        return Response({'detail': 'Not found (or already saved).'}, status=404)
    if not allowed(request.user, KIND_PERM.get(e.kind, '')):
        return Response({'detail': 'You do not have permission to save this entry.'}, status=403)
    if isinstance(request.data.get('payload'), dict):
        e.payload = request.data['payload']
    with transaction.atomic():
        _save(e, request.user)
    return Response(_entry_out(e))


@api_view(['POST'])
@permission_classes([IsAdminUser])
def entry_discard(request, pk):
    """Give up on a problem entry (after entering it by hand). Its number stays used."""
    e = scope_to_tenant(request.user, OfflineEntry.objects.filter(pk=pk, status='problem'), 'tenant').select_related('device').first()
    if not e:
        return Response({'detail': 'Not found.'}, status=404)
    if not allowed(request.user, KIND_PERM.get(e.kind, '')):
        return Response({'detail': 'You do not have permission for this entry.'}, status=403)
    e.status, e.done_by = 'discarded', request.user
    e.problem = (e.problem + f"\nDiscarded by {request.user.username}: {str(request.data.get('reason') or '').strip()[:200]}").strip()
    e.save()
    return Response(_entry_out(e))


# ───────────────────────── online saves from a set-up PC ─────────────────────────

def remembered(request, kind, save):
    """Online Sale Invoice / Receipt from a set-up PC carries X-Client-Ref. If the
    connection drops after the server saved it, the PC queues the same ref; that
    resend (here or via sync/) gets this first result — never a second bill."""
    ref = str(request.headers.get('X-Client-Ref') or '').strip()[:40]
    code = str(request.headers.get('X-Offline-Device') or '').strip()
    if not ref or not code:
        return save()
    old = OfflineEntry.objects.filter(client_ref=ref).first()
    if old:
        if old.status == 'done':
            return Response(old.result, status=status.HTTP_201_CREATED)
        return Response({'detail': old.problem or 'Already sent.'}, status=400)
    device = _device(request, code)
    if not device:
        return save()
    with transaction.atomic():
        resp = save()
        if 200 <= resp.status_code < 300:
            data = resp.data
            result = {k: (str(v) if isinstance(v, Decimal) else v) for k, v in data.items()} if isinstance(data, dict) else {}
            if kind in ('sale', 'purchase'):
                key = 'invoices' if kind == 'sale' else 'purchases'
                result[key] = [{k: (str(v) if isinstance(v, Decimal) else v) for k, v in i.items()}
                                      for i in (data.get(key) or [])]
            OfflineEntry.objects.create(device=device, client_ref=ref, kind=kind, numbers=[], payload={'online': True},
                                        made_at=timezone.now(), made_by=request.user, status='done', result=result,
                                        done_by=request.user, tenant_id=device.tenant_id)
    return resp
