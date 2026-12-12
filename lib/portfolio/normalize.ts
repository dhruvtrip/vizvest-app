import type { FeeEntry, NormalizedTransaction, Trading212Transaction } from '@/types/trading212'
import { classifyAction, type TransactionKind } from '@/lib/transaction-utils'
import { knownSecurityForIsin } from './known-splits'
import { parseTimestamp } from './time'

export const DEFAULT_BASE_CURRENCY = 'USD'

const upper = (value: unknown): string => (typeof value === 'string' ? value.trim().toUpperCase() : '')

/**
 * The account's base currency: the most common `Currency (Total)`.
 * Ties go to the currency seen first, so the answer never depends on Map order.
 */
export function detectBaseCurrency(transactions: Trading212Transaction[]): string {
  const counts = new Map<string, number>()
  for (const transaction of transactions ?? []) {
    const currency = upper(transaction['Currency (Total)'])
    if (currency) counts.set(currency, (counts.get(currency) ?? 0) + 1)
  }
  let best = DEFAULT_BASE_CURRENCY
  let bestCount = 0
  for (const [currency, count] of counts) {
    if (count > bestCount) {
      best = currency
      bestCount = count
    }
  }
  return best
}

/** How many rows use each `Currency (Total)`. */
export function getCurrencySummary(transactions: Trading212Transaction[]): Record<string, number> {
  const summary: Record<string, number> = {}
  for (const transaction of transactions ?? []) {
    const currency = upper(transaction['Currency (Total)'])
    if (currency) summary[currency] = (summary[currency] ?? 0) + 1
  }
  return summary
}

/** The row's fee columns. Rows built without the CSV parser fall back to the conversion fee field. */
export function feesOf(transaction: Trading212Transaction): FeeEntry[] {
  if (transaction.fees) return transaction.fees
  const fee = transaction['Currency conversion fee']
  if (typeof fee !== 'number' || fee === 0) return []
  return [{
    name: 'Currency conversion fee',
    amount: Math.abs(fee),
    currency: upper(transaction['Currency (Currency conversion fee)'])
  }]
}

/**
 * Withholding tax on a dividend row, in the base currency.
 *
 * Newer exports state it in the base currency. Older ones state it in the
 * share's currency, and the row's `Exchange rate` follows a different
 * convention from trade rows. So the factor is taken from the row itself:
 * the net amount received in base currency (`Total`) over the net amount in
 * the share's currency (`shares × price`). Returns null when the row does not
 * hold enough to do that.
 *
 * A row with a negative Total takes back an earlier payment, and the tax with
 * it: its tax is negative.
 */
export function withholdingTaxInBase(transaction: Trading212Transaction, baseCurrency: string): number | null {
  const tax = transaction['Withholding tax']
  if (typeof tax !== 'number' || tax === 0) return 0

  const taxCurrency = upper(transaction['Currency (Withholding tax)'])
  if (taxCurrency === '' || taxCurrency === baseCurrency) return transaction.Total < 0 ? -Math.abs(tax) : Math.abs(tax)

  const shares = transaction['No. of shares']
  const price = transaction['Price / share']
  const priceCurrency = upper(transaction['Currency (Price / share)'])
  const inShareCurrency = typeof shares === 'number' && typeof price === 'number' ? shares * price : 0
  const rowIsInBase = upper(transaction['Currency (Total)']) === baseCurrency
  if (priceCurrency !== taxCurrency || !(inShareCurrency > 0) || !rowIsInBase || !(transaction.Total > 0)) {
    return null
  }
  return Math.abs(tax) * (transaction.Total / inShareCurrency)
}

/**
 * The company a row belongs to: its ISIN, or `ticker:<TICKER>` without one.
 * An ISIN can change (after a consolidation, say) and exports show the one in
 * force on the day they were made, so two files can name the same share
 * differently. ISINs the split table knows as one security map to its current one.
 */
function positionIdOf(transaction: Trading212Transaction): string | null {
  const isin = typeof transaction.ISIN === 'string' ? transaction.ISIN.trim() : ''
  if (isin) return knownSecurityForIsin(isin)?.isins[0] ?? isin
  const ticker = typeof transaction.Ticker === 'string' ? transaction.Ticker.trim() : ''
  return ticker ? `ticker:${ticker}` : null
}

/** Kinds of row that belong to a company. */
const POSITION_KINDS: ReadonlySet<TransactionKind> = new Set([
  'buy', 'sell', 'dividend', 'split-close', 'split-open', 'split-single', 'shares-in', 'shares-out'
])

/**
 * What a row is, from its action and, where the action alone does not say,
 * its figures.
 * - A sell at price 0 for a total of 0 is not a sale: Trading 212 exports the
 *   shares given up in a takeover paid in shares that way. It is `shares-out`.
 * - A share movement (`shares-in`, `shares-out`) that names no company or no
 *   positive number of shares cannot be used, and is `other`: a cash transfer
 *   between accounts, say.
 */
export function kindOf(transaction: Trading212Transaction): TransactionKind {
  const kind = classifyAction(transaction.Action)
  const shares = transaction['No. of shares']
  if (kind === 'sell' && transaction['Price / share'] === 0 && transaction.Total === 0) return 'shares-out'
  if (kind === 'shares-in' || kind === 'shares-out') {
    if (!positionIdOf(transaction) || typeof shares !== 'number' || !(shares > 0)) return 'other'
  }
  return kind
}

/**
 * Classifies every row and expresses it in the base currency.
 * Rows in another account currency are kept but flagged, and count for nothing
 * in money terms: the export has no rate that would convert them exactly.
 */
export function normalizeTransactions(
  transactions: Trading212Transaction[],
  baseCurrency: string
): NormalizedTransaction[] {
  return transactions.map((transaction) => {
    const kind = kindOf(transaction)
    const rowCurrency = upper(transaction['Currency (Total)'])
    const inBaseCurrency = rowCurrency === baseCurrency
    const shares = transaction['No. of shares']

    let feesInBaseCurrency = 0
    for (const fee of feesOf(transaction)) {
      if ((fee.currency || rowCurrency) === baseCurrency) feesInBaseCurrency += fee.amount
    }

    return {
      ...transaction,
      kind,
      when: parseTimestamp(transaction.Time),
      detectedBaseCurrency: baseCurrency,
      inBaseCurrency,
      totalInBaseCurrency: inBaseCurrency && typeof transaction.Total === 'number' ? transaction.Total : 0,
      positionId: POSITION_KINDS.has(kind) ? positionIdOf(transaction) : null,
      feesInBaseCurrency,
      withholdingTaxInBaseCurrency: kind === 'dividend' ? withholdingTaxInBase(transaction, baseCurrency) : 0,
      adjustedShares: typeof shares === 'number' ? shares : 0
    }
  })
}

/**
 * A sell's Result in the base currency, or null when the row has none or
 * states it in another currency.
 */
export function resultInBase(transaction: NormalizedTransaction): number | null {
  if (typeof transaction.Result !== 'number') return null
  const currency = upper(transaction['Currency (Result)'])
  if (currency === '' ? !transaction.inBaseCurrency : currency !== transaction.detectedBaseCurrency) return null
  return transaction.Result
}
