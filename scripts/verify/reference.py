#!/usr/bin/env python3
"""Independent reference calculation for the Vizvest dashboard.

Reads one or more Trading 212 history exports and prints, as JSON, every
figure the dashboard shows. It is written from the calculation rules, not
ported from the TypeScript in lib/portfolio, and uses exact arithmetic
(fractions) throughout. scripts/verify/parity.test.ts runs both and compares
them field by field.

Usage:  python3 scripts/verify/reference.py export.csv [more.csv ...]
        (several files are merged and de-duplicated, as an upload of several files is)

Rules
-----
* Base currency: the most common "Currency (Total)". Rows in another currency
  count for nothing in money terms.
* Buy volume = sum of Total on buys; sell volume = sum of Total on sells.
* Realised profit = sum of the Result column on sells.
* Fees = every column whose name contains fee, tax, duty or levy, except
  Withholding tax.
* Dividends: Total is the net received. Withholding tax is used as is when it
  is in the base currency, otherwise multiplied by Total / (shares x price).
  Year-on-year growth compares with the calendar year before.
* Shares: an average-cost ledger per (ISIN, price currency). A sell must
  satisfy  Result = (Total + fees) - shares x average cost  within 0.03.
  A missing stock split is accepted only when the price jumps by a standard
  ratio between two trades and the ratio makes every sell of the listing match.
"""
import csv
import json
import math
import re
import sys
from collections import Counter, OrderedDict, defaultdict
from datetime import datetime, timedelta, timezone
from fractions import Fraction as F

TOLERANCE = F(3, 100)
SHARE_EPSILON = F(1, 10**7)
RATIOS = [2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 15, 20, 25, 30, 40, 50, 100]
PRICE_BAND = 1.5
MAX_INFERRED = 5

BUYS = {'market buy', 'limit buy', 'stop buy', 'stop limit buy'}
SELLS = {'market sell', 'limit sell', 'stop sell', 'stop limit sell'}
INTEREST = {'interest on cash', 'lending interest'}
MONEY_KINDS = {'buy', 'sell', 'dividend', 'deposit', 'withdrawal', 'interest'}
NOT_A_FEE = {'Price / share', 'Result', 'Total', 'Withholding tax', 'Charge amount'}
WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

NUMBER = re.compile(r'[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?')
TIME = re.compile(r'\s*(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?\s*(Z|[+-]\d{2}:?\d{2})?\s*')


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
    return 'other'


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
        row.fees = []
        for name in names:
            if name in NOT_A_FEE or re.match(r'(?i)currency\s*\(', name):
                continue
            if not re.search(r'(?i)\b(fee|fees|tax|duty|levy)\b', name):
                continue
            amount = number(cell.get(name))
            if amount:
                row.fees.append((name, abs(amount), currency_of(name)))
        rows.append(row)
    return rows


def merge(files):
    """Rows with the same ID are one row. Rows without an ID are duplicates only across files."""
    kept, seen_ids, known = [], set(), Counter()
    for rows in files:
        in_file = Counter()
        for row in rows:
            if row.id:
                if row.id in seen_ids:
                    continue
                seen_ids.add(row.id)
                kept.append(row)
                continue
            key = (row.time_text, row.action, row.ticker, row.shares, row.total, row.currency)
            in_file[key] += 1
            if in_file[key] > known[key]:
                kept.append(row)
        for key, count in in_file.items():
            known[key] = max(known[key], count)
    return kept


def replay(trades, splits):
    shares, cost = F(0), F(0)
    shortfalls, mismatches = [], []
    checked = matched = 0
    first_bad, last_good, last_good_before_bad = -1, -1, -1
    for i, t in enumerate(trades):
        if i in splits:
            shares *= splits[i]
        if t['buy']:
            shares += t['shares']
            cost += t['amount']
            continue
        if shares < t['shares'] - SHARE_EPSILON:
            shortfalls.append((i, t['shares'] - shares))
            if first_bad == -1:
                first_bad, last_good_before_bad = i, last_good
            shares, cost = F(0), F(0)
            continue
        average = cost / shares if shares > 0 else F(0)
        sold_cost = average * t['shares']
        if t['result'] is not None:
            checked += 1
            if abs(t['amount'] - sold_cost - t['result']) <= TOLERANCE:
                matched += 1
                last_good = i
            else:
                mismatches.append(i)
                if first_bad == -1:
                    first_bad, last_good_before_bad = i, last_good
        cost -= sold_cost
        shares -= t['shares']
        if shares < SHARE_EPSILON:
            shares, cost = F(0), F(0)
    if len(trades) in splits:
        shares *= splits[len(trades)]
    return dict(shares=shares, cost=cost, shortfalls=shortfalls, mismatches=mismatches, checked=checked,
                matched=matched, first_bad=first_bad, last_good_before_bad=last_good_before_bad,
                bad=len(shortfalls) + len(mismatches))


def infer_split(trades, splits, current):
    first_bad = current['first_bad']
    if first_bad < 1:
        return None
    best = None
    for position in range(max(1, current['last_good_before_bad'] + 1), first_bad + 1):
        if position in splits:
            continue
        before, after = trades[position - 1]['price'], trades[position]['price']
        if not before or not after or before <= 0 or after <= 0:
            continue
        jump = float(before / after)
        for ratio in RATIOS:
            for factor in (F(ratio), F(1, ratio)):
                if jump < float(factor) / PRICE_BAND or jump > float(factor) * PRICE_BAND:
                    continue
                candidate = dict(splits)
                candidate[position] = factor
                outcome = replay(trades, candidate)
                if outcome['first_bad'] != -1 and outcome['first_bad'] <= first_bad:
                    continue
                distance = abs(math.log(jump / float(factor)))
                if best is None or outcome['bad'] < best[0] or (outcome['bad'] == best[0] and distance < best[1]):
                    best = (outcome['bad'], distance, position, factor)
    return (best[2], best[3]) if best else None


def ratio_label(factor):
    if factor >= 1 and factor.denominator == 1:
        return '%d:1' % factor.numerator
    if factor < 1 and factor.numerator == 1:
        return '1:%d' % factor.denominator
    return '%s:1' % (('%.4f' % float(factor)).rstrip('0').rstrip('.'))


def position_id(row):
    return row.isin or ('ticker:' + row.ticker if row.ticker else None)


def millis(when):
    return int(when.timestamp() * 1000)


def calculate(rows, forced_base=None):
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
        row.in_base = row.currency == base
        row.amount = row.total if (row.in_base and row.total is not None) else F(0)
        row.fee_total = sum((a for _, a, c in row.fees if (c or row.currency) == base), F(0))
        row.pid = position_id(row) if row.kind in ('buy', 'sell', 'dividend', 'split-close', 'split-open') else None
        row.result_base = None
        if row.result is not None:
            ok = row.in_base if row.result_currency == '' else row.result_currency == base
            if ok:
                row.result_base = row.result
        row.tax_base = F(0)
        if row.kind == 'dividend' and row.tax:
            if row.tax_currency in ('', base):
                row.tax_base = abs(row.tax)
            else:
                native = (row.shares or F(0)) * (row.price or F(0))
                if row.price_currency == row.tax_currency and native > 0 and row.in_base and row.total and row.total > 0:
                    row.tax_base = abs(row.tax) * row.total / native
                else:
                    row.tax_base = None
        row.adjusted = row.shares or F(0)

    order = sorted(range(len(rows)), key=lambda i: (millis(rows[i].when) if rows[i].when else -math.inf, i))

    # ---- explicit split rows -------------------------------------------------
    explicit = defaultdict(list)
    pending = defaultdict(list)
    for i in order:
        row = rows[i]
        if row.pid is None or row.when is None:
            continue
        if row.kind == 'split-close':
            pending[row.pid].append(row)
        elif row.kind == 'split-open' and pending[row.pid]:
            close = pending[row.pid].pop(0)
            if close.shares and close.shares > 0 and row.shares and row.shares > 0:
                factor = row.shares / close.shares
                day = row.when.strftime('%Y-%m-%d')
                if factor != 1 and not any(d == day and f == factor for _, d, f in explicit[row.pid]):
                    explicit[row.pid].append((millis(row.when), day, factor))

    # ---- listings ------------------------------------------------------------
    listings = OrderedDict()
    for i in order:
        row = rows[i]
        if row.kind not in ('buy', 'sell') or row.pid is None or not row.shares or row.shares <= 0:
            continue
        key = (row.pid, row.price_currency)
        total = abs(row.amount)
        listings.setdefault(key, []).append(dict(
            index=i, buy=row.kind == 'buy', shares=row.shares, price=row.price or F(0),
            amount=total - row.fee_total if row.kind == 'buy' else total + row.fee_total,
            result=None if row.kind == 'buy' else row.result_base,
            day=row.when.strftime('%Y-%m-%d') if row.when else '',
            ms=millis(row.when) if row.when else -math.inf, in_base=row.in_base))

    listing_out = defaultdict(list)
    for (pid, _currency), trades in listings.items():
        exported, exported_day = {}, {}
        for ms, day, factor in explicit.get(pid, []):
            position = next((n for n, t in enumerate(trades) if t['ms'] >= ms), len(trades))
            if position == 0:
                continue
            exported[position] = exported.get(position, F(1)) * factor
            exported_day[position] = day
        other_currency = any(not t['in_base'] for t in trades)
        splits = dict(exported)
        outcome = replay(trades, splits)
        if not other_currency:
            trial, attempt = dict(splits), outcome
            for _ in range(MAX_INFERRED):
                if attempt['bad'] == 0:
                    break
                found = infer_split(trades, trial, attempt)
                if not found:
                    break
                trial[found[0]] = found[1]
                attempt = replay(trades, trial)
            if attempt['bad'] == 0 and len(trial) > len(splits):
                splits, outcome = trial, attempt
        reason = None
        if other_currency:
            reason = 'currency'
        elif outcome['shortfalls']:
            reason = 'shortfall'
        elif outcome['mismatches']:
            reason = 'mismatch'
        after = [F(1)] * len(trades)
        running = splits.get(len(trades), F(1))
        for n in range(len(trades) - 1, -1, -1):
            after[n] = running
            running *= splits.get(n, F(1))
        for n, t in enumerate(trades):
            rows[t['index']].adjusted = t['shares'] * after[n]
        listing_out[pid].append(dict(
            shares=outcome['shares'], cost=None if reason else outcome['cost'], reason=reason,
            splits=[dict(dayKey=exported_day.get(p) or (trades[p]['day'] if p < len(trades) else ''),
                         ratio=ratio_label(f), source='export' if p in exported else 'inferred')
                    for p, f in sorted(splits.items())],
            missing=sum((s * after[n] for n, s in outcome['shortfalls']), F(0))))

    # ---- positions -----------------------------------------------------------
    positions = OrderedDict()
    for rank, i in enumerate(order):
        row = rows[i]
        if row.pid is None or row.kind not in ('buy', 'sell', 'dividend'):
            continue
        p = positions.setdefault(row.pid, dict(
            tickers={}, name='', buyVolume=F(0), buyShares=F(0), buyCount=0, sellVolume=F(0), sellShares=F(0),
            sellCount=0, realizedResult=F(0), dividendsNet=F(0), dividendCount=0, start='', end=''))
        if row.ticker:
            p['tickers'][row.ticker] = rank
        if row.name:
            p['name'] = row.name
        if row.when:
            day = row.when.strftime('%Y-%m-%d')
            p['start'] = day if not p['start'] or day < p['start'] else p['start']
            p['end'] = day if not p['end'] or day > p['end'] else p['end']
        if row.kind == 'buy':
            p['buyCount'] += 1
            p['buyVolume'] += abs(row.amount)
            p['buyShares'] += row.adjusted
        elif row.kind == 'sell':
            p['sellCount'] += 1
            p['sellVolume'] += abs(row.amount)
            p['sellShares'] += row.adjusted
            p['realizedResult'] += row.result_base or F(0)
        elif row.in_base:
            p['dividendCount'] += 1
            p['dividendsNet'] += row.amount

    priority = ['shortfall', 'mismatch', 'currency', 'untraded']
    out_positions = {}
    inferred_notes = []
    for pid, p in positions.items():
        own = listing_out.get(pid, [])
        reasons = {l['reason'] for l in own if l['reason']}
        if not own:
            reasons.add('untraded')
        reason = next((r for r in priority if r in reasons), None)
        splits = []
        for l in own:
            for s in l['splits']:
                if not any(o['dayKey'] == s['dayKey'] and o['ratio'] == s['ratio'] for o in splits):
                    splits.append(s)
        splits.sort(key=lambda s: s['dayKey'])
        shares = sum((l['shares'] for l in own), F(0))
        quality = 'partial' if reason else ('split-adjusted' if splits else 'verified')
        tickers = sorted(p['tickers'], key=lambda t: -p['tickers'][t])
        ticker = tickers[0] if tickers else pid
        out_positions[pid] = dict(
            ticker=ticker, tickers=sorted(tickers), name=p['name'] or ticker, shares=shares,
            status='holding' if shares > SHARE_EPSILON else 'closed',
            costBasis=None if quality == 'partial' else sum((l['cost'] for l in own), F(0)),
            buyVolume=p['buyVolume'], buyShares=p['buyShares'], buyCount=p['buyCount'],
            sellVolume=p['sellVolume'], sellShares=p['sellShares'], sellCount=p['sellCount'],
            netCashFlow=p['buyVolume'] - p['sellVolume'], netShareFlow=p['buyShares'] - p['sellShares'],
            realizedResult=p['realizedResult'], dividendsNet=p['dividendsNet'], dividendCount=p['dividendCount'],
            quality=quality, partialReason=reason, splits=splits,
            missingShares=sum((l['missing'] for l in own), F(0)),
            dateRange=dict(start=p['start'], end=p['end']))
        for s in splits:
            if s['source'] == 'inferred':
                inferred_notes.append('%s %s %s' % (pid, s['dayKey'], s['ratio']))

    # ---- overview ------------------------------------------------------------
    fee_lines = {}
    overview = dict(baseCurrency=base, buyVolume=F(0), sellVolume=F(0), realizedPnL=F(0), dividendsNet=F(0),
                    deposits=dict(total=F(0), count=0), withdrawals=dict(total=F(0), count=0),
                    interest=dict(total=F(0), count=0))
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
    overview['netInvested'] = overview['buyVolume'] - overview['sellVolume']
    overview['fees'] = dict(total=sum(fee_lines.values(), F(0)), lines=fee_lines)
    traded = [p for p in out_positions.values() if p['buyCount'] + p['sellCount'] > 0]
    overview['holdingsCount'] = sum(1 for p in traded if p['status'] == 'holding')
    overview['closedCount'] = sum(1 for p in traded if p['status'] == 'closed')

    # ---- trading activity ----------------------------------------------------
    trades = [rows[i] for i in order if rows[i].kind in ('buy', 'sell') and rows[i].when]

    def trading(subset):
        m = dict(totalTransactions=0, buyCount=0, sellCount=0, totalBuyVolume=F(0), totalSellVolume=F(0),
                 realizedPnL=F(0), sellsWithResult=0, profitableTrades=0, losingTrades=0, breakEvenTrades=0,
                 baseCurrency=base)
        per_position = Counter()
        valued_buys = valued_sells = 0
        for row in subset:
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

    weekdays = [dict(name=n, count=0, buys=0, sells=0, volume=F(0)) for n in WEEKDAYS]
    months = {}
    for row in trades:
        d = weekdays[js_weekday(row.when)]
        d['count'] += 1
        d['buys' if row.kind == 'buy' else 'sells'] += 1
        d['volume'] += abs(row.amount)
        key = row.when.strftime('%Y-%m')
        month = months.setdefault(key, dict(monthKey=key, buys=F(0), sells=F(0)))
        month['buys' if row.kind == 'buy' else 'sells'] += abs(row.amount)
    month_list = []
    if months:
        first, last = min(months), max(months)
        y, m = int(first[:4]), int(first[5:])
        while '%04d-%02d' % (y, m) <= last:
            key = '%04d-%02d' % (y, m)
            month_list.append(months.get(key, dict(monthKey=key, buys=F(0), sells=F(0))))
            y, m = (y + 1, 1) if m == 12 else (y, m + 1)

    stats = None
    if trades:
        day_counts = Counter(r.when.strftime('%Y-%m-%d') for r in trades)
        days = sorted(day_counts)
        best_len, best_start, best_end, run_len, run_start = 1, days[0], days[0], 1, days[0]
        for previous, current in zip(days, days[1:]):
            gap = (datetime.strptime(current, '%Y-%m-%d') - datetime.strptime(previous, '%Y-%m-%d')).days
            if gap == 1:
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
    payments = [rows[i] for i in order if rows[i].kind == 'dividend' and rows[i].in_base]
    by_stock = OrderedDict()
    for row in payments:
        pid = row.pid or 'unknown'
        s = by_stock.setdefault(pid, dict(gross=F(0), tax=F(0), net=F(0), paymentCount=0, lastDay='', lastPerShare=None))
        tax = row.tax_base or F(0)
        s['gross'] += row.amount + tax
        s['tax'] += tax
        s['net'] += row.amount
        s['paymentCount'] += 1
        s['lastDay'] = row.when.strftime('%Y-%m-%d') if row.when else ''
        if row.price and row.price > 0:
            s['lastPerShare'] = dict(amount=row.price, currency=row.price_currency)

    def periods(key_of):
        totals = OrderedDict()
        for row in payments:
            if not row.when:
                continue
            key = key_of(row.when)
            entry = totals.setdefault(key, dict(key=key, amount=F(0), cumulative=F(0), paymentCount=0))
            entry['amount'] += row.amount
            entry['paymentCount'] += 1
        ordered = [totals[k] for k in sorted(totals)]
        running = F(0)
        for entry in ordered:
            running += entry['amount']
            entry['cumulative'] = running
        return ordered

    yearly = periods(lambda w: '%04d' % w.year)
    by_year = []
    year_totals = {entry['key']: entry['amount'] for entry in yearly}
    for entry in yearly:
        previous = year_totals.get('%04d' % (int(entry['key']) - 1), F(0))
        by_year.append(dict(year=entry['key'], total=entry['amount'], paymentCount=entry['paymentCount'],
                            growth=(entry['amount'] - previous) * 100 / previous if previous > 0 else None))
    total_tax = sum((r.tax_base or F(0) for r in payments), F(0))
    total_net = sum((r.amount for r in payments), F(0))
    unconverted = sum(1 for r in payments if r.tax_base is None)

    # ---- data quality --------------------------------------------------------
    excluded, ignored, excluded_fees = Counter(), Counter(), 0
    for row in rows:
        if row.kind == 'other':
            ignored[row.action or '(no action)'] += 1
        elif row.kind in MONEY_KINDS:
            if not row.in_base:
                excluded[row.currency] += 1
            elif any(c not in ('', base) for _, _, c in row.fees):
                excluded_fees += 1

    dated = [r.when for r in rows if r.when]
    return dict(
        baseCurrency=base,
        rowCount=len(rows),
        dateRange=dict(start=min(dated).strftime('%Y-%m-%d') if dated else '',
                       end=max(dated).strftime('%Y-%m-%d') if dated else ''),
        overview=overview,
        positions=out_positions,
        trading=dict(all=trading(trades),
                     byYear={str(y): trading([r for r in trades if r.when.year == y]) for y in years},
                     weekdays=weekdays, months=month_list),
        stats=stats,
        dividends=dict(totalGross=total_net + total_tax, totalTax=total_tax, totalNet=total_net,
                       paymentCount=len(payments), unconvertedTaxRows=unconverted, byStock=by_stock,
                       byMonth=periods(lambda w: w.strftime('%Y-%m')),
                       byQuarter=periods(lambda w: '%04d-Q%d' % (w.year, (w.month - 1) // 3 + 1)),
                       byYear=by_year),
        quality=dict(excludedCurrencies=dict(excluded), ignoredActions=dict(ignored),
                     inferredSplits=sorted(inferred_notes), unconvertedTaxRows=unconverted,
                     excludedFeeRows=excluded_fees))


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
    paths = []
    for arg in argv:
        if arg.startswith('--base='):
            forced = arg.split('=', 1)[1].upper()
        else:
            paths.append(arg)
    if not paths:
        sys.stderr.write(__doc__)
        return 2
    files = [read_file(path) for path in paths]
    rows = merge(files) if len(files) > 1 else files[0]
    json.dump(plain(calculate(rows, forced)), sys.stdout)
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
