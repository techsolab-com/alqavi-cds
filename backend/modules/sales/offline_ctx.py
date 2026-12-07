"""State for saving one entry that was made on an offline PC.

While an offline entry is being saved, the numbers it already carries (printed
on paper offline) are used instead of the next free online number, and a stock
shortfall does not refuse the bill (the goods have already left) — it is noted
so the office can check the stock."""
import contextvars
from contextlib import contextmanager

_ctx = contextvars.ContextVar('trade_offline', default=None)


class OfflineCtx:
    def __init__(self, sale_numbers=None, voucher_no=None):
        self.sale_numbers = dict(sale_numbers or {})   # company id ('' = no company) -> invoice number
        self.voucher_no = voucher_no                    # receipt voucher number (used once)
        self.company = None                             # company of the invoice being saved now
        self.notes = []

    def take_sale_no(self):
        key = '' if self.company is None else str(self.company)
        no = self.sale_numbers.pop(key, None)
        if not no:
            raise ValueError('The offline bill has no invoice number for one of its companies.')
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
