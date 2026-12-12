import type { NormalizedTransaction, Trading212Transaction } from '@/types/trading212'
import { isTaxExemptedDividend } from '@/lib/transaction-utils'
import { dividendRole } from './income'
import { buildLedger, movementOf, ratioLabel } from './ledger'
import { conversionFeeFromTotal, conversionFeeKnown, detectBaseCurrency, feesOf, normalizeTransactions } from './normalize'
import { buildPositions } from './positions'
import { compareText } from './text'
import { daysBetween } from './time'
import type {
  DataQuality,
  ExportCategories,
  HistoryCheck,
  Portfolio,
  Position,
  ShareMovement,
  SplitDecisions,
  SplitRatio,
  SuspectedSplit
} from './types'

export * from './types'
export {
  CONVERSION_FEE_MAX_SHARE,
  CONVERSION_FEE_NAME,
  detectBaseCurrency,
  getCurrencySummary,
  resultInBase
} from './normalize'
export {
  MIN_SPLIT_EVIDENCE,
  PRICE_JUMP_MAX_GAP_DAYS,
  PRICE_JUMP_MIN_RATIO,
  RESULT_TOLERANCE,
  SHARE_EPSILON
} from './ledger'
export { DIVIDEND_LOOKBACK_DAYS } from './positions'

const MONEY_KINDS = new Set(['buy', 'sell', 'dividend', 'deposit', 'withdrawal', 'interest', 'adjustment'])

/** Kinds the engine recognises but does not use yet: reported like unknown rows. */
/** Split rows: used by the ledger, which counts those it cannot use (`unpairedSplitRows`). */
const SPLIT_KINDS: ReadonlySet<NormalizedTransaction['kind']> = new Set(['split-close', 'split-open', 'split-single'])

/**
 * How far below zero the running cash balance may dip before it counts as
 * proof of missing history. Amounts are rounded to the cent row by row, so a
 * long file can drift by a few cents.
 */
export const CASH_TOLERANCE = 1

/**
 * What each kind of row does to the account's cash: +1 adds its Total, -1
 * takes it away. Share movements and split rows move no cash.
 */
const CASH_DIRECTION: Partial<Record<NormalizedTransaction['kind'], 1 | -1>> = {
  buy: -1,
  sell: 1,
  dividend: 1,
  interest: 1,
  deposit: 1,
  adjustment: 1,
  withdrawal: -1
}

/**
 * Replays the account's cash. An account cannot spend money it does not have,
 * so a balance that goes below zero means the file starts after the account
 * did: the money was paid in before its first row.
 */
function cashShortfall(transactions: NormalizedTransaction[]): HistoryCheck['cashShortfall'] {
  // Rows sharing a second are netted first: the file may list a purchase ahead of the deposit that paid for it.
  const moments = new Map<number, { dayKey: string; change: number }>()
  for (const transaction of transactions) {
    const direction = CASH_DIRECTION[transaction.kind]
    if (!direction || !transaction.when || !transaction.inBaseCurrency) continue
    const signed = transaction.kind === 'dividend' || transaction.kind === 'adjustment' || transaction.kind === 'interest'
      ? transaction.totalInBaseCurrency
      : direction * Math.abs(transaction.totalInBaseCurrency)
    const moment = moments.get(transaction.when.sortKey) ?? { dayKey: transaction.when.dayKey, change: 0 }
    moment.change += signed
    moments.set(transaction.when.sortKey, moment)
  }

  let balance = 0
  let lowest: HistoryCheck['cashShortfall'] = null
  for (const [, moment] of [...moments].sort(([a], [b]) => a - b)) {
    balance += moment.change
    if (balance < -CASH_TOLERANCE && (lowest === null || -balance > lowest.amount)) {
      lowest = { dayKey: moment.dayKey, amount: -balance }
    }
  }
  return lowest
}

/**
 * Partial reasons that prove rows are missing from the file. `jump`,
 * `currency`, `corporate-action` and `fraction` do not: the rows are there,
 * the file just cannot settle a figure from them.
 */
const MISSING_HISTORY = new Set(['shortfall', 'mismatch', 'dividend', 'untraded'])

/** Rows of each category an export can leave out, and how long the file shows shares held. */
function exportCategories(transactions: NormalizedTransaction[], positions: Position[], lastDay: string): ExportCategories {
  const rowCounts = { trades: 0, deposits: 0, dividends: 0, interest: 0 }
  const firstBuy = new Map<string, string>()
  const lastSell = new Map<string, string>()
  for (const { kind, positionId, when } of transactions) {
    if (kind === 'buy' || kind === 'sell') rowCounts.trades++
    else if (kind === 'deposit') rowCounts.deposits++
    else if (kind === 'dividend') rowCounts.dividends++
    else if (kind === 'interest') rowCounts.interest++
    if (!positionId || !when) continue
    const day = when.dayKey
    if (kind === 'buy' && (!firstBuy.has(positionId) || day < firstBuy.get(positionId)!)) firstBuy.set(positionId, day)
    if (kind === 'sell' && (!lastSell.has(positionId) || day > lastSell.get(positionId)!)) lastSell.set(positionId, day)
  }
  let longestHoldingDays = 0
  for (const position of positions) {
    const from = firstBuy.get(position.id)
    const to = position.status === 'holding' ? lastDay : position.status === 'closed' ? lastSell.get(position.id) : undefined
    if (from && to && to > from) longestHoldingDays = Math.max(longestHoldingDays, daysBetween(from, to))
  }
  return { ...rowCounts, longestHoldingDays }
}

function checkHistory(
  transactions: NormalizedTransaction[],
  positions: Position[],
  quality: Pick<DataQuality, 'excludedCurrencies' | 'ignoredActions' | 'conversionRows'>
): HistoryCheck {
  // Rows the dashboard leaves out may have moved cash, so the balance means nothing with any of them present.
  // Nor with a currency conversion: it moves cash between currencies, and the file holds no rate between them.
  const cashChecked =
    quality.excludedCurrencies.length === 0 && quality.ignoredActions.length === 0 && quality.conversionRows === 0
  const shortfall = cashChecked ? cashShortfall(transactions) : null
  const positionsMissingHistory = positions.filter(
    (position) => position.partialReason !== null && MISSING_HISTORY.has(position.partialReason)
  ).length
  return {
    incomplete: shortfall !== null || positionsMissingHistory > 0,
    cashChecked,
    cashShortfall: shortfall,
    positionsMissingHistory
  }
}

type RowQuality = Pick<
  DataQuality,
  | 'excludedCurrencies'
  | 'ignoredActions'
  | 'unconvertedTaxRows'
  | 'excludedFeeRows'
  | 'capitalReturnRows'
  | 'taxExemptedRows'
  | 'conversionRows'
  | 'conversionFeesFromTotal'
  | 'shareMovements'
>

function assessQuality(transactions: NormalizedTransaction[], baseCurrency: string): RowQuality {
  const excluded = new Map<string, number>()
  const ignored = new Map<string, number>()
  const moved = new Map<string, ShareMovement>()
  let unconvertedTaxRows = 0
  let excludedFeeRows = 0
  let capitalReturnRows = 0
  let taxExemptedRows = 0
  let conversionRows = 0
  let conversionFeesFromTotal = 0

  for (const transaction of transactions) {
    // Split rows are used by the ledger; those it cannot use are counted there.
    if (SPLIT_KINDS.has(transaction.kind)) continue
    const movement = movementOf(transaction)
    if (movement) {
      const action = transaction.Action || '(no action)'
      const entry = moved.get(`${movement}|${action}`) ?? { action, kind: movement, rowCount: 0 }
      entry.rowCount++
      moved.set(`${movement}|${action}`, entry)
      continue
    }
    // A conversion is used for its fee alone; one whose fee is not known is reported like an unknown row.
    if (transaction.kind === 'conversion' && conversionFeeKnown(transaction)) {
      conversionRows++
      if (conversionFeeFromTotal(transaction)) conversionFeesFromTotal++
      // Fees are counted from rows in the base currency, in the base currency.
      const fees = feesOf(transaction)
      if (fees.some((fee) => !transaction.inBaseCurrency || (fee.currency || baseCurrency) !== baseCurrency)) excludedFeeRows++
      continue
    }
    if (transaction.kind === 'conversion') conversionRows++
    if (transaction.kind === 'other' || transaction.kind === 'conversion') {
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
    if (transaction.kind === 'dividend') {
      // Capital returned is in no dividend figure, so neither is its tax.
      if (dividendRole(transaction) === 'capital-return') capitalReturnRows++
      else if (transaction.withholdingTaxInBaseCurrency === null) unconvertedTaxRows++
      if (isTaxExemptedDividend(transaction.Action)) taxExemptedRows++
    }
    if (feesOf(transaction).some((fee) => fee.currency !== '' && fee.currency !== baseCurrency)) excludedFeeRows++
  }

  const byCount = <T extends { rowCount: number }>(a: T, b: T) => b.rowCount - a.rowCount
  return {
    excludedCurrencies: [...excluded].map(([currency, rowCount]) => ({ currency, rowCount })).sort(byCount),
    ignoredActions: [...ignored].map(([action, rowCount]) => ({ action, rowCount })).sort(byCount),
    shareMovements: [...moved.values()].sort(byCount),
    unconvertedTaxRows,
    excludedFeeRows,
    capitalReturnRows,
    taxExemptedRows,
    conversionRows,
    conversionFeesFromTotal
  }
}

/**
 * Turns the rows of one or more Trading 212 exports into the model every
 * dashboard view reads: normalised transactions, positions and a list of
 * anything that could not be used in full.
 *
 * @param forcedBaseCurrency Use this base currency instead of detecting it.
 * @param splitDecisions What the user has said about stock splits: suspected
 *   splits confirmed or rejected, applied ones switched off.
 */
export function buildPortfolio(
  raw: Trading212Transaction[],
  forcedBaseCurrency?: string,
  splitDecisions?: SplitDecisions
): Portfolio {
  const baseCurrency = forcedBaseCurrency?.trim().toUpperCase() || detectBaseCurrency(raw)
  const transactions = normalizeTransactions(raw ?? [], baseCurrency)

  const { listings, adjustedShares, unpairedSplitRows, priceJumps } = buildLedger(transactions, splitDecisions)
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

  const rowQuality = assessQuality(transactions, baseCurrency)
  const byId = new Map(positions.map((position) => [position.id, position]))
  const asRatio = (factor: number): SplitRatio => ({ factor, ratio: ratioLabel(factor) })
  return {
    baseCurrency,
    transactions,
    positions,
    dateRange: { start, end },
    quality: {
      ...rowQuality,
      appliedSplits: positions
        .flatMap((position) =>
          position.splits.map((split) => ({
            ...split,
            positionId: position.id,
            ticker: position.ticker,
            name: position.name
          }))
        )
        .sort((a, b) => compareText(a.dayKey, b.dayKey) || compareText(a.ticker, b.ticker)),
      suspectedSplits: priceJumps
        .map(({ factors, positionId, ...jump }): SuspectedSplit => {
          const position = byId.get(positionId)
          return {
            ...jump,
            positionId,
            ticker: position?.ticker ?? positionId,
            name: position?.name ?? positionId,
            suggested: asRatio(factors[0]),
            candidates: factors.map(asRatio)
          }
        })
        .sort((a, b) => compareText(a.dayKey, b.dayKey) || compareText(a.ticker, b.ticker) || compareText(a.id, b.id)),
      unpairedSplitRows,
      history: checkHistory(transactions, positions, rowQuality),
      categories: exportCategories(transactions, positions, end)
    }
  }
}
