"""Load the card machine's swipes (the bank's statement) into the Credit Card Report.

CSV from stdin: machine,row,date,time,card_number,amount,tax,pct,post,note
`post` = 1: also posted on its own date as a General Voucher, never through Cash:
    Credit Cards Amounts (12040009) Dr the net, credit card tax (55010002) Dr the tax,
    the card's own account Cr the full amount.
Safe to run again: a swipe already loaded is not added twice, and one whose
voucher is gone (after a re-import) is posted again.

  python manage.py load_card_swipes --tenant <username> [--yes] < swipes.csv
"""
import csv
import datetime
import re
import sys
from decimal import Decimal

from django.contrib.auth import get_user_model
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

NET_ACC, TAX_ACC = '12040009', '55010002'


class Command(BaseCommand):
    help = "Load the card machine's swipes and post the ones not in the accounts."

    def add_arguments(self, parser):
        parser.add_argument('--tenant', required=True)
        parser.add_argument('--yes', action='store_true', help='Do it (otherwise only report).')

    def handle(self, *args, **o):
        from modules.company.models import LedgerAccount
        from modules.sales.models import CardSwipe, TradeCard, Voucher, VoucherLine
        from modules.sales.vouchers import VoucherViewSet
        tenant = get_user_model().objects.get(username=o['tenant'])
        accs = {a.acc_id: a for a in LedgerAccount.objects.filter(tenant=tenant)}
        cards = {c.card_no: c for c in TradeCard.objects.filter(tenant=tenant, holder_type='company') if c.card_no}
        rows = list(csv.DictReader(sys.stdin))
        if not rows:
            raise CommandError('No swipes on stdin.')
        rows.sort(key=lambda r: (r['date'], r['time'], r['machine'], int(r['row'])))
        added = posted = 0
        total = Decimal('0')
        with transaction.atomic():
            for r in rows:
                amt, tax = Decimal(r['amount']), Decimal(r['tax'])
                day = datetime.date.fromisoformat(r['date'])
                card = cards.get(r['card_number'][-4:])
                s, new = CardSwipe.objects.get_or_create(tenant=tenant, machine=r['machine'], row=int(r['row']), defaults=dict(
                    date=day, time=r['time'] or None, card_number=r['card_number'], card=card,
                    amount=amt, tax_amount=tax, tax_pct=Decimal(r['pct']), note=r['note']))
                if (s.date, s.card_number, s.amount, s.tax_amount) != (day, r['card_number'], amt, tax):
                    raise CommandError(f"{r['machine']} row {r['row']} is already loaded with other figures.")
                added += new
                if r['post'] != '1' or s.voucher_id:
                    continue
                m = re.search(r'account (\d{8})', card.notes) if card else None
                own = accs.get(m.group(1)) if m else None
                if not (own and NET_ACC in accs and TAX_ACC in accs):
                    raise CommandError(f"No account for card {r['card_number']}.")
                text = f"Card swipe {r['card_number']} on {r['machine']}, tax {Decimal(r['pct']).normalize()}%"
                v = Voucher.objects.create(voucher_no=VoucherViewSet.next_no(day), vtype='general', date=day, detail=text,
                                           total=amt, tenant=tenant, created_by=tenant)
                for i, (a, dr, cr) in enumerate(((accs[NET_ACC], amt - tax, 0), (accs[TAX_ACC], tax, 0), (own, 0, amt)), 1):
                    VoucherLine.objects.create(voucher=v, line=i, account=a, debit=dr, credit=cr, detail=text,
                                               unallocated=dr - cr if a.supplier_id else 0)   # as the General Voucher
                s.voucher = v
                s.save(update_fields=['voucher'])
                posted += 1
                total += amt
            if not o['yes']:
                transaction.set_rollback(True)
        self.stdout.write(f"{'DONE' if o['yes'] else 'DRY RUN'}: read {len(rows)}, added {added}, posted {posted}, {total:,.2f}")
