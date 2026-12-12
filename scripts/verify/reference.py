#!/usr/bin/env python3
"""Independent reference calculation for the Vizvest dashboard.

Reads one or more Trading 212 history exports and prints, as JSON, every
figure the dashboard shows. It is written from the calculation rules, not
ported from the TypeScript in lib/portfolio, and uses exact arithmetic
(fractions) throughout. scripts/verify/parity.test.ts runs both and compares
them field by field.

Usage:  python3 scripts/verify/reference.py [--decisions JSON] export.csv [more.csv ...]
        (several files are merged and de-duplicated, as an upload of several files is)
        --decisions: what the user said about stock splits, as the dashboard holds it:
        {"answers": [{"id", "factor" or null}], "switchedOff": [{"positionId", "factor", "afterDay", "dayKey"}]}

Rules
-----
* Several files: a row with an ID is kept once, its first copy. Copies that differ
  in action (for a dividend: income, capital or adjustment), time, shares, price,
  Result, Total, currencies, fees or withholding tax are reported under
  merge.conflictingDuplicates. The two halves of a split are never compared.
* Base currency: the most common "Currency (Total)". Rows in another currency
  count for nothing in money terms.
* Buy volume = sum of Total on buys; sell volume = sum of Total on sells.
* Realised profit = sum of the Result column on sells, plus the Total of every
  "Result adjustment" row (cash, tied to no stock).
* Fees = every column whose name contains fee, tax, duty, levy or commission, except
  Withholding tax (and the conversion amounts below).
* A "Currency conversion" row with no fee column filled states its fee in Total
  when it proves so: "Currency conversion from amount" and "... to amount" are
  given, Total is in the currency converted to, and |Total| is at most 1% of the
  amount received. That fee is the line "Currency conversion fee (cash
  conversions)". A conversion whose fee is not known is reported as unused.
  Any conversion row turns the cash check off.
* Dividends: Total is the net received. Withholding tax is used as is when it
  is in the base currency (negative on a row with a negative Total, which takes
  its tax back), otherwise multiplied by Total / (shares x price).
  Year-on-year growth compares with the calendar year before.
* A dividend row labelled Return of capital, Demerger or Interim liquidation
  (with their manufactured-payment and non-US variants) pays back capital: it
  is cash, but in no dividend figure; it is counted on its own.
* A "Dividend adjustment" row, or a dividend row with a negative Total, is a
  reversal: it counts in the amounts but is no payment, so it is in no payment
  count and no average's divisor, and is not a stock's last payment.
* A dividend row is proof of the shares it states only when its Total is
  positive and it is not a "Dividend adjustment" (capital returns are proof).
* A company is one ISIN. ISINs the split table (lib/portfolio/known-splits.ts)
  lists for one security are the same company, named by the first of them.
* Shares: an average-cost ledger per (company, price currency). A sell must
  satisfy  Result = (Total + fees) - shares x average cost  within 0.03.
* Stock splits come from four places:
  1. split rows in the export (close rows and open rows of a company written
     within a minute are one split; the smallest holding before pairs with the
     smallest after, and so on). A single "Stock split" row (older exports) is
     read against the holding H just before it, its shares N giving (H + N) / H
     (shares added) or N / H (holding after). A reading counts when its ratio is
     a whole number 2 to 100 either way, or the table's for that week, to within
     a ten-millionth of a share. When both count, the table, the sells after it
     (all matching with one and not the other, worth at least 3.00 at cost) and
     the prices either side within a week (within 10% of one ratio only) must
     not disagree and one must speak; otherwise the row is unusable, reported,
     and the table still applies;
  2. the split table, for a company traded on both sides of the split or still
     held when it happened. Near a large split the boundary follows the sells
     and the prices, not the calendar;
  3. the user, who confirms a suspected split (below) with a ratio;
  4. inference: a whole-number ratio that fits the price jump between two
     trades, makes every sell of the listing match, is proven by sells worth
     at least 3.00 at cost, and is the only ratio that does.
  Splits of the last two kinds are carried to the company's other listings.
  The user can switch off a split of the table or an inferred one; it is
  then applied from neither.
* A price that changes at least four times over between two trades at most 45
  days apart, with shares held, is a suspected split unless sells worth at
  least 3.00 at cost rule out every ratio that fits. It is not applied; the
  listing's share count is unconfirmed until the user answers.
* Shares moving without a trade change the count of their listing (the one
  whose price currency the row states; else the one holding the most just
  before it, counted from the rows; else that of the nearest trade before, then
  after). They have no price: no price jump, inference or split placement looks
  at them. Shares received (stock distribution, spin-off, transfer in) have no
  known cost: until the listing is sold out its sells are not checked, and it is
  partial ("corporate-action"). A transfer out leaves at average cost. A sell at
  price 0 for a total of 0 is a takeover paid in shares: shares leave, nothing is
  realised or counted as a sale, and the listing is "corporate-action" partial.
  Such a listing's share count stands: with no shares left it is closed.
* At the table's splits marked fractionsPaidOut (Apple and Tesla, 2020-08-31),
  Trading 212 paid fractions of a share out in cash. A listing holding a
  fraction just before one is partial ("fraction"); a count of zero is closed.
* "corporate-action" and "fraction" prove nothing missing from the file, and
  come after shortfall, mismatch, dividend, jump and currency in priority.
* A dividend paid on more shares than the trades and share movements show held
  in the 120 days before it proves that part of the history is missing. Checked
  where the share count stands (no partial reason, or only the two above).
* The account's cash can never be below zero. When the running total of the
  rows goes more than 1 below, the file starts after the account did.
* categories counts trades, deposits, dividends and interest rows (any
  currency): an export can be made without any of those categories.
  categories.longestHoldingDays: the most days from a company's first buy to its
  last sale (closed) or the file's last day (held).
"""
import csv
import json
import math
import os
import re
import sys
from collections import Counter, OrderedDict
from functools import cmp_to_key
from datetime import date, datetime, timedelta, timezone
from fractions import Fraction as F

TOLERANCE = F(3, 100)
SHARE_EPSILON = F(1, 10**7)
# Ratios an inferred split may have: every whole number from 2 to 100, and the same in reverse.
# 3:2 moves the price too little to be told from an ordinary day, so only the table can state it.
RATIOS = [f for n in range(2, 101) for f in (F(n), F(1, n))]
PRICE_BAND = F(3, 2)
MAX_INFERRED = 5
# What the sells proving an inferred split must have cost in total: 100 times the tolerance.
# Sells that speak against a suspected split need the same weight to rule it out.
MIN_EVIDENCE = 100 * TOLERANCE
# A price changing this many times over between two trades no more than this far apart may be a split.
JUMP_MIN_RATIO = F(4)
JUMP_MAX_GAP_MS = 45 * 86_400_000

DAY_MS = 86_400_000
# The two rows of a split in the export are written at most this far apart.
PAIR_WINDOW_MS = 60_000
# A split of the table takes effect at 02:00 UTC on its effective date ...
KNOWN_SPLIT_TIME = '02:00:00'
# ... is the export's own split when the export states one within a week of it ...
SAME_SPLIT_MS = 7 * DAY_MS
# ... and, when it moves the price by at least this ratio, may sit anywhere from the first
# trade of the day before to the first trade a week after.
LOOSE_RATIO = F(3, 2)
LOOSE_BEFORE_MS = DAY_MS
LOOSE_AFTER_MS = 7 * DAY_MS

DIVIDEND_LOOKBACK_DAYS = 120
CASH_TOLERANCE = 1

BUYS = {'market buy', 'limit buy', 'stop buy', 'stop limit buy'}
SELLS = {'market sell', 'limit sell', 'stop sell', 'stop limit sell'}
INTEREST = {'interest on cash', 'lending interest'}
MONEY_KINDS = {'buy', 'sell', 'dividend', 'deposit', 'withdrawal', 'interest', 'adjustment'}
SHARES_IN = {'stock distribution', 'custom stock distribution', 'spin off', 'spin-off', 'spinoff', 'stock dividend',
             'stock dividends', 'scrip dividend', 'scrip dividends', 'transfer in'}
SHARES_OUT = {'transfer out'}
POSITION_KINDS = {'buy', 'sell', 'dividend', 'split-close', 'split-open', 'split-single', 'shares-in', 'shares-out'}
# Rows that change a listing's share count.
LEDGER_KINDS = {'buy', 'sell', 'shares-in', 'shares-out'}
# Recognised but not used yet: reported like unknown rows.
CAPITAL_RETURN_LABELS = {'return of capital', 'demerger', 'interim liquidation'}
SPLIT_KINDS = {'split-close', 'split-open'}
NOT_A_FEE = {'Price / share', 'Result', 'Total', 'Withholding tax', 'Charge amount',
             'Currency conversion from amount', 'Currency conversion to amount'}
CONVERSION_FEE_NAME = 'Currency conversion fee (cash conversions)'
# A conversion's Total is read as its fee only up to this share of the amount received.
CONVERSION_FEE_MAX_SHARE = F(1, 100)
WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
REASON_PRIORITY = ['shortfall', 'mismatch', 'dividend', 'jump', 'currency', 'corporate-action', 'fraction', 'untraded']
# Reasons that leave the share count standing: a position they describe that counts no shares holds none.
COUNT_STANDS = {'corporate-action', 'fraction'}
# How near the price jump across a single split row must be to a ratio for the prices to speak for it.
SINGLE_SPLIT_PRICE_BAND = F(11, 10)
# Most trusted first: when two listings state the same split, the better source describes it.
SOURCE_TRUST = ['export', 'known', 'confirmed', 'inferred']
MISSING_HISTORY = {'shortfall', 'mismatch', 'dividend', 'untraded'}

NUMBER = re.compile(r'[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?')
TIME = re.compile(r'\s*(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?\s*(Z|[+-]\d{2}:?\d{2})?\s*')

KNOWN_SPLITS_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'lib', 'portfolio',
                                 'known-splits.ts')


def number(text):
    text = (text or '').strip()
    return F(text) if NUMBER.fullmatch(text) else None


def moment(text):
    """UTC datetime for a Trading 212 timestamp, or None."""
    m = TIME.fullmatch(text or '')
    if not m:
        return None
    y, mo, d, h, mi, s, zone = m.groups()
    try:
        when = datetime(int(y), int(mo), int(d), int(h or 0), int(mi or 0), int(s or 0), tzinfo=timezone.utc)
    except ValueError:
        return None
    if zone and zone != 'Z':
        digits = zone[1:].replace(':', '')
        offset = timedelta(hours=int(digits[:2]), minutes=int(digits[2:4]))
        when = when - offset if zone[0] == '+' else when + offset
    return when


def kind_of(action):
    a = (action or '').strip().lower()
    if a in BUYS:
        return 'buy'
    if a in SELLS:
        return 'sell'
    if a.startswith('dividend'):
        return 'dividend'
    if a == 'deposit':
        return 'deposit'
    if a == 'withdrawal':
        return 'withdrawal'
    if a in INTEREST:
        return 'interest'
    if a == 'stock split close':
        return 'split-close'
    if a == 'stock split open':
        return 'split-open'
    if a == 'result adjustment':
        return 'adjustment'
    if a in SHARES_IN:
        return 'shares-in'
    if a in SHARES_OUT:
        return 'shares-out'
    if a == 'stock split':
        return 'split-single'
    if a == 'currency conversion':
        return 'conversion'
    return 'other'


def dividend_label(action):
    m = re.search(r'\(([^)]*)\)\s*$', (action or '').strip().lower())
    return re.sub(r'\s+', ' ', m.group(1).strip()) if m else ''


def plain_dividend_label(action):
    """The label without its manufactured-payment and non-US variants."""
    label = re.sub(r'[\s_]+manufactured[\s_]+payment$', '', dividend_label(action))
    return re.sub(r'[\s_]+non[\s_]+us$', '', label).replace('_', ' ')


def is_capital_return(action):
    return kind_of(action) == 'dividend' and plain_dividend_label(action) in CAPITAL_RETURN_LABELS


def is_tax_exempted(action):
    return kind_of(action) == 'dividend' and plain_dividend_label(action) == 'tax exempted'


def is_dividend_adjustment(action):
    return re.fullmatch(r'dividend\s*(\(\s*adjustment\s*\)|adjustment)', (action or '').strip().lower()) is not None


def dividend_role(row):
    """capital-return: not income. reversal: takes back an earlier payment, is no payment. payment: income."""
    if is_capital_return(row.action):
        return 'capital-return'
    if is_dividend_adjustment(row.action) or (row.total or F(0)) < 0:
        return 'reversal'
    return 'payment'


def pays_on_shares(row):
    """A payment (of income or capital) states shares held on its record date; a reversal restates one."""
    return (row.total or F(0)) > 0 and not is_dividend_adjustment(row.action)


class Row:
    pass


def read_file(path):
    with open(path, newline='', encoding='utf-8-sig') as handle:
        reader = csv.reader(handle)
        headers = next(reader)
        records = [r for r in reader if any(cell.strip() for cell in r)]

    names, header_currency = [], {}
    for header in headers:
        header = header.strip()
        if re.match(r'(?i)time\b', header):
            names.append('Time')
            continue
        m = re.fullmatch(r'(.+?)\s*\(([A-Z]{3})\)', header)
        if m and not re.match(r'(?i)currency\s*\(', header):
            names.append(m.group(1).strip())
            header_currency[m.group(1).strip()] = m.group(2)
        else:
            names.append(header)

    rows = []
    for record in records:
        cell = dict(zip(names, record))

        def currency_of(name):
            return ((cell.get('Currency (%s)' % name) or '').strip() or header_currency.get(name, '')).upper()

        row = Row()
        row.action = (cell.get('Action') or '').strip()
        row.kind = kind_of(row.action)
        row.when = moment(cell.get('Time'))
        row.time_text = row.when.strftime('%Y-%m-%dT%H:%M:%S') if row.when else (cell.get('Time') or '').strip()
        row.isin = (cell.get('ISIN') or '').strip()
        row.ticker = (cell.get('Ticker') or '').strip()
        row.name = (cell.get('Name') or '').strip()
        row.id = (cell.get('ID') or '').strip()
        row.shares = number(cell.get('No. of shares'))
        row.price = number(cell.get('Price / share'))
        row.price_currency = currency_of('Price / share')
        row.result = number(cell.get('Result'))
        row.result_currency = currency_of('Result')
        row.total = number(cell.get('Total'))
        row.currency = currency_of('Total')
        row.tax = number(cell.get('Withholding tax'))
        row.tax_currency = currency_of('Withholding tax')
        row.from_amount = number(cell.get('Currency conversion from amount'))
        row.to_amount = number(cell.get('Currency conversion to amount'))
        row.to_currency = currency_of('Currency conversion to amount')
        row.fees = []
        for name in names:
            if name in NOT_A_FEE or re.match(r'(?i)currency\s*\(', name):
                continue
            if not re.search(r'(?i)\b(fee|fees|tax|duty|levy|commission)\b', name):
                continue
            amount = number(cell.get(name))
            if amount:
                row.fees.append((name, abs(amount), currency_of(name)))
        rows.append(row)
    return rows


COMPARED = ['action', 'time', 'shares', 'price', 'result', 'total', 'currency', 'fees', 'withholding tax']


def compared(row):
    """What two copies of a row must agree on. A dividend's label differs between exports of the
    same payment, so for a dividend only what decides how it counts: income, capital, adjustment."""
    action = re.sub(r'\s+', ' ', row.action.lower())
    if kind_of(action) == 'dividend':
        action = 'dividend:' + ('capital' if is_capital_return(action) else
                                'adjustment' if is_dividend_adjustment(action) else 'income')
    return dict(zip(COMPARED, [
        action, row.time_text, row.shares, row.price, row.result, row.total or F(0),
        (row.price_currency, row.result_currency, row.currency, row.tax_currency),
        sorted(row.fees), row.tax]))


def merge(files, names):
    """Rows with the same ID are one row. Rows without an ID are duplicates only across files.

    The two rows of a stock split may share an ID, so they are told apart by what they are.
    The same dividend is labelled differently from one export to the next, so a dividend
    without an ID is recognised by being a dividend, not by its label.
    The first copy of a row with an ID is kept; copies that differ from it are reported.
    """
    kept, seen_ids, known = [], {}, Counter()
    for rows, name in zip(files, names):
        in_file = Counter()
        for row in rows:
            if row.id:
                identity = (row.id, row.kind if row.kind in SPLIT_KINDS else None)
                if identity in seen_ids:
                    first, conflict = seen_ids[identity]
                    if name not in conflict['fileNames']:
                        conflict['fileNames'].append(name)
                    mine, theirs = compared(first), compared(row)
                    conflict['fields'] |= {f for f in COMPARED if mine[f] != theirs[f]}
                    continue
                seen_ids[identity] = (row, dict(id=row.id, fileNames=[name], fields=set()))
                kept.append(row)
                continue
            label = 'dividend' if row.kind == 'dividend' else row.action
            # An unreadable Total counts as zero everywhere, so it does here.
            key = (row.time_text, label, row.ticker, row.shares, row.total or F(0), row.currency)
            in_file[key] += 1
            if in_file[key] > known[key]:
                kept.append(row)
        for key, count in in_file.items():
            known[key] = max(known[key], count)
    conflicts = [dict(id=c['id'], fileNames=c['fileNames'], fields=[f for f in COMPARED if f in c['fields']])
                 for _, c in seen_ids.values() if c['fields']]
    return kept, conflicts


# ---- stock splits: the table and the export's own rows -----------------------

def read_known_splits():
    """ISIN -> the listed security it belongs to, from lib/portfolio/known-splits.ts.

    The table is data, shared with the dashboard: one security per line with its
    ISINs (current one first) and its splits (effective date, new shares, old shares, and
    whether Trading 212 paid fractions of a share out in cash at it).
    """
    with open(KNOWN_SPLITS_FILE, encoding='utf-8') as handle:
        text = handle.read()
    by_isin, read, flagged = {}, 0, 0
    for line in text.splitlines():
        if not re.match(r'\s*\{\s*name:', line):
            continue
        isins = re.search(r'isins:\s*\[([^\]]*)\]', line)
        codes = re.findall(r"'([^']+)'", isins.group(1)) if isins else []
        splits = [(day, int(new), int(old), bool(fractions)) for day, new, old, fractions in re.findall(
            r"effectiveDate:\s*'(\d{4}-\d{2}-\d{2})',\s*newShares:\s*(\d+),\s*oldShares:\s*(\d+),\s*"
            r"(fractionsPaidOut:\s*true,\s*)?sources:", line)]
        if not codes or not splits:
            raise ValueError('known-splits.ts: cannot read the line starting %r' % line.strip()[:40])
        read += len(splits)
        flagged += sum(1 for split in splits if split[3])
        security = dict(isins=codes, splits=splits)
        for code in codes:
            by_isin[code] = security
    if read == 0 or read != len(re.findall(r"effectiveDate:\s*'", text)) \
            or flagged != len(re.findall(r"fractionsPaidOut:\s*true,\s*sources:", text)):
        raise ValueError('known-splits.ts: its layout changed, the reference can no longer read it')
    return by_isin


def company_of(row, table):
    """The company a row belongs to: its ISIN (the current one, when the table knows several), else its ticker."""
    if row.isin:
        security = table.get(row.isin.upper())
        return security['isins'][0] if security else row.isin
    return 'ticker:' + row.ticker if row.ticker else None


def ratio_label(factor):
    """20:1, 1:15, 3:2 - the smallest old-share count up to 100 that gives whole new shares."""
    for old in range(1, 101):
        new = js_round(factor * old)
        if new > 0 and abs(F(new, old) - factor) < F(1, 10**9):
            return '%d:%d' % (new, old)
    return '%s:1' % (('%.4f' % (js_round(factor * 10**4) / 10**4)).rstrip('0').rstrip('.'))


def simple_ratio(value):
    """A number given in decimals as the ratio it stands for: 0.0666666667 is 1:15. Others stay as given."""
    for old in range(1, 101):
        new = js_round(value * old)
        if new > 0 and abs(F(new, old) - value) < F(1, 10**9):
            return F(new, old)
    return value


def read_decisions(text):
    """What the user said about stock splits.

    `answers`: suspected-split id -> the factor to apply, or None for "not a split" (also when the
    factor given is no usable ratio). `switched_off`: splits the user says did not happen, named by
    company, ratio and days (not by where the split came from).
    """
    given = json.loads(text, parse_float=F, parse_constant=lambda name: None) if text else {}
    answers = {}
    for answer in given.get('answers') or []:
        factor = answer.get('factor')
        usable = isinstance(factor, (int, F)) and not isinstance(factor, bool) and factor > 0 and factor != 1
        answers[answer['id']] = simple_ratio(F(factor)) if usable else None
    switched_off = []
    for off in given.get('switchedOff') or []:
        factor = off.get('factor')
        if isinstance(factor, (int, F)) and not isinstance(factor, bool) and factor > 0:
            switched_off.append(dict(positionId=off.get('positionId'), factor=F(factor),
                                     afterDay=off.get('afterDay'), dayKey=off.get('dayKey') or ''))
    return dict(answers=answers, switched_off=switched_off)


def is_switched_off(decisions, pid, factor, after_day, day):
    """Whether the user switched this split off, whether the table or inference proposes it: same
    company and ratio, and the stretches of days the two can have happened in overlap (each
    listing narrows the stretch differently)."""
    for off in decisions['switched_off']:
        if off['positionId'] != pid or abs(off['factor'] / factor - 1) >= F(1, 10**9):
            continue
        if (off['dayKey'] if off['afterDay'] is None else off['afterDay']) <= day \
                and (day if after_day is None else after_day) <= off['dayKey']:
            return True
    return False


def splits_in_export(rows):
    """Splits the export states, per company and oldest first, and how many split rows could not be used.

    A split is written as a close row (the holding before) and an open row (the holding after)
    for each listing of the company, moments apart and in either order. The company's split rows
    within a minute of the first of them are one split. A split multiplies every holding by the
    same number, so the smallest holding before belongs with the smallest after, the next with
    the next: neither row order, ticker nor currency is needed. The ratio is read from the
    largest holding, where rounding matters least, and the split is dated by its last row.
    Rows that cannot be matched up one to one, or that give no ratio, are not used.
    """
    by_company, unusable = OrderedDict(), 0
    for row in rows:
        if row.kind not in SPLIT_KINDS:
            continue
        if row.pid is None or row.when is None:
            unusable += 1
            continue
        by_company.setdefault(row.pid, []).append(row)

    def holding(row):
        return row.shares if row.shares is not None and row.shares > 0 else F(0)

    stated = {}
    for pid, found in by_company.items():
        groups = []
        for row in sorted(found, key=lambda r: r.ms):  # rows of one second keep the file's order
            if groups and row.ms - groups[-1][0].ms <= PAIR_WINDOW_MS:
                groups[-1].append(row)
            else:
                groups.append([row])
        splits = []
        for group in groups:
            before = sorted((holding(r) for r in group if r.kind == 'split-close'))
            after = sorted((holding(r) for r in group if r.kind == 'split-open'))
            if len(before) != len(after):
                unusable += len(group)
                continue
            usable = [(old, new / old) for old, new in zip(before, after) if old > 0 and new > 0]
            usable = [(old, factor) for old, factor in usable if abs(factor - 1) >= F(1, 10**9)]
            unusable += 2 * (len(before) - len(usable))
            if not usable:
                continue
            factor = max(usable, key=lambda pair: pair[0])[1]  # the first of equally large holdings
            last = group[-1]
            splits.append(dict(ms=last.ms, day=last.day, factor=factor, ratio=ratio_label(factor)))
        if splits:
            stated[pid] = splits
    return stated, unusable


def splits_in_table(pid, table, stated):
    """The table's splits for a company, oldest first, without those the export states itself."""
    security = table.get(pid.strip().upper())
    listed = []
    for day, new, old, fractions in (security['splits'] if security else []):
        when = moment('%s %s' % (day, KNOWN_SPLIT_TIME))
        if when is None:
            continue
        ms = millis(when)
        if any(abs(s['ms'] - ms) <= SAME_SPLIT_MS for s in stated):
            continue
        listed.append(dict(ms=ms, day=when.strftime('%Y-%m-%d'), factor=F(new, old), ratio='%d:%d' % (new, old),
                           fractions=fractions))
    return sorted(listed, key=lambda s: s['ms'])


# ---- the share ledger of one listing -----------------------------------------

def replay(trades, factors):
    """Average-cost replay of a listing. `factors`: place in the trades -> what the holding is multiplied by
    just before that trade (the number of trades as place: after the last one).

    Shares moving without a trade (`move`): shares received add to the holding at no known cost, and
    until the holding is next sold out no sale can be checked against its Result; shares transferred
    out or given up in a takeover leave at average cost, with nothing to check. Shares received and a
    takeover make the listing's cost basis unknown (`corporate`)."""
    shares, cost = F(0), F(0)
    cost_known, corporate, held_before = True, False, {}
    shortfalls, mismatches, matched_cost = [], [], {}
    checked = 0
    first_bad, last_good, last_good_before_bad = -1, -1, -1
    for i, t in enumerate(trades):
        if i in factors:
            held_before[i] = shares
            shares *= factors[i]
        if t['move'] == 'received':
            shares += t['shares']
            cost_known, corporate = False, True
            continue
        if t['buy']:
            shares += t['shares']
            cost += t['amount']
            continue
        if t['move'] == 'takeover':
            corporate = True
        if shares < t['shares'] - SHARE_EPSILON:
            shortfalls.append((i, t['shares'] - shares))
            if first_bad == -1:
                first_bad, last_good_before_bad = i, last_good
            shares, cost, cost_known = F(0), F(0), True
            continue
        average = cost / shares if shares > 0 else F(0)
        sold_cost = average * t['shares']
        if t['move'] is None and t['result'] is not None and cost_known:
            checked += 1
            if abs(t['amount'] - sold_cost - t['result']) <= TOLERANCE:
                matched_cost[i] = sold_cost
                last_good = i
            else:
                mismatches.append(i)
                if first_bad == -1:
                    first_bad, last_good_before_bad = i, last_good
        cost -= sold_cost
        shares -= t['shares']
        if shares < SHARE_EPSILON:
            shares, cost, cost_known = F(0), F(0), True
    if len(trades) in factors:
        held_before[len(trades)] = shares
        shares *= factors[len(trades)]
    return dict(shares=shares, cost=cost, shortfalls=shortfalls, mismatches=mismatches, checked=checked,
                corporate=corporate, held_before=held_before,
                matched=len(matched_cost), matched_cost=matched_cost,
                failing=set(mismatches) | {i for i, _ in shortfalls},
                first_bad=first_bad, last_good_before_bad=last_good_before_bad,
                bad=len(shortfalls) + len(mismatches))


def factors_of(splits):
    """Splits placed in a listing -> the factor at each place (two at one place multiply)."""
    factors = {}
    for split in splits:
        factors[split['position']] = factors.get(split['position'], F(1)) * split['factor']
    return factors


def place_at(trades, ms):
    """Place of the first trade at or after a time; the number of trades when there is none."""
    return next((n for n, t in enumerate(trades) if t['ms'] >= ms), len(trades))


def off_by(ratio):
    """How far a price ratio is from 1, whichever way: 2 for both a doubling and a halving."""
    return ratio if ratio >= 1 else 1 / ratio


def trades_on_wrong_side(trades, position, lo, hi, factor):
    """How many of trades[lo:hi] have a price that puts them on the other side of a split placed at `position`.

    The trades just outside the range are on a known side. Each trade in the range is held
    against the one of them nearer in time: if its price is nearer that neighbour's as it is
    than after shifting by the split ratio, it is on the neighbour's side. Rows moving shares
    without a trade have no price: they are neither held against nor a neighbour.
    """
    b = lo - 1
    while b >= 0 and trades[b]['move']:
        b -= 1
    a = hi
    while a < len(trades) and trades[a]['move']:
        a += 1
    before = trades[b] if b >= 0 else None
    after = trades[a] if a < len(trades) else None
    if before is None and after is None:
        return 0
    wrong = 0
    for i in range(lo, hi):
        if trades[i]['move']:
            continue
        price = trades[i]['price']
        if price <= 0:
            continue
        ms = trades[i]['ms']
        if before is not None and (after is None or ms - before['ms'] <= after['ms'] - ms):
            if before['price'] <= 0:
                continue
            # Equally near either way counts as the same side as the earlier neighbour.
            pre_split = off_by(price / before['price']) <= off_by(price * factor / before['price'])
        else:
            if after['price'] <= 0:
                continue
            pre_split = off_by(price / (after['price'] * factor)) < off_by(price / after['price'])
        if pre_split != (i < position):
            wrong += 1
    return wrong


def place_split(trades, placed, factor, lo, hi, preferred):
    """Where in lo..hi a split belongs, or -1 when every place makes a matching sell stop matching.

    Best is: fewest failing sells, then most matching sells, then fewest trades whose
    price is on the wrong side, then nearest to `preferred`. Place 0 is before anything
    was held, so there the split changes nothing.
    """
    without = replay(trades, factors_of(placed))
    best = None
    for position in range(lo, hi + 1):
        outcome = without
        if position > 0:
            outcome = replay(trades, factors_of(placed + [dict(position=position, factor=factor)]))
        if outcome['matched'] < without['matched']:
            continue
        score = (outcome['bad'], -outcome['matched'], trades_on_wrong_side(trades, position, lo, hi, factor),
                 abs(position - preferred))
        if best is None or score < best[0]:
            best = (score, position)
    return best[1] if best else -1


def ratios_fitting_price(trades, position):
    """The candidate ratios within the price band of the jump between the trades either side of `position`.
    None next to a row moving shares without a trade: it has no price, and which side of it a split fell on
    is not known."""
    if not 1 <= position < len(trades):
        return []
    if trades[position - 1]['move'] or trades[position]['move']:
        return []
    before, after = trades[position - 1]['price'], trades[position]['price']
    if before <= 0 or after <= 0:
        return []
    jump = before / after
    return [factor for factor in RATIOS if factor / PRICE_BAND <= jump <= factor * PRICE_BAND]


def infer_one_split(trades, factors, current):
    """One missing split that makes the first failing sell match: (place, factor) or None.

    It lies between the last sell that matched and the first that failed. Among the
    candidates the one leaving the fewest failures wins, then the ratio nearest the price jump.
    """
    first_bad = current['first_bad']
    if first_bad < 1:
        return None
    best = None
    for position in range(max(1, current['last_good_before_bad'] + 1), first_bad + 1):
        if position in factors:
            continue
        for factor in ratios_fitting_price(trades, position):
            trial = dict(factors)
            trial[position] = factor
            outcome = replay(trades, trial)
            if outcome['first_bad'] != -1 and outcome['first_bad'] <= first_bad:
                continue
            jump = trades[position - 1]['price'] / trades[position]['price']
            score = (outcome['bad'], off_by(jump / factor))
            if best is None or score < best[0]:
                best = (score, position, factor)
    return (best[1], best[2]) if best else None


def infer_splits(trades, placed):
    """The splits missing from a listing whose sells do not match, or None. All or nothing."""
    factors = factors_of(placed)
    found = []
    attempt = replay(trades, factors)
    while attempt['bad'] and len(found) < MAX_INFERRED:
        step = infer_one_split(trades, factors, attempt)
        if step is None:
            break
        factors[step[0]] = step[1]
        found.append(step)
        attempt = replay(trades, factors)
    if not found or attempt['bad']:
        return None

    for position, factor in found:
        rest = {p: f for p, f in factors.items() if p != position}
        # Proof: sells after the split that fail without it and match with it, big enough to
        # pin the average cost (any ratio fits a sale of a few cents).
        failing_without = replay(trades, rest)['failing']
        evidence = sum((cost for i, cost in attempt['matched_cost'].items()
                        if i >= position and i in failing_without), F(0))
        if evidence < MIN_EVIDENCE:
            return None
        # And no other ratio may do the same.
        for other in ratios_fitting_price(trades, position):
            if other != factor and replay(trades, {**rest, position: other})['bad'] == 0:
                return None

    return [dict(position=position, factor=factor, ratio=ratio_label(factor), source='inferred',
                 dayKey=trades[position]['day'], afterDay=trades[position - 1]['day'])
            for position, factor in found]


def nearer_then_smaller(jump, a, b):
    """Order of two ratios offered for a price change: the one nearer the change first (on the
    scale where a doubling and a halving are equally far); the smaller first when they are
    equally near, to within a billionth."""
    far_a, far_b = off_by(jump / a), off_by(jump / b)
    if off_by(far_a / far_b) < 1 + F(1, 10**9):
        return -1 if a < b else 1 if a > b else 0
    return -1 if far_a < far_b else 1


def jump_id(key, before, after):
    """Names the price change between two neighbouring trades of a listing: the listing and the two
    timestamps (milliseconds since 1970, UTC), written as the dashboard writes numbers."""
    def text(ms):
        return '-Infinity' if ms == -math.inf else str(ms)
    return '%s|%s|%s' % (key, text(before['ms']), text(after['ms']))


def suspected_splits(key, trades, placed, current, answered):
    """Price changes between neighbouring trades that look like a split nothing in the listing rules out.

    The price before is put in the share units of the later trade (divided by a split already
    placed between the two), so a split that was applied leaves no jump. A ratio that fits is
    ruled out when applying it makes sells stop matching their Result and those sells cost at
    least `MIN_EVIDENCE` in all: they prove the shares were counted in the same units on both
    sides. While a ratio survives, the file cannot tell a split from a market move.
    Rows moving shares without a trade are not trades here: the neighbours are the trades either
    side of them, and the split is tried just before the later one.
    """
    factors = factors_of(placed)
    found = []
    held = F(0)
    last = -1  # the latest trade so far
    for i, trade in enumerate(trades):
        here = factors.get(i, F(1))
        held *= here
        previous = trades[last] if last >= 0 else None
        # With nothing held, a split between the two trades changes nothing.
        if not trade['move'] and previous is not None and held > SHARE_EPSILON \
                and trade['ms'] - previous['ms'] <= JUMP_MAX_GAP_MS:
            between = F(1)
            for k in range(last + 1, i + 1):
                between *= factors.get(k, F(1))
            price_before = previous['price'] / between
            jump = price_before / trade['price'] if price_before > 0 and trade['price'] > 0 else F(1)
            name = jump_id(key, previous, trade)
            if (jump >= JUMP_MIN_RATIO or jump <= 1 / JUMP_MIN_RATIO) and name not in answered:
                fitting = [f for f in RATIOS if f / PRICE_BAND <= jump <= f * PRICE_BAND]
                if not fitting:
                    # Beyond the ratios inference tries: the whole ratio nearest the change.
                    fitting = [F(js_round(jump)) if jump >= 1 else 1 / F(js_round(1 / jump))]
                still_open = []
                for factor in fitting:
                    matched = replay(trades, {**factors, i: here * factor})['matched_cost']
                    against = sum((cost for sell, cost in current['matched_cost'].items() if sell not in matched), F(0))
                    if against < MIN_EVIDENCE:
                        still_open.append(factor)
                still_open.sort(key=cmp_to_key(lambda a, b: nearer_then_smaller(jump, a, b)))
                if still_open:
                    found.append(dict(id=name, afterDay=previous['day'], dayKey=trade['day'],
                                      priceBefore=price_before, priceAfter=trade['price'],
                                      times=off_by(jump), factors=still_open))
        held = held + trade['shares'] if trade['buy'] else max(F(0), held - trade['shares'])
        if not trade['move']:
            last = i
    return found


def confirmed_splits(key, trades, answers):
    """The suspected splits of this listing that the user confirmed, placed between the two trades
    they were seen between, just before the later. An id names two timestamps; the first pair of trades
    with them gets it. Rows moving shares without a trade are not trades here."""
    confirmed, used = [], set()
    priced = [i for i, t in enumerate(trades) if not t['move']]
    for p, i in zip(priced, priced[1:]):
        name = jump_id(key, trades[p], trades[i])
        factor = answers.get(name)
        if factor is None or name in used:
            continue
        used.add(name)
        confirmed.append(dict(position=i, factor=factor, ratio=ratio_label(factor), source='confirmed',
                              dayKey=trades[i]['day'], afterDay=trades[p]['day']))
    return confirmed


def settle(trades, listing, listed, infer):
    """Applies the export's splits, the table's and those the user confirmed to a listing, then
    infers what is still missing. `listing`: its key, company, export splits and the user's decisions."""
    placed = []
    for split in listing['stated']:
        position = place_at(trades, split['ms'])
        if position == 0:
            continue  # nothing was held yet
        placed.append(dict(position=position, factor=split['factor'], ratio=split['ratio'], source='export',
                           dayKey=split['day'], afterDay=None))
    for split in listed:
        by_date = lo = hi = place_at(trades, split['ms'])
        if split['factor'] >= LOOSE_RATIO or split['factor'] <= 1 / LOOSE_RATIO:
            lo = place_at(trades, split['ms'] - LOOSE_BEFORE_MS)
            hi = place_at(trades, split['ms'] + LOOSE_AFTER_MS)
        position = place_split(trades, placed, split['factor'], lo, hi, by_date)
        if position > 0:
            placed.append(dict(position=position, factor=split['factor'], ratio=split['ratio'], source='known',
                               dayKey=split['day'], afterDay=None, fractions=split['fractions']))
    placed += confirmed_splits(listing['key'], trades, listing['decisions']['answers'])
    outcome = replay(trades, factors_of(placed))
    if infer and outcome['bad']:
        inferred = infer_splits(trades, placed)
        # All or nothing: without one the user switched off, the others no longer reconcile the listing.
        if inferred and not any(is_switched_off(listing['decisions'], listing['pid'], s['factor'],
                                                s['afterDay'], s['dayKey']) for s in inferred):
            placed = placed + inferred
            outcome = replay(trades, factors_of(placed))
    return dict(trades=trades, placed=placed, outcome=outcome)


def settle_listing(trades, listing, listed):
    """Timestamps are whole seconds, so a buy and a sell in the same second may have happened either
    way round. The file's order is tried first, then sells first, then buys first; the first order
    in which everything reconciles is used, else the file's."""
    orders = [trades]
    if any(a['ms'] == b['ms'] and a['buy'] != b['buy'] for a, b in zip(trades, trades[1:])):
        orders.append(sorted(trades, key=lambda t: (t['ms'], t['buy'])))
        orders.append(sorted(trades, key=lambda t: (t['ms'], not t['buy'])))
    first = None
    for order in orders:
        settled = settle(order, listing, listed, listing['infer'])
        if settled['outcome']['bad'] == 0:
            return settled
        first = first or settled
    return first


def stretch_of(trades, split):
    """The two trade times a placed split lies between."""
    position = split['position']
    return (trades[position - 1]['ms'] if position >= 1 else -math.inf,
            trades[position]['ms'] if position < len(trades) else math.inf)


def share_bracketed_splits(listings):
    """A split is the company's, so one inferred or confirmed on a listing is given to its other
    listings: placed between the two trade times that bracket it on the listing it was found on,
    where the sibling's own sells and prices fit. A sibling whose sells it would contradict is left alone."""
    for source in listings:
        for split in [s for s in source['placed'] if s['source'] in ('inferred', 'confirmed')]:
            after, before = stretch_of(source['trades'], split)
            for sibling in listings:
                if sibling is source:
                    continue
                trades = sibling['trades']
                has_it = False
                for other in sibling['placed']:
                    own_after, own_before = stretch_of(trades, other)
                    if abs(other['factor'] / split['factor'] - 1) <= F(1, 10**9) and own_after < before and own_before > after:
                        has_it = True
                if has_it:
                    continue
                lo = next((n for n, t in enumerate(trades) if t['ms'] > after), len(trades))
                hi = place_at(trades, before)
                position = place_split(trades, sibling['placed'], split['factor'], lo, hi, hi)
                if position <= 0:
                    continue
                # The sibling's own trades may narrow down when the split happened.
                last_before = trades[position - 1]['day']
                first_after = trades[position]['day'] if position < len(trades) else None
                sibling['placed'].append(dict(
                    position=position, factor=split['factor'], ratio=split['ratio'], source=split['source'],
                    dayKey=first_after if first_after is not None and first_after < split['dayKey'] else split['dayKey'],
                    afterDay=split['afterDay'] if split['afterDay'] is not None and split['afterDay'] > last_before
                    else last_before))
                sibling['outcome'] = replay(trades, factors_of(sibling['placed']))


def listing_currencies(found):
    """The listing (price currency) of each row of one company, by row number. A buy or a sell names its
    own; any other row names one when it states a price currency. Otherwise it goes to the listing that
    held the most shares just before it, counted from the rows alone without splits (the first currency
    in text order among equals); when none held any, to the listing of the nearest trade before it, else
    after it; else to a listing with no currency."""
    ordered = sorted(found, key=lambda pair: pair[1].ms)  # rows of one second keep the file's order
    held, chosen_for = {}, {}
    for n, (index, row) in enumerate(ordered):
        currency = row.price_currency
        if row.kind not in ('buy', 'sell') and currency == '':
            chosen, most = None, SHARE_EPSILON
            for candidate in sorted(held):
                if held[candidate] > most:
                    chosen, most = candidate, held[candidate]
            if chosen is None:
                chosen = next((r.price_currency for _, r in reversed(ordered[:n]) if r.kind in ('buy', 'sell')), None)
            if chosen is None:
                chosen = next((r.price_currency for _, r in ordered[n + 1:] if r.kind in ('buy', 'sell')), None)
            currency = chosen if chosen is not None else ''
        chosen_for[index] = currency
        if row.kind in LEDGER_KINDS:
            now = held.get(currency, F(0))
            held[currency] = now + row.shares if row.kind in ('buy', 'shares-in') else max(F(0), now - row.shares)
    return chosen_for


def held_before(trades, splits, ms):
    """Shares a listing held just before `ms`, with the given splits applied at their times (a split at a
    trade's own time comes before the trade)."""
    pending = sorted(splits, key=lambda s: s['ms'])
    shares, n = F(0), 0
    for t in trades:
        if t['ms'] >= ms:
            break
        while n < len(pending) and pending[n]['ms'] <= t['ms']:
            shares *= pending[n]['factor']
            n += 1
        shares = shares + t['shares'] if t['buy'] else max(F(0), shares - t['shares'])
    while n < len(pending) and pending[n]['ms'] < ms:
        shares *= pending[n]['factor']
        n += 1
    return shares


def clean_ratio(held, after, listed):
    """The split ratio that turns `held` shares into `after`: a whole number from 2 to 100 either way, or
    a ratio the table lists for the company then, to within SHARE_EPSILON shares. None otherwise."""
    if not after > SHARE_EPSILON:
        return None
    raw = after / held
    whole = js_round(raw) if raw >= 1 else js_round(1 / raw)
    options = [F(whole) if raw >= 1 else F(1, whole)] if 2 <= whole <= 100 else []
    return next((f for f in options + listed if abs(held * f - after) <= SHARE_EPSILON), None)


def single_row_ratio(trades, known, first_ms, ms, stated, listed):
    """The ratio a single "Stock split" row states, or None when the file does not pin it down.

    Its "No. of shares" is read both as the shares the split added (negative for a consolidation)
    and as the holding after it, against the holding just before the split's first row. Only clean
    ratios count. When both readings are clean, every piece of evidence that speaks must speak for
    the same one: the table lists one of them then; the sells after the split all match with one and
    not with the other, worth at least MIN_EVIDENCE; the trades either side, each within a week of the
    split, moved in price by one ratio (within SINGLE_SPLIT_PRICE_BAND) and not by the other.
    """
    held = held_before(trades, known, first_ms)
    if not held > SHARE_EPSILON:
        return None
    candidates = []
    for after in (held + stated, stated):
        factor = clean_ratio(held, after, listed)
        if factor is not None and not any(abs(other / factor - 1) < F(1, 10**9) for other in candidates):
            candidates.append(factor)
    if len(candidates) <= 1:
        return candidates[0] if candidates else None

    picks = set()
    in_table = [n for n, f in enumerate(candidates) if any(abs(other / f - 1) < F(1, 10**9) for other in listed)]
    if len(in_table) == 1:
        picks.add(in_table[0])

    position = place_at(trades, ms)
    base = [dict(position=place_at(trades, s['ms']), factor=s['factor']) for s in known]
    outcomes = [replay(trades, factors_of(base + [dict(position=position, factor=f)])) for f in candidates]

    def failing_after(outcome):
        return [i for i in outcome['mismatches'] + [i for i, _ in outcome['shortfalls']] if i >= position]

    for n in range(len(candidates)):
        own, other = failing_after(outcomes[n]), failing_after(outcomes[1 - n])
        if own or not other:
            continue
        if sum((outcomes[n]['matched_cost'].get(i, F(0)) for i in other), F(0)) >= MIN_EVIDENCE:
            picks.add(n)

    b = position - 1
    while b >= 0 and trades[b]['move']:
        b -= 1
    a = position
    while a < len(trades) and trades[a]['move']:
        a += 1
    if b >= 0 and a < len(trades):
        before, after = trades[b], trades[a]
        if before['price'] > 0 and after['price'] > 0 and ms - before['ms'] <= SAME_SPLIT_MS \
                and after['ms'] - ms <= SAME_SPLIT_MS:
            jump = before['price'] / after['price']
            fitting = [n for n, f in enumerate(candidates)
                       if f / SINGLE_SPLIT_PRICE_BAND <= jump <= f * SINGLE_SPLIT_PRICE_BAND]
            if len(fitting) == 1:
                picks.add(fitting[0])

    return candidates[next(iter(picks))] if len(picks) == 1 else None


def single_row_splits(found, chosen_for, members, stated, listed_all):
    """Splits stated by single "Stock split" rows, as the export's own, and how many such rows are unusable.

    The company's single split rows within a minute of the first are one split (a row per listing); it
    is used when every row gives the same ratio, else all its rows are unusable and the table is left to
    cover the split. Rows within a week of a split the close/open rows state are that split.
    `listed_all`: the table's splits for the company that the close/open rows do not state and the user
    did not switch off.
    """
    ordered = sorted(found, key=lambda pair: pair[1].ms)
    groups = []
    for pair in ordered:
        if groups and pair[1].ms - groups[-1][0][1].ms <= PAIR_WINDOW_MS:
            groups[-1].append(pair)
        else:
            groups.append([pair])

    def near(split, ms):
        return abs(split['ms'] - ms) <= SAME_SPLIT_MS

    splits, unusable = [], 0
    for group in groups:
        first_ms, last = group[0][1].ms, group[-1][1]
        if any(near(s, last.ms) for s in stated):
            continue
        listed = [s['factor'] for s in listed_all if near(s, last.ms)]
        known = stated + splits + [s for s in listed_all
                                   if not near(s, last.ms) and not any(near(s, single['ms']) for single in splits)]
        factor = None
        usable = True
        for index, row in group:
            member = next((m for m in members if m['currency'] == chosen_for[index]), None)
            found_factor = None
            if member is not None and row.shares:
                found_factor = single_row_ratio(member['trades'], known, first_ms, last.ms, row.shares, listed)
            if found_factor is None or (factor is not None and abs(found_factor / factor - 1) >= F(1, 10**9)):
                usable = False
                break
            if factor is None:
                factor = found_factor
        if not usable or factor is None:
            unusable += len(group)
            continue
        splits.append(dict(ms=last.ms, day=last.day, factor=factor, ratio=ratio_label(factor)))
    return splits, unusable


def has_fraction(shares):
    """Whether a holding has a fraction of a share."""
    return shares is not None and abs(shares - js_round(shares)) > SHARE_EPSILON


def build_ledger(rows, table, decisions):
    """Every listing's ledger, per company, and the suspected splits the user has not answered.
    Sets `adjusted` (shares in today's units) on every trade and every row moving shares."""
    answered = set(decisions['answers'])
    suspected = []
    found_by_company = OrderedDict()
    unusable_split_rows = 0
    for index, row in enumerate(rows):
        if row.kind == 'split-single':
            if row.pid is None or row.when is None:
                unusable_split_rows += 1
                continue
        elif row.kind not in LEDGER_KINDS or row.pid is None or not row.shares or row.shares <= 0:
            continue
        found_by_company.setdefault(row.pid, []).append((index, row))

    stated_by_company, unusable_pairs = splits_in_export(rows)
    unusable_split_rows += unusable_pairs
    ledger = {}
    for pid, found in found_by_company.items():
        chosen_for = listing_currencies(found)
        by_currency = OrderedDict()
        for index, row in found:
            if row.kind == 'split-single':
                continue
            total = abs(row.amount)
            buy = row.kind == 'buy' or row.move == 'received'
            by_currency.setdefault(chosen_for[index], []).append(dict(
                index=index, buy=buy, move=row.move, shares=row.shares,
                price=F(0) if row.move else row.price or F(0),
                amount=F(0) if row.move else total - row.fee_total if buy else total + row.fee_total,
                result=None if row.move or buy else row.result_base,
                day=row.day, ms=row.ms, in_base=row.in_base))
        singles = [(index, row) for index, row in found if row.kind == 'split-single']
        if not by_currency:
            unusable_split_rows += len(singles)  # nothing held, so no ratio
            continue

        pairs = stated_by_company.get(pid, [])
        # Listings in the order of their names (company|price currency), so nothing depends on which
        # one the file mentions first. Trades oldest first; those sharing a timestamp keep the file's order.
        members = []
        for currency in sorted(by_currency, key=lambda c: '%s|%s' % (pid, c)):
            trades = sorted(by_currency[currency], key=lambda t: t['ms'])
            members.append(dict(
                key='%s|%s' % (pid, currency), pid=pid, currency=currency, trades=trades, decisions=decisions,
                # Trades left out for their currency make the replay meaningless: nothing is inferred from it.
                # Rows moving shares carry no money, so their currency does not matter.
                infer=all(t['move'] or t['in_base'] for t in trades)))
        listed_all = [s for s in splits_in_table(pid, table, pairs)
                      if not is_switched_off(decisions, pid, s['factor'], None, s['day'])]
        from_singles, unusable_singles = single_row_splits(singles, chosen_for, members, pairs, listed_all)
        unusable_split_rows += unusable_singles
        stated = sorted(pairs + from_singles, key=lambda s: s['ms'])
        for member in members:
            member['stated'] = stated

        # A split of the table matters to a company traded on both sides of it, or still held when
        # it happened. A position closed before it and never traded again stays as traded.
        listed = []
        for split in splits_in_table(pid, table, stated):
            if is_switched_off(decisions, pid, split['factor'], None, split['day']):
                continue
            if not any(t['ms'] < split['ms'] for m in members for t in m['trades']):
                continue
            traded_after = any(t['ms'] >= split['ms'] for m in members for t in m['trades'])
            if traded_after or sum((settle(m['trades'], m, listed, False)['outcome']['shares'] for m in members),
                                   F(0)) > SHARE_EPSILON:
                listed.append(split)

        settled = [dict(m, **settle_listing(m['trades'], m, listed)) for m in members]
        share_bracketed_splits(settled)

        ledger[pid] = []
        for listing in settled:
            trades, outcome = listing['trades'], listing['outcome']
            reason = None
            if not listing['infer']:
                reason = 'currency'
            elif outcome['shortfalls']:
                reason = 'shortfall'
            elif outcome['mismatches']:
                reason = 'mismatch'
            # Only a listing that reconciles is asked about price jumps: elsewhere the count is in doubt already.
            jumps = suspected_splits(listing['key'], trades, listing['placed'], outcome, answered) if reason is None else []
            if jumps:
                reason = 'jump'
            elif reason is None and outcome['corporate']:
                reason = 'corporate-action'  # shares moved without a trade: the cost basis is not in the file
            elif reason is None and any(s.get('fractions') and has_fraction(outcome['held_before'].get(s['position']))
                                        for s in listing['placed']):
                reason = 'fraction'  # fractions of a share paid out in cash at the split: what remained is unknown
            suspected += [dict(jump, positionId=pid, currency=listing['currency']) for jump in jumps]
            # Every trade's shares in today's units: multiplied by each split that came after it.
            factors = factors_of(listing['placed'])
            later = [F(1)] * len(trades)
            running = factors.get(len(trades), F(1))
            for n in range(len(trades) - 1, -1, -1):
                later[n] = running
                running *= factors.get(n, F(1))
            for n, t in enumerate(trades):
                rows[t['index']].adjusted = t['shares'] * later[n]
            ledger[pid].append(dict(
                key=listing['key'],
                shares=outcome['shares'], cost=None if reason else outcome['cost'], reason=reason,
                jump=dict(afterDay=jumps[0]['afterDay'], dayKey=jumps[0]['dayKey']) if jumps else None,
                splits=[dict(dayKey=s['dayKey'], afterDay=s['afterDay'], ratio=s['ratio'], source=s['source'],
                             factor=s['factor'])
                        for s in sorted(listing['placed'], key=lambda s: (s['position'], s['dayKey']))],
                missing=sum((short * later[n] for n, short in outcome['shortfalls']), F(0)),
                checked=outcome['checked'], matched=outcome['matched']))
    return ledger, unusable_split_rows, suspected


# ---- positions ---------------------------------------------------------------

def company_splits(listings):
    """A company's splits, oldest first. The same split shows once on each listing it was applied to:
    the same ratio, and the stretches of days it can have happened in overlap. Two splits of one
    listing are always two splits. Where listings disagree on the source, the most trusted one
    describes the split; where its day is only known as a stretch between two trades, each listing
    narrows it and the narrowest stretch is kept."""
    merged = []  # [the split, the listings it was seen on]
    for listing in listings:
        for split in listing['splits']:
            earliest = split['dayKey'] if split['afterDay'] is None else split['afterDay']
            entry = next((e for e in merged if listing['key'] not in e[1]
                          and abs(e[0]['factor'] / split['factor'] - 1) < F(1, 10**9)
                          and (e[0]['dayKey'] if e[0]['afterDay'] is None else e[0]['afterDay']) <= split['dayKey']
                          and earliest <= e[0]['dayKey']), None)
            if entry is None:
                merged.append([dict(split), {listing['key']}])
                continue
            entry[1].add(listing['key'])
            same = entry[0]
            if SOURCE_TRUST.index(split['source']) < SOURCE_TRUST.index(same['source']):
                entry[0] = dict(split)
            elif split['source'] == same['source'] and split['afterDay'] is not None and same['afterDay'] is not None:
                same['dayKey'] = min(same['dayKey'], split['dayKey'])
                same['afterDay'] = max(same['afterDay'], split['afterDay'])
    return sorted((split for split, _ in merged), key=lambda s: s['dayKey'])


def days_between(from_day, to_day):
    return (date(*map(int, to_day.split('-'))) - date(*map(int, from_day.split('-')))).days


def uncovered_dividend_shares(balances, dividends, splits):
    """The most shares a dividend was paid on beyond what the trades show held, in today's units.

    A dividend row states the holding on its record date, at most 120 days before the
    payment. `balances`: (time, shares held after the trade), oldest first.
    """
    worst = F(0)
    for ms, day, stated in dividends:
        start = ms - DIVIDEND_LOOKBACK_DAYS * DAY_MS
        # The most held at any moment of the stretch: what was held going into it, and after each trade in it.
        most = F(0)
        for at, held in balances:
            if at > ms:
                break
            most = held if at < start else max(most, held)
        most = max(most, F(0))
        shares = stated
        for split in splits:
            earliest = split['dayKey'] if split['afterDay'] is None else split['afterDay']
            if earliest > day:
                shares *= split['factor']  # after the payment: restated in full
            elif split['dayKey'] and days_between(split['dayKey'], day) <= DIVIDEND_LOOKBACK_DAYS:
                # May lie between record date and payment: the smaller count gets the benefit of the doubt.
                shares *= min(F(1), split['factor'])
        if shares - most > max(SHARE_EPSILON, shares / 10**6):
            worst = max(worst, shares - most)
    return worst


def millis(when):
    return int(when.timestamp() * 1000)


def calculate(rows, forced_base=None, decisions=None):
    table = read_known_splits()
    decisions = decisions or read_decisions(None)

    counts = OrderedDict()
    for row in rows:
        if row.currency:
            counts[row.currency] = counts.get(row.currency, 0) + 1
    base = forced_base or 'USD'
    if not forced_base:
        top = 0
        for currency, count in counts.items():
            if count > top:
                base, top = currency, count

    for row in rows:
        row.ms = millis(row.when) if row.when else -math.inf
        row.day = row.when.strftime('%Y-%m-%d') if row.when else ''
        row.in_base = row.currency == base
        row.amount = row.total if (row.in_base and row.total is not None) else F(0)
        # A currency conversion with no fee columns states its fee in Total, when the row proves it:
        # both amounts given, Total in the currency converted to and at most 1% of the amount received.
        row.fee_from_total = bool(row.kind == 'conversion' and not row.fees and row.from_amount is not None
                                  and row.to_amount and row.to_currency and row.currency == row.to_currency
                                  and abs(row.total or F(0)) <= abs(row.to_amount) * CONVERSION_FEE_MAX_SHARE)
        row.fee_known = bool(row.fees) or row.fee_from_total
        if row.fee_from_total and row.total:
            row.fees = [(CONVERSION_FEE_NAME, abs(row.total), row.to_currency)]
        row.fee_total = sum((a for _, a, c in row.fees if (c or row.currency) == base), F(0))
        # A zero-price, zero-total sell gives shares up in a takeover paid in shares: no sale.
        if row.kind == 'sell' and row.price == 0 and (row.total or F(0)) == 0:
            row.kind = 'shares-out'
        row.pid = company_of(row, table) if row.kind in POSITION_KINDS else None
        # A share movement without a company or a positive number of shares cannot be used.
        if row.kind in ('shares-in', 'shares-out') and (row.pid is None or not (row.shares and row.shares > 0)):
            row.kind, row.pid = 'other', None
        # How the row moves shares without a trade: received, transferred out, or given up in a takeover.
        row.move = None
        if row.kind == 'shares-in':
            row.move = 'received'
        elif row.kind == 'shares-out':
            row.move = 'takeover' if kind_of(row.action) == 'sell' else 'transferred-out'
        row.result_base = None
        if row.result is not None:
            ok = row.in_base if row.result_currency == '' else row.result_currency == base
            if ok:
                row.result_base = row.result
        row.tax_base = F(0)
        if row.kind == 'dividend' and row.tax:
            if row.tax_currency in ('', base):
                # A negative Total takes a payment back, and its tax with it.
                row.tax_base = -abs(row.tax) if (row.total or F(0)) < 0 else abs(row.tax)
            else:
                native = (row.shares or F(0)) * (row.price or F(0))
                if row.price_currency == row.tax_currency and native > 0 and row.in_base and row.total and row.total > 0:
                    row.tax_base = abs(row.tax) * row.total / native
                else:
                    row.tax_base = None
        row.adjusted = row.shares or F(0)

    order = sorted(range(len(rows)), key=lambda i: (rows[i].ms, i))

    ledger, unusable_split_rows, suspected = build_ledger(rows, table, decisions)

    # ---- positions -----------------------------------------------------------
    positions = OrderedDict()
    for rank, i in enumerate(order):
        row = rows[i]
        if row.pid is None or row.kind not in ('buy', 'sell', 'dividend', 'shares-in', 'shares-out'):
            continue
        p = positions.setdefault(row.pid, dict(
            tickers={}, name='', buyVolume=F(0), buyShares=F(0), buyCount=0, sellVolume=F(0), sellShares=F(0),
            sellCount=0, realizedResult=F(0), dividendsNet=F(0), dividendCount=0, capitalReturned=F(0), start='', end='',
            sharesReceived=F(0), sharesGivenUp=F(0), held=F(0), balances=[], dividends=[]))
        if row.ticker:
            p['tickers'][row.ticker] = rank
        if row.name:
            p['name'] = row.name
        if row.when:
            p['start'] = row.day if not p['start'] or row.day < p['start'] else p['start']
            p['end'] = row.day if not p['end'] or row.day > p['end'] else p['end']
        if row.kind == 'buy':
            p['buyCount'] += 1
            p['buyVolume'] += abs(row.amount)
            p['buyShares'] += row.adjusted
        elif row.kind == 'sell':
            p['sellCount'] += 1
            p['sellVolume'] += abs(row.amount)
            p['sellShares'] += row.adjusted
            p['realizedResult'] += row.result_base or F(0)
        elif row.kind == 'shares-in':
            p['sharesReceived'] += row.adjusted
        elif row.kind == 'shares-out':
            p['sharesGivenUp'] += row.adjusted  # no sale: nothing realised
        else:
            if row.in_base:
                role = dividend_role(row)
                if role == 'capital-return':
                    p['capitalReturned'] += row.amount
                else:
                    p['dividendsNet'] += row.amount
                p['dividendCount'] += role == 'payment'
            # What the dividend was paid on is a fact about the holding, whatever currency it was paid in.
            if row.when and row.shares and row.shares > 0 and pays_on_shares(row):
                p['dividends'].append((row.ms, row.day, row.shares))
        if row.kind != 'dividend' and row.when:
            p['held'] += row.adjusted if row.kind in ('buy', 'shares-in') else -row.adjusted
            p['balances'].append((row.ms, p['held']))

    out_positions = {}
    applied_splits = []
    for pid, p in positions.items():
        own = ledger.get(pid, [])
        reasons = {l['reason'] for l in own if l['reason']}
        if not own:
            reasons.add('untraded')  # dividends, but none of the trades that bought the shares
        splits = company_splits(own)
        # Only where the share count stands: the balances of another partial ledger mean nothing.
        uncovered = uncovered_dividend_shares(p['balances'], p['dividends'], splits) \
            if reasons <= COUNT_STANDS else F(0)
        if uncovered > 0:
            reasons.add('dividend')
        reason = next((r for r in REASON_PRIORITY if r in reasons), None)
        shares = sum((l['shares'] for l in own), F(0))
        quality = 'partial' if reason else ('split-adjusted' if splits else 'verified')
        tickers = sorted(p['tickers'], key=lambda t: -p['tickers'][t])
        ticker = tickers[0] if tickers else pid
        held = shares > SHARE_EPSILON
        cost = None if quality == 'partial' else sum((l['cost'] for l in own), F(0))
        out_positions[pid] = dict(
            ticker=ticker, tickers=sorted(tickers), name=p['name'] or ticker, shares=shares,
            # No shares counted and a share count in doubt: the file cannot say whether any are held.
            status='holding' if held else ('unknown' if reason and reason not in COUNT_STANDS else 'closed'),
            costBasis=cost,
            costPerShare=cost / shares if held and cost is not None else None,
            averageBuyPrice=p['buyVolume'] / p['buyShares'] if p['buyShares'] > 0 else None,
            averageSellPrice=p['sellVolume'] / p['sellShares'] if p['sellShares'] > 0 else None,
            buyVolume=p['buyVolume'], buyShares=p['buyShares'], buyCount=p['buyCount'],
            sellVolume=p['sellVolume'], sellShares=p['sellShares'], sellCount=p['sellCount'],
            netCashFlow=p['buyVolume'] - p['sellVolume'], netShareFlow=p['buyShares'] - p['sellShares'],
            sharesReceived=p['sharesReceived'], sharesGivenUp=p['sharesGivenUp'],
            realizedResult=p['realizedResult'], dividendsNet=p['dividendsNet'], dividendCount=p['dividendCount'],
            capitalReturned=p['capitalReturned'],
            quality=quality, partialReason=reason,
            # The earliest price jump among the listings, when that is what leaves the count unconfirmed.
            priceJump=min((l['jump'] for l in own if l['jump']), key=lambda j: j['dayKey'], default=None)
            if reason == 'jump' else None,
            splits=[dict(dayKey=s['dayKey'], afterDay=s['afterDay'], ratio=s['ratio'], source=s['source'])
                    for s in splits],
            missingShares=sum((l['missing'] for l in own), F(0)) + uncovered,
            sellsChecked=sum(l['checked'] for l in own), sellsMatched=sum(l['matched'] for l in own),
            dateRange=dict(start=p['start'], end=p['end']))
        for s in splits:
            applied_splits.append('%s %s %s %s %s' % (pid, s['afterDay'] or '', s['dayKey'], s['ratio'], s['source']))

    # Suspected splits, oldest first; the nearest ratio is the one suggested.
    def ticker_of(pid):
        return out_positions[pid]['ticker'] if pid in out_positions else pid

    suspected_splits_out = [
        dict(id=s['id'], positionId=s['positionId'], currency=s['currency'], afterDay=s['afterDay'],
             dayKey=s['dayKey'], priceBefore=s['priceBefore'], priceAfter=s['priceAfter'], times=s['times'],
             suggested=ratio_label(s['factors'][0]), candidates=[ratio_label(f) for f in s['factors']])
        for s in sorted(suspected, key=lambda s: (s['dayKey'], ticker_of(s['positionId']), s['id']))]

    # ---- overview ------------------------------------------------------------
    fee_lines = {}
    overview = dict(baseCurrency=base, buyVolume=F(0), sellVolume=F(0), realizedPnL=F(0), dividendsNet=F(0),
                    capitalReturns=dict(total=F(0), count=0),
                    deposits=dict(total=F(0), count=0), withdrawals=dict(total=F(0), count=0),
                    interest=dict(total=F(0), count=0), resultAdjustments=dict(total=F(0), count=0))
    for row in rows:
        if not row.in_base:
            continue
        for name, amount, currency in row.fees:
            if (currency or row.currency) == base:
                fee_lines[name] = fee_lines.get(name, F(0)) + amount
        if row.kind == 'buy':
            overview['buyVolume'] += abs(row.amount)
        elif row.kind == 'sell':
            overview['sellVolume'] += abs(row.amount)
            overview['realizedPnL'] += row.result_base or F(0)
        elif row.kind == 'dividend' and dividend_role(row) == 'capital-return':
            # Capital paid back: cash, not income. The count leaves reversals out.
            overview['capitalReturns']['total'] += row.amount
            overview['capitalReturns']['count'] += row.amount >= 0
        elif row.kind == 'dividend':
            overview['dividendsNet'] += row.amount
        elif row.kind == 'deposit':
            overview['deposits']['total'] += row.amount
            overview['deposits']['count'] += 1
        elif row.kind == 'withdrawal':
            overview['withdrawals']['total'] += abs(row.amount)
            overview['withdrawals']['count'] += 1
        elif row.kind == 'interest':
            overview['interest']['total'] += row.amount
            overview['interest']['count'] += 1
        elif row.kind == 'adjustment':
            # A correction to realised profit, booked as cash and naming no stock.
            overview['resultAdjustments']['total'] += row.amount
            overview['resultAdjustments']['count'] += 1
            overview['realizedPnL'] += row.amount
    overview['netInvested'] = overview['buyVolume'] - overview['sellVolume']
    overview['fees'] = dict(total=sum(fee_lines.values(), F(0)), lines=fee_lines)
    holdings = [p for p in out_positions.values() if p['status'] == 'holding']
    closed = [p for p in out_positions.values() if p['status'] == 'closed']
    overview['holdingsCount'] = len(holdings)
    overview['closedCount'] = len(closed)
    overview['incompleteCount'] = len(out_positions) - len(holdings) - len(closed)
    overview['holdingsCostBasis'] = sum((p['costBasis'] for p in holdings if p['costBasis'] is not None), F(0))
    overview['holdingsWithoutCostBasis'] = sum(1 for p in holdings if p['costBasis'] is None)
    overview['closedResult'] = sum((p['realizedResult'] for p in closed), F(0))

    # ---- trading activity ----------------------------------------------------
    trades = [rows[i] for i in order if rows[i].kind in ('buy', 'sell') and rows[i].when]
    # The rows a period's totals are drawn from: its trades, and the result adjustments booked in it.
    activity = [r for r in rows if r.when and (r.kind in ('buy', 'sell') or (r.kind == 'adjustment' and r.in_base))]

    def trading(subset):
        m = dict(totalTransactions=0, buyCount=0, sellCount=0, totalBuyVolume=F(0), totalSellVolume=F(0),
                 realizedPnL=F(0), resultAdjustments=F(0), sellsWithResult=0, profitableTrades=0, losingTrades=0,
                 breakEvenTrades=0, baseCurrency=base)
        per_position = Counter()
        valued_buys = valued_sells = 0
        for row in subset:
            if row.kind == 'adjustment':
                # Profit, but no trade: it is in no count, share or average.
                m['resultAdjustments'] += row.amount
                m['realizedPnL'] += row.amount
                continue
            if row.kind == 'buy':
                m['buyCount'] += 1
                m['totalBuyVolume'] += abs(row.amount)
                valued_buys += row.in_base
            else:
                m['sellCount'] += 1
                m['totalSellVolume'] += abs(row.amount)
                valued_sells += row.in_base
                if row.result_base is not None:
                    m['sellsWithResult'] += 1
                    m['realizedPnL'] += row.result_base
                    m['profitableTrades'] += row.result_base > 0
                    m['losingTrades'] += row.result_base < 0
                    m['breakEvenTrades'] += row.result_base == 0
            if row.pid:
                per_position[row.pid] += 1

        def per(amount, count):
            return amount / count if count else F(0)

        m['totalTransactions'] = m['buyCount'] + m['sellCount']
        m['netCashFlow'] = m['totalBuyVolume'] - m['totalSellVolume']
        m['buyShare'] = per(F(m['buyCount'] * 100), m['totalTransactions'])
        m['sellShare'] = per(F(m['sellCount'] * 100), m['totalTransactions'])
        m['winRate'] = per(F(m['profitableTrades'] * 100), m['sellsWithResult'])
        m['averageTransactionSize'] = per(m['totalBuyVolume'] + m['totalSellVolume'], valued_buys + valued_sells)
        m['averageBuySize'] = per(m['totalBuyVolume'], valued_buys)
        m['averageSellSize'] = per(m['totalSellVolume'], valued_sells)
        m['mostTradedStock'] = None
        if per_position:
            top = max(per_position.values())
            pid = min((p for p, c in per_position.items() if c == top), key=lambda p: out_positions[p]['ticker'])
            m['mostTradedStock'] = dict(positionId=pid, count=top)
        return m

    def js_weekday(when):
        return (when.weekday() + 1) % 7

    weekdays = [dict(name=n, count=0, buys=0, sells=0, volume=F(0), share=F(0)) for n in WEEKDAYS]
    months = {}
    for row in trades:
        d = weekdays[js_weekday(row.when)]
        d['count'] += 1
        d['buys' if row.kind == 'buy' else 'sells'] += 1
        d['volume'] += abs(row.amount)
        key = row.when.strftime('%Y-%m')
        month = months.setdefault(key, dict(monthKey=key, buys=F(0), sells=F(0), total=F(0)))
        month['buys' if row.kind == 'buy' else 'sells'] += abs(row.amount)
        month['total'] += abs(row.amount)
    for d in weekdays:
        d['share'] = F(d['count'] * 100, len(trades)) if trades else F(0)
    month_list = []
    if months:
        first, last = min(months), max(months)
        y, m = int(first[:4]), int(first[5:])
        while '%04d-%02d' % (y, m) <= last:
            key = '%04d-%02d' % (y, m)
            month_list.append(months.get(key, dict(monthKey=key, buys=F(0), sells=F(0), total=F(0))))
            y, m = (y + 1, 1) if m == 12 else (y, m + 1)

    stats = None
    if trades:
        day_counts = Counter(r.day for r in trades)
        days = sorted(day_counts)
        best_len, best_start, best_end, run_len, run_start = 1, days[0], days[0], 1, days[0]
        for previous, current in zip(days, days[1:]):
            if days_between(previous, current) == 1:
                run_len += 1
            else:
                run_len, run_start = 1, current
            if run_len > best_len:
                best_len, best_start, best_end = run_len, run_start, current
        top_day = min(day_counts, key=lambda k: (-day_counts[k], k))
        month_counts = Counter(r.when.strftime('%Y-%m') for r in trades)
        top_month = min(month_counts, key=lambda k: (-month_counts[k], k))
        favourite = max(range(7), key=lambda n: (weekdays[n]['count'], -n))
        stats = dict(
            longestStreak=dict(days=best_len, startDay=best_start, endDay=best_end),
            busiestDay=dict(count=day_counts[top_day], day=top_day),
            favoriteDay=dict(day=WEEKDAYS[favourite],
                             percentage=js_round(F(weekdays[favourite]['count'] * 100, len(trades)))),
            mostActiveMonth=dict(monthKey=top_month, count=month_counts[top_month]),
            tradesPerActiveDay=float(F(js_round(F(len(trades) * 10, len(days))), 10)))

    years = sorted({r.when.year for r in trades}, reverse=True)

    # ---- dividends -----------------------------------------------------------
    dividend_rows = [rows[i] for i in order if rows[i].kind == 'dividend' and rows[i].in_base]
    capital_rows = [r for r in dividend_rows if dividend_role(r) == 'capital-return']
    capital_returns = dict(total=sum((r.amount for r in capital_rows), F(0)),
                           count=sum(1 for r in capital_rows if r.amount >= 0))
    # Income: payments and the reversals that take them back. Only payments are counted as payments.
    payments = [r for r in dividend_rows if dividend_role(r) != 'capital-return']
    paid = [r for r in payments if dividend_role(r) == 'payment']
    total_tax = sum((r.tax_base or F(0) for r in payments), F(0))
    total_net = sum((r.amount for r in payments), F(0))
    total_gross = total_net + total_tax
    unconverted = sum(1 for r in payments if r.tax_base is None)
    by_stock = OrderedDict()
    for row in payments:
        pid = row.pid or 'unknown'
        s = by_stock.setdefault(pid, dict(gross=F(0), tax=F(0), net=F(0), paymentCount=0, lastDay='', lastPerShare=None))
        tax = row.tax_base or F(0)
        s['gross'] += row.amount + tax
        s['tax'] += tax
        s['net'] += row.amount
        if dividend_role(row) == 'reversal':
            continue
        s['paymentCount'] += 1
        s['lastDay'] = row.day
        if row.price and row.price > 0:
            s['lastPerShare'] = dict(amount=row.price, currency=row.price_currency)
    for s in by_stock.values():
        s['averagePayment'] = s['net'] / s['paymentCount'] if s['paymentCount'] else F(0)
        s['shareOfTotal'] = s['net'] * 100 / total_net if total_net > 0 else F(0)

    def periods(key_of):
        totals = OrderedDict()
        for row in payments:
            if not row.when:
                continue
            key = key_of(row.when)
            entry = totals.setdefault(key, dict(key=key, amount=F(0), cumulative=F(0), paymentCount=0))
            entry['amount'] += row.amount
            entry['paymentCount'] += dividend_role(row) == 'payment'
        ordered = [totals[k] for k in sorted(totals)]
        running = F(0)
        for entry in ordered:
            running += entry['amount']
            entry['cumulative'] = running
        return ordered

    def median(entries):
        """The middle amount of the periods that had a payment; the mean of the middle two when even."""
        amounts = sorted(entry['amount'] for entry in entries)
        if not amounts:
            return F(0)
        half = len(amounts) // 2
        return amounts[half] if len(amounts) % 2 else (amounts[half - 1] + amounts[half]) / 2

    monthly = periods(lambda w: w.strftime('%Y-%m'))
    quarterly = periods(lambda w: '%04d-Q%d' % (w.year, (w.month - 1) // 3 + 1))
    yearly = periods(lambda w: '%04d' % w.year)
    by_year = []
    year_totals = {entry['key']: entry['amount'] for entry in yearly}
    for entry in yearly:
        previous = year_totals.get('%04d' % (int(entry['key']) - 1), F(0))
        by_year.append(dict(year=entry['key'], total=entry['amount'], paymentCount=entry['paymentCount'],
                            growth=(entry['amount'] - previous) * 100 / previous if previous > 0 else None))

    # ---- data quality --------------------------------------------------------
    excluded, ignored, moved, excluded_fees = Counter(), Counter(), Counter(), 0
    conversion_rows = fees_from_total = 0
    for row in rows:
        if row.kind in SPLIT_KINDS or row.kind == 'split-single':
            continue  # used by the ledger, which counts those it cannot use
        if row.move:
            moved['%s %s' % (row.move, row.action or '(no action)')] += 1
        elif row.kind == 'conversion':
            conversion_rows += 1
            if not row.fee_known:
                ignored[row.action or '(no action)'] += 1  # used for its fee alone
                continue
            fees_from_total += row.fee_from_total
            # Fees count from rows in the base currency, in the base currency.
            if any(not row.in_base or (c or base) != base for _, _, c in row.fees):
                excluded_fees += 1
        elif row.kind == 'other':
            ignored[row.action or '(no action)'] += 1
        elif row.kind in MONEY_KINDS:
            if not row.in_base:
                excluded[row.currency] += 1
            elif any(c not in ('', base) for _, _, c in row.fees):
                excluded_fees += 1

    # Cash: what every row adds to or takes from the account, in time order. Rows of the same
    # second are one step, because a file may list a purchase ahead of the deposit that paid for it.
    # Rows the dashboard leaves out may have moved cash too, so with any of them the check is off,
    # as with any currency conversion: it moves cash between currencies at a rate the file does not hold.
    cash_checked = not excluded and not ignored and conversion_rows == 0
    cash_shortfall = None
    if cash_checked:
        steps = {}
        for row in rows:
            if not row.when or not row.in_base or row.kind not in MONEY_KINDS:
                continue
            if row.kind in ('buy', 'withdrawal'):
                change = -abs(row.amount)
            elif row.kind in ('sell', 'deposit'):
                change = abs(row.amount)
            else:
                change = row.amount  # dividends, interest and adjustments can be negative
            steps[row.ms] = steps.get(row.ms, F(0)) + change
        balance = F(0)
        for ms in sorted(steps):
            balance += steps[ms]
            if balance < -CASH_TOLERANCE and (cash_shortfall is None or -balance > cash_shortfall['amount']):
                at = datetime.fromtimestamp(ms / 1000, timezone.utc)
                cash_shortfall = dict(dayKey=at.strftime('%Y-%m-%d'), amount=-balance)
    missing_history = sum(1 for p in out_positions.values() if p['partialReason'] in MISSING_HISTORY)

    dated = [r.when for r in rows if r.when]
    last_day = max(dated).strftime('%Y-%m-%d') if dated else ''

    # Categories an export can be made without, and the longest the file shows a company held:
    # first buy to last sale, or to the file's last day while held.
    row_counts = dict(trades=sum(1 for r in rows if r.kind in ('buy', 'sell')),
                      deposits=sum(1 for r in rows if r.kind == 'deposit'),
                      dividends=sum(1 for r in rows if r.kind == 'dividend'),
                      interest=sum(1 for r in rows if r.kind == 'interest'))
    first_buy, last_sell = {}, {}
    for r in rows:
        if r.pid and r.when and r.kind == 'buy':
            first_buy[r.pid] = min(first_buy.get(r.pid, r.day), r.day)
        if r.pid and r.when and r.kind == 'sell':
            last_sell[r.pid] = max(last_sell.get(r.pid, r.day), r.day)
    longest_holding = 0
    for pid, p in out_positions.items():
        start = first_buy.get(pid)
        end = last_day if p['status'] == 'holding' else last_sell.get(pid) if p['status'] == 'closed' else None
        if start and end and end > start:
            longest_holding = max(longest_holding, days_between(start, end))
    return dict(
        baseCurrency=base,
        rowCount=len(rows),
        dateRange=dict(start=min(dated).strftime('%Y-%m-%d') if dated else '',
                       end=max(dated).strftime('%Y-%m-%d') if dated else ''),
        overview=overview,
        positions=out_positions,
        trading=dict(all=trading(activity),
                     byYear={str(y): trading([r for r in activity if r.when.year == y]) for y in years},
                     weekdays=weekdays, months=month_list),
        stats=stats,
        dividends=dict(totalGross=total_gross, totalTax=total_tax, totalNet=total_net,
                       paymentCount=len(paid),
                       averagePayment=total_net / len(paid) if paid else F(0),
                       taxShare=total_tax * 100 / total_gross if total_gross > 0 else F(0),
                       unconvertedTaxRows=unconverted, byStock=by_stock,
                       byMonth=monthly, byQuarter=quarterly,
                       medianMonth=median(monthly), medianQuarter=median(quarterly),
                       byYear=by_year, capitalReturns=capital_returns),
        quality=dict(excludedCurrencies=dict(excluded), ignoredActions=dict(ignored), shareMovements=dict(moved),
                     appliedSplits=sorted(applied_splits), suspectedSplits=suspected_splits_out,
                     unpairedSplitRows=unusable_split_rows,
                     history=dict(incomplete=cash_shortfall is not None or missing_history > 0,
                                  cashChecked=cash_checked, cashShortfall=cash_shortfall,
                                  positionsMissingHistory=missing_history),
                     categories=dict(row_counts, longestHoldingDays=longest_holding),
                     unconvertedTaxRows=unconverted, excludedFeeRows=excluded_fees,
                     capitalReturnRows=len(capital_rows),
                     taxExemptedRows=sum(1 for r in dividend_rows if is_tax_exempted(r.action)),
                     conversionRows=conversion_rows, conversionFeesFromTotal=fees_from_total))


def js_round(value):
    """Math.round: halves go up."""
    return math.floor(value + F(1, 2))


def plain(value):
    if isinstance(value, F):
        return float(value)
    if isinstance(value, bool):
        return value
    if isinstance(value, dict):
        return {str(k): plain(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [plain(v) for v in value]
    return value


def main(argv):
    forced = None
    decisions = None
    paths = []
    args = list(argv)
    while args:
        arg = args.pop(0)
        if arg.startswith('--base='):
            forced = arg.split('=', 1)[1].upper()
        elif arg == '--decisions' and args:
            decisions = read_decisions(args.pop(0))
        elif arg.startswith('--decisions='):
            decisions = read_decisions(arg.split('=', 1)[1])
        else:
            paths.append(arg)
    if not paths:
        sys.stderr.write(__doc__)
        return 2
    files = [read_file(path) for path in paths]
    rows, conflicts = merge(files, [os.path.basename(p) for p in paths]) if len(files) > 1 else (files[0], [])
    result = calculate(rows, forced, decisions)
    result['merge'] = dict(conflictingDuplicates=conflicts)
    json.dump(plain(result), sys.stdout)
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
