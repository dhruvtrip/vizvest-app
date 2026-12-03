import type { NormalizedTransaction, Trading212Transaction } from '@/types/trading212'
import { buildLedger } from './ledger'
import { detectBaseCurrency, feesOf, normalizeTransactions } from './normalize'
import { buildPositions } from './positions'
import type { DataQuality, Portfolio } from './types'

export * from './types'
export { detectBaseCurrency, getCurrencySummary, resultInBase } from './normalize'
export { RESULT_TOLERANCE, SHARE_EPSILON } from './ledger'

const MONEY_KINDS = new Set(['buy', 'sell', 'dividend', 'deposit', 'withdrawal', 'interest'])

function assessQuality(transactions: NormalizedTransaction[], baseCurrency: string): Omit<DataQuality, 'inferredSplits'> {
  const excluded = new Map<string, number>()
  const ignored = new Map<string, number>()
  let unconvertedTaxRows = 0
  let excludedFeeRows = 0

  for (const transaction of transactions) {
    if (transaction.kind === 'other') {
      const action = transaction.Action || '(no action)'
      ignored.set(action, (ignored.get(action) ?? 0) + 1)
      continue
    }
    if (!MONEY_KINDS.has(transaction.kind)) continue

    if (!transaction.inBaseCurrency) {
      const currency = (transaction['Currency (Total)'] ?? '').trim().toUpperCase()
      excluded.set(currency, (excluded.get(currency) ?? 0) + 1)
      continue
    }
    if (transaction.kind === 'dividend' && transaction.withholdingTaxInBaseCurrency === null) unconvertedTaxRows++
    if (feesOf(transaction).some((fee) => fee.currency !== '' && fee.currency !== baseCurrency)) excludedFeeRows++
  }

  const byCount = <T extends { rowCount: number }>(a: T, b: T) => b.rowCount - a.rowCount
  return {
    excludedCurrencies: [...excluded].map(([currency, rowCount]) => ({ currency, rowCount })).sort(byCount),
    ignoredActions: [...ignored].map(([action, rowCount]) => ({ action, rowCount })).sort(byCount),
    unconvertedTaxRows,
    excludedFeeRows
  }
}

/**
 * Turns the rows of one or more Trading 212 exports into the model every
 * dashboard view reads: normalised transactions, positions and a list of
 * anything that could not be used in full.
 *
 * @param forcedBaseCurrency Use this base currency instead of detecting it.
 */
export function buildPortfolio(raw: Trading212Transaction[], forcedBaseCurrency?: string): Portfolio {
  const baseCurrency = forcedBaseCurrency?.trim().toUpperCase() || detectBaseCurrency(raw)
  const transactions = normalizeTransactions(raw ?? [], baseCurrency)

  const { listings, adjustedShares } = buildLedger(transactions)
  for (const [index, shares] of adjustedShares) transactions[index].adjustedShares = shares

  const positions = buildPositions(transactions, listings, baseCurrency)

  let start = ''
  let end = ''
  for (const transaction of transactions) {
    const day = transaction.when?.dayKey
    if (!day) continue
    if (!start || day < start) start = day
    if (!end || day > end) end = day
  }

  return {
    baseCurrency,
    transactions,
    positions,
    dateRange: { start, end },
    quality: {
      ...assessQuality(transactions, baseCurrency),
      inferredSplits: positions.flatMap((position) =>
        position.splits
          .filter((split) => split.source === 'inferred')
          .map((split) => ({
            positionId: position.id,
            ticker: position.ticker,
            name: position.name,
            dayKey: split.dayKey,
            ratio: split.ratio
          }))
      )
    }
  }
}
