import { buildPortfolio, type Portfolio, type Position } from '@/lib/portfolio'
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

interface Security {
  isin: string
  ticker: string
  name: string
  /** Price currency. Defaults to the account currency. */
  currency?: string
}

interface TradeOptions {
  /** Account currency per unit of price currency is `1 / rate`, as in the export. Default 1. */
  rate?: number
  /** Extra columns, for example fees. */
  extra?: Row
  account?: string
}

let nextId = 0
const id = () => `EOF${String(++nextId).padStart(8, '0')}`

const round2 = (value: number) => Math.round(value * 100) / 100

/** A buy row. `Total = shares × price ÷ rate`, plus any `Currency conversion fee` given in `extra`. */
export function buy(time: string, security: Security, shares: number, price: number, options: TradeOptions = {}): Row {
  const account = options.account ?? 'EUR'
  const fee = Number(options.extra?.['Currency conversion fee'] ?? 0)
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
    Total: round2((shares * price) / (options.rate ?? 1) + fee),
    'Currency (Total)': account,
    ...options.extra
  }
}

/** A sell row. `Total = shares × price ÷ rate`, less any `Currency conversion fee` given in `extra`. */
export function sell(
  time: string,
  security: Security,
  shares: number,
  price: number,
  result: number,
  options: TradeOptions = {}
): Row {
  const account = options.account ?? 'EUR'
  const fee = Number(options.extra?.['Currency conversion fee'] ?? 0)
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
    'Currency (Result)': account,
    Total: round2((shares * price) / (options.rate ?? 1) - fee),
    'Currency (Total)': account,
    ...options.extra
  }
}

/** Parses the rows as an uploaded file would be and builds the portfolio. Fails the test on a parse error. */
export function load(rows: Row[], header: string[] = FULL_HEADER, forcedBaseCurrency?: string): Portfolio {
  const parsed = parseTrading212Csv(csv(rows, header))
  if (parsed.errors.length > 0) throw new Error(parsed.errors.join('\n'))
  return buildPortfolio(parsed.transactions, forcedBaseCurrency)
}

/** The position with this id, or a failed test. */
export function position(portfolio: Portfolio, positionId: string): Position {
  const found = portfolio.positions.find((candidate) => candidate.id === positionId)
  if (!found) throw new Error(`No position ${positionId}`)
  return found
}

export const ACME = { isin: 'XX0000000001', ticker: 'ACME', name: 'Acme Corp' }
export const GLOBEX = { isin: 'XX0000000002', ticker: 'GLBX', name: 'Globex' }
