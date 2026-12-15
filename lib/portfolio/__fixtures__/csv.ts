import { buildPortfolio, type Portfolio, type Position, type SplitDecisions } from '@/lib/portfolio'
import { parseTrading212Csv } from '@/lib/portfolio/parse'

/**
 * Builds Trading 212 exports for tests. Every row is synthetic: the real
 * exports hold personal data and are never committed.
 */

/** Columns of a full Trading 212 history export, in the order the broker writes them. */
export const FULL_HEADER = [
  'Action',
  'Time',
  'ISIN',
  'Ticker',
  'Name',
  'Notes',
  'ID',
  'No. of shares',
  'Price / share',
  'Currency (Price / share)',
  'Exchange rate',
  'Result',
  'Currency (Result)',
  'Total',
  'Currency (Total)',
  'Withholding tax',
  'Currency (Withholding tax)',
  'Charge amount',
  'Currency (Charge amount)',
  'Deposit fee',
  'Currency (Deposit fee)',
  'Stamp duty reserve tax',
  'Currency (Stamp duty reserve tax)',
  'Finra fee',
  'Currency conversion fee',
  'Currency (Currency conversion fee)',
  'Currency (Finra fee)'
]

export type Row = Record<string, string | number>

const quote = (value: string | number | undefined): string => {
  const text = value === undefined ? '' : String(value)
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

/** CSV text for the rows, under the given header. */
export function csv(rows: Row[], header: string[] = FULL_HEADER): string {
  return [header.join(','), ...rows.map((row) => header.map((column) => quote(row[column])).join(','))].join('\n')
}

export interface Security {
  isin: string
  ticker: string
  name: string
  /** Price currency. Defaults to the account currency. */
  currency?: string
}

interface TradeOptions {
  /** Account currency per unit of price currency is `1 / rate`, as in the export. Default 1. */
  rate?: number
  /** Extra columns, for example fees. Fee columns in the account currency are counted in `Total`. */
  extra?: Row
  account?: string
}

let nextId = 0
const id = () => `EOF${String(++nextId).padStart(8, '0')}`

const round2 = (value: number) => Math.round(value * 100) / 100

/** The engine's rule for a fee column: its name contains fee, tax, duty or levy, except `Withholding tax`. */
const FEE_NAME = /\b(fee|fees|tax|duty|levy)\b/i

/**
 * Sum of the fee columns given in `extra` that are in the account currency.
 * A fee whose `Currency (…)` column names another currency is left out: the
 * engine cannot convert it either.
 */
function feesIn(extra: Row | undefined, account: string): number {
  let total = 0
  for (const [name, value] of Object.entries(extra ?? {})) {
    if (/^currency\s*\(/i.test(name) || name === 'Withholding tax' || !FEE_NAME.test(name)) continue
    const currency = String(extra?.[`Currency (${name})`] ?? account).toUpperCase()
    if (currency === account.toUpperCase()) total += Math.abs(Number(value))
  }
  return total
}

/** A buy row. `Total = shares × price ÷ rate + fees`, counting every fee column given in `extra`. */
export function buy(time: string, security: Security, shares: number, price: number, options: TradeOptions = {}): Row {
  const account = options.account ?? 'EUR'
  return {
    Action: 'Market buy',
    Time: time,
    ISIN: security.isin,
    Ticker: security.ticker,
    Name: security.name,
    ID: id(),
    'No. of shares': shares,
    'Price / share': price,
    'Currency (Price / share)': security.currency ?? account,
    'Exchange rate': options.rate ?? 1,
    Total: round2((shares * price) / (options.rate ?? 1) + feesIn(options.extra, account)),
    'Currency (Total)': account,
    ...options.extra
  }
}

/**
 * A sell row. `Total = shares × price ÷ rate − fees`, counting every fee
 * column given in `extra`. Pass `''` as the result for a sale whose Result
 * the export leaves empty.
 */
export function sell(
  time: string,
  security: Security,
  shares: number,
  price: number,
  result: number | '',
  options: TradeOptions = {}
): Row {
  const account = options.account ?? 'EUR'
  return {
    Action: 'Market sell',
    Time: time,
    ISIN: security.isin,
    Ticker: security.ticker,
    Name: security.name,
    ID: id(),
    'No. of shares': shares,
    'Price / share': price,
    'Currency (Price / share)': security.currency ?? account,
    'Exchange rate': options.rate ?? 1,
    Result: result,
    'Currency (Result)': result === '' ? '' : account,
    Total: round2((shares * price) / (options.rate ?? 1) - feesIn(options.extra, account)),
    'Currency (Total)': account,
    ...options.extra
  }
}

/** A cash row of any type: `Deposit`, `Withdrawal`, `Interest on cash`, `Result adjustment`, `Card debit`, … */
export function cash(action: string, time: string, total: number, extra: Row = {}): Row {
  return { Action: action, Time: time, ID: id(), Total: total, 'Currency (Total)': 'EUR', ...extra }
}

/**
 * Money paid into the account. A file that buys shares without a deposit
 * before them fails the cash check, so a test that means "a complete history"
 * starts with one.
 */
export function deposit(time: string, amount: number, extra: Row = {}): Row {
  return cash('Deposit', time, amount, extra)
}

export interface DividendOptions {
  /** Shares the dividend was paid on. Default 10. */
  shares?: number
  /** Net amount per share, in `currency`. */
  perShare?: number
  currency?: string
  tax?: number
  taxCurrency?: string
  action?: string
}

/** A dividend row: `Total` is the net amount received in the account currency. Dividend rows carry no ID. */
export function dividend(time: string, security: Security, net: number, options: DividendOptions = {}): Row {
  return {
    Action: options.action ?? 'Dividend (Dividend)',
    Time: time,
    ISIN: security.isin,
    Ticker: security.ticker,
    Name: security.name,
    'No. of shares': options.shares ?? 10,
    'Price / share': options.perShare ?? net / (options.shares ?? 10),
    'Currency (Price / share)': options.currency ?? 'EUR',
    Total: net,
    'Currency (Total)': 'EUR',
    'Withholding tax': options.tax ?? '',
    'Currency (Withholding tax)': options.tax === undefined ? '' : options.taxCurrency ?? 'EUR'
  }
}

/**
 * One half of a stock split as the export writes it: `Stock split close`
 * states the whole holding before the split, `Stock split open` the holding
 * after. Neither row has a price or a total.
 */
export function splitRow(action: 'Stock split close' | 'Stock split open', time: string, security: Security, shares: number | ''): Row {
  return {
    Action: action,
    Time: time,
    ISIN: security.isin,
    Ticker: security.ticker,
    Name: security.name,
    ID: id(),
    'No. of shares': shares
  }
}

/** Both halves of a split, a second apart: the close row first, as the export usually writes them. */
export function splitRows(time: string, security: Security, sharesBefore: number, sharesAfter: number): Row[] {
  const [day, clock] = time.split(' ')
  const [hours, minutes, seconds] = clock.split(':').map(Number)
  const next = [hours, minutes, seconds + 1].map((part) => String(part).padStart(2, '0')).join(':')
  return [
    splitRow('Stock split close', time, security, sharesBefore),
    splitRow('Stock split open', `${day} ${next}`, security, sharesAfter)
  ]
}

/**
 * Parses the rows as an uploaded file would be and builds the portfolio. Fails the test on a parse error.
 * @param splitDecisions What the user has answered about stock splits, as `buildPortfolio` takes it.
 */
export function load(
  rows: Row[],
  header: string[] = FULL_HEADER,
  forcedBaseCurrency?: string,
  splitDecisions?: SplitDecisions
): Portfolio {
  const parsed = parseTrading212Csv(csv(rows, header))
  if (parsed.errors.length > 0) throw new Error(parsed.errors.join('\n'))
  return buildPortfolio(parsed.transactions, forcedBaseCurrency, splitDecisions)
}

/** `load` with the user's answers about stock splits. */
export function loadWith(rows: Row[], splitDecisions: SplitDecisions): Portfolio {
  return load(rows, FULL_HEADER, undefined, splitDecisions)
}

/** The position with this id, or a failed test. */
export function position(portfolio: Portfolio, positionId: string): Position {
  const found = portfolio.positions.find((candidate) => candidate.id === positionId)
  if (!found) throw new Error(`No position ${positionId}`)
  return found
}

export const ACME = { isin: 'XX0000000001', ticker: 'ACME', name: 'Acme Corp' }
export const GLOBEX = { isin: 'XX0000000002', ticker: 'GLBX', name: 'Globex' }

/** The columns a `Currency conversion` row fills besides `Total`, as seen in exports. */
export const CONVERSION_COLUMNS = [
  'Currency conversion from amount',
  'Currency (Currency conversion from amount)',
  'Currency conversion to amount',
  'Currency (Currency conversion to amount)'
]

/** `FULL_HEADER` with the conversion columns. */
export const CONVERSION_HEADER = [...FULL_HEADER, ...CONVERSION_COLUMNS]

/**
 * A `Currency conversion` row: `from` converted into `to`, the fee charged
 * stated in `Total` in the currency converted to. Override any column with `extra`.
 */
export function conversion(time: string, from: [number, string], to: [number, string], fee: number, extra: Row = {}): Row {
  return {
    Action: 'Currency conversion',
    Time: time,
    ID: id(),
    Total: fee,
    'Currency (Total)': to[1],
    'Currency conversion from amount': from[0],
    'Currency (Currency conversion from amount)': from[1],
    'Currency conversion to amount': to[0],
    'Currency (Currency conversion to amount)': to[1],
    ...extra
  }
}

/**
 * A row that moves shares without a trade: `Stock distribution`, `Spin off`,
 * `Transfer in`, `Transfer out`, … How Trading 212 fills price, currency and
 * total on these rows is not known, so they are left empty unless `extra`
 * sets them.
 */
export function shareMovement(action: string, time: string, security: Security, shares: number, extra: Row = {}): Row {
  return {
    Action: action,
    Time: time,
    ISIN: security.isin,
    Ticker: security.ticker,
    Name: security.name,
    ID: id(),
    'No. of shares': shares,
    ...extra
  }
}

/** The shares given up in a takeover paid in shares: a sell at price 0 for a total of 0, with no Result. */
export function takeover(time: string, security: Security, shares: number, options: TradeOptions = {}): Row {
  return sell(time, security, shares, 0, '', options)
}

/**
 * The single `Stock split` row of older exports. `No. of shares` most likely
 * states the shares the split added (negative for a consolidation).
 */
export function singleSplitRow(time: string, security: Security, shares: number, extra: Row = {}): Row {
  return shareMovement('Stock split', time, security, shares, extra)
}

export const APPLE = { isin: 'US0378331005', ticker: 'AAPL', name: 'Apple', currency: 'USD' }
export const NVIDIA = { isin: 'US67066G1040', ticker: 'NVDA', name: 'NVIDIA', currency: 'USD' }
