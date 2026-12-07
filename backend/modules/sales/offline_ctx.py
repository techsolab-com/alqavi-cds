"""State for saving one entry that was made on an offline PC.

While an offline entry is being saved, the numbers it already carries (printed
on paper offline) are used instead of the next free online number, and a stock
shortfall does not refuse the bill (the goods have already left) — it is noted
so the office can check the stock."""
import contextvars
from contextlib import contextmanager

_ctx = contextvars.ContextVar('trade_offline', default=None)


class OfflineCtx:
    def __init__(self, sale_numbers=None, voucher_no=None, purchase_numbers=None):
        self.sale_numbers = dict(sale_numbers or {})   # company id ('' = no company) -> invoice number
        self.purchase_numbers = None if purchase_numbers is None else dict(purchase_numbers)   # company id -> purchase number
        self.voucher_no = voucher_no                    # receipt / payment voucher number (used once)
        self.company = None                             # company of the invoice / purchase being saved now
        self.notes = []
        self.batches = []                               # stock batches a purchase created: (product id, expiry, units, batch id)

    def take_sale_no(self):
        key = '' if self.company is None else str(self.company)
        no = self.sale_numbers.pop(key, None)
        if not no:
            raise ValueError('The offline bill has no invoice number for one of its companies.')
        return no

    def take_purchase_no(self):
        key = '' if self.company is None else str(self.company)
        no = self.purchase_numbers.pop(key, None)
        if not no:
            raise ValueError('The offline purchase has no number for one of its companies.')
        return no

    def take_voucher_no(self):
        no, self.voucher_no = self.voucher_no, None
        return no

    def short(self, msg):
        self.notes.append(msg)


def current():
    return _ctx.get()


@contextmanager
def offline(**kw):
    c = OfflineCtx(**kw)
    tok = _ctx.set(c)
    try:
        yield c
    finally:
        _ctx.reset(tok)


def allow_short(msg):
    """True (and the shortfall noted) while saving an offline entry; else False."""
    c = _ctx.get()
    if c is None:
        return False
    c.short(msg)
    return True
