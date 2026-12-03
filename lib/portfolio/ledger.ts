import type { NormalizedTransaction } from '@/types/trading212'
import { resultInBase } from './normalize'
import type { Listing, PartialReason, StockSplit } from './types'

/**
 * The share ledger.
 *
 * Trading 212 reports the profit of each sell in the Result column, computed
 * at average cost per listing (one ISIN in one price currency), before fees:
 *
 *   Result = (Total + fees) − shares sold × average cost
 *   average cost = Σ (Total − fees) of buys ÷ shares held
 *
 * Replaying a listing's trades the same way reproduces every Result to the
 * cent. That makes the Result column a check on the share count: when a stock
 * split is missing from the export, the replayed average cost is wrong by the
 * split ratio and the sells stop matching. A split is inferred only when both
 * the price jumps by a standard ratio between two trades and applying that
 * ratio makes every sell match. If the sells still do not match, the file is
 * missing history and the listing is marked partial; nothing is guessed.
 */

/** Largest difference accepted between a replayed profit and the Result column, in base currency. */
export const RESULT_TOLERANCE = 0.03

/** Balances smaller than this are zero. Trading 212 share quantities carry at most 10 decimals. */
export const SHARE_EPSILON = 1e-7

/** Split ratios considered when inferring a split (and their reciprocals for consolidations). */
const SPLIT_RATIOS = [2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 15, 20, 25, 30, 40, 50, 100]

/** How far the price jump between two trades may sit from the split ratio (as a multiple). */
const PRICE_BAND = 1.5

const MAX_INFERRED_SPLITS = 5

interface Trade {
  /** Index into the transactions array. */
  index: number
  isBuy: boolean
  shares: number
  price: number
  /** Buys: cost before fees. Sells: proceeds before fees. */
  amount: number
  /** Sells: the Result column in base currency, when usable. */
  result: number | null
  dayKey: string
  sortKey: number
  inBaseCurrency: boolean
}

interface Replay {
  shares: number
  cost: number
  /** Shares sold beyond what was held, in the units of the time. */
  shortfalls: { tradeIndex: number; shares: number }[]
  /** Index (in the listing's trades) of each sell that does not match its Result. */
  mismatches: number[]
  sellsChecked: number
  sellsMatched: number
  /** Index of the first sell that failed (shortfall or mismatch), or -1. */
  firstBad: number
  /** Index of the last sell that matched before `firstBad`, or -1. */
  lastGoodBeforeBad: number
}

/** A split applied to the holdings just before trade `position` of a listing. */
type SplitMap = Map<number, number>

function replay(trades: Trade[], splits: SplitMap): Replay {
  let shares = 0
  let cost = 0
  const shortfalls: Replay['shortfalls'] = []
  const mismatches: number[] = []
  let sellsChecked = 0
  let sellsMatched = 0
  let firstBad = -1
  let lastGood = -1
  let lastGoodBeforeBad = -1

  const markBad = (i: number) => {
    if (firstBad === -1) {
      firstBad = i
      lastGoodBeforeBad = lastGood
    }
  }

  trades.forEach((trade, i) => {
    const factor = splits.get(i)
    if (factor !== undefined) shares *= factor

    if (trade.isBuy) {
      shares += trade.shares
      cost += trade.amount
      return
    }

    if (shares < trade.shares - SHARE_EPSILON) {
      shortfalls.push({ tradeIndex: i, shares: trade.shares - shares })
      markBad(i)
      shares = 0
      cost = 0
      return
    }

    const averageCost = shares > 0 ? cost / shares : 0
    const costOfSold = averageCost * trade.shares
    if (trade.result !== null) {
      sellsChecked++
      if (Math.abs(trade.amount - costOfSold - trade.result) <= RESULT_TOLERANCE) {
        sellsMatched++
        lastGood = i
      } else {
        mismatches.push(i)
        markBad(i)
      }
    }
    cost -= costOfSold
    shares -= trade.shares
    if (shares < SHARE_EPSILON) {
      shares = 0
      cost = 0
    }
  })

  // A split dated after the listing's last trade still changes what is held now.
  const trailing = splits.get(trades.length)
  if (trailing !== undefined) shares *= trailing

  return { shares, cost, shortfalls, mismatches, sellsChecked, sellsMatched, firstBad, lastGoodBeforeBad }
}

const badCount = (result: Replay) => result.mismatches.length + result.shortfalls.length

function ratioLabel(factor: number): string {
  if (factor >= 1) {
    const rounded = Math.round(factor)
    if (Math.abs(factor - rounded) < 1e-9) return `${rounded}:1`
  } else {
    const inverse = Math.round(1 / factor)
    if (Math.abs(1 / factor - inverse) < 1e-9) return `1:${inverse}`
  }
  return `${Number(factor.toFixed(4))}:1`
}

/**
 * Looks for one missing split that explains the first sell that does not match.
 * Returns the position and factor, or null when no candidate fits.
 */
function inferSplit(trades: Trade[], splits: SplitMap, current: Replay): { position: number; factor: number } | null {
  const firstBad = current.firstBad
  if (firstBad < 1) return null

  let best: { position: number; factor: number; remaining: number; distance: number } | null = null
  for (let position = Math.max(1, current.lastGoodBeforeBad + 1); position <= firstBad; position++) {
    if (splits.has(position)) continue
    const before = trades[position - 1].price
    const after = trades[position].price
    if (!(before > 0) || !(after > 0)) continue
    const jump = before / after

    for (const ratio of SPLIT_RATIOS) {
      for (const factor of [ratio, 1 / ratio]) {
        if (jump < factor / PRICE_BAND || jump > factor * PRICE_BAND) continue
        const candidate = new Map(splits)
        candidate.set(position, factor)
        const result = replay(trades, candidate)
        // The sell that exposed the problem must now match.
        if (result.firstBad !== -1 && result.firstBad <= firstBad) continue
        const remaining = badCount(result)
        const distance = Math.abs(Math.log(jump / factor))
        if (
          best === null ||
          remaining < best.remaining ||
          (remaining === best.remaining && distance < best.distance)
        ) {
          best = { position, factor, remaining, distance }
        }
      }
    }
  }
  return best ? { position: best.position, factor: best.factor } : null
}

interface ExplicitSplit {
  sortKey: number
  dayKey: string
  factor: number
}

/**
 * Pairs `Stock split close` rows (the whole holding before) with the
 * `Stock split open` rows that follow them (the holding after). A split is a
 * property of the security, so each distinct split applies to every listing.
 */
function explicitSplits(transactions: NormalizedTransaction[]): Map<string, ExplicitSplit[]> {
  const byPosition = new Map<string, NormalizedTransaction[]>()
  for (const transaction of transactions) {
    if (transaction.kind !== 'split-close' && transaction.kind !== 'split-open') continue
    if (!transaction.positionId || !transaction.when) continue
    const rows = byPosition.get(transaction.positionId) ?? []
    rows.push(transaction)
    byPosition.set(transaction.positionId, rows)
  }

  const out = new Map<string, ExplicitSplit[]>()
  for (const [positionId, rows] of byPosition) {
    rows.sort((a, b) => a.when!.sortKey - b.when!.sortKey)
    const splits: ExplicitSplit[] = []
    const pendingCloses: NormalizedTransaction[] = []
    for (const row of rows) {
      if (row.kind === 'split-close') {
        pendingCloses.push(row)
        continue
      }
      const close = pendingCloses.shift()
      const before = close?.['No. of shares']
      const after = row['No. of shares']
      if (!close || !(typeof before === 'number' && before > 0) || !(typeof after === 'number' && after > 0)) continue
      const factor = after / before
      if (Math.abs(factor - 1) < 1e-9) continue
      const when = row.when!
      const duplicate = splits.some(
        (split) => split.dayKey === when.dayKey && Math.abs(split.factor / factor - 1) < 1e-6
      )
      if (!duplicate) splits.push({ sortKey: when.sortKey, dayKey: when.dayKey, factor })
    }
    if (splits.length > 0) out.set(positionId, splits)
  }
  return out
}

export interface LedgerResult {
  listings: Listing[]
  /** `adjustedShares` for each trade, by index into the transactions array. */
  adjustedShares: Map<number, number>
}

/** Builds every listing's ledger from the normalised transactions. */
export function buildLedger(transactions: NormalizedTransaction[]): LedgerResult {
  const tradesByListing = new Map<string, { positionId: string; currency: string; trades: Trade[] }>()

  transactions.forEach((transaction, index) => {
    if (transaction.kind !== 'buy' && transaction.kind !== 'sell') return
    if (!transaction.positionId) return
    const shares = transaction['No. of shares']
    if (typeof shares !== 'number' || !(shares > 0)) return

    const currency = (transaction['Currency (Price / share)'] ?? '').trim().toUpperCase()
    const key = `${transaction.positionId}|${currency}`
    const isBuy = transaction.kind === 'buy'
    const total = Math.abs(transaction.totalInBaseCurrency)
    const fees = transaction.feesInBaseCurrency

    let listing = tradesByListing.get(key)
    if (!listing) {
      listing = { positionId: transaction.positionId, currency, trades: [] }
      tradesByListing.set(key, listing)
    }
    listing.trades.push({
      index,
      isBuy,
      shares,
      price: transaction['Price / share'] ?? 0,
      amount: isBuy ? total - fees : total + fees,
      result: isBuy ? null : resultInBase(transaction),
      dayKey: transaction.when?.dayKey ?? '',
      sortKey: transaction.when?.sortKey ?? Number.NEGATIVE_INFINITY,
      inBaseCurrency: transaction.inBaseCurrency
    })
  })

  const exported = explicitSplits(transactions)
  const listings: Listing[] = []
  const adjustedShares = new Map<number, number>()

  for (const [key, { positionId, currency, trades }] of tradesByListing) {
    // Array.prototype.sort is stable: trades sharing a timestamp keep file order.
    trades.sort((a, b) => a.sortKey - b.sortKey)

    const exportedSplits: SplitMap = new Map()
    const exportedDays = new Map<number, string>()
    for (const split of exported.get(positionId) ?? []) {
      const next = trades.findIndex((trade) => trade.sortKey >= split.sortKey)
      const position = next === -1 ? trades.length : next
      // Nothing is held before the listing's first trade, so an earlier split changes nothing.
      if (position === 0) continue
      exportedSplits.set(position, (exportedSplits.get(position) ?? 1) * split.factor)
      exportedDays.set(position, split.dayKey)
    }

    const hasOtherCurrency = trades.some((trade) => !trade.inBaseCurrency)
    let splits: SplitMap = new Map(exportedSplits)
    let result = replay(trades, splits)

    if (!hasOtherCurrency) {
      const withInferred: SplitMap = new Map(splits)
      let attempt = result
      for (let i = 0; i < MAX_INFERRED_SPLITS && badCount(attempt) > 0; i++) {
        const found = inferSplit(trades, withInferred, attempt)
        if (!found) break
        withInferred.set(found.position, found.factor)
        attempt = replay(trades, withInferred)
      }
      // All or nothing: inferred splits are kept only when the whole listing then reconciles.
      if (badCount(attempt) === 0 && withInferred.size > splits.size) {
        splits = withInferred
        result = attempt
      }
    }

    let partialReason: PartialReason | null = null
    if (hasOtherCurrency) partialReason = 'currency'
    else if (result.shortfalls.length > 0) partialReason = 'shortfall'
    else if (result.mismatches.length > 0) partialReason = 'mismatch'

    // Restate every trade's shares in today's units.
    const factorAfter: number[] = new Array(trades.length).fill(1)
    let running = splits.get(trades.length) ?? 1
    for (let i = trades.length - 1; i >= 0; i--) {
      factorAfter[i] = running
      const factor = splits.get(i)
      if (factor !== undefined) running *= factor
    }
    trades.forEach((trade, i) => adjustedShares.set(trade.index, trade.shares * factorAfter[i]))

    const stockSplits: StockSplit[] = [...splits.entries()]
      .sort(([a], [b]) => a - b)
      .map(([position, factor]) => ({
        dayKey: exportedDays.get(position) ?? trades[position]?.dayKey ?? '',
        factor,
        ratio: ratioLabel(factor),
        source: exportedSplits.has(position) ? 'export' as const : 'inferred' as const
      }))

    listings.push({
      key,
      positionId,
      currency,
      shares: result.shares,
      costBasis: partialReason ? null : result.cost,
      quality: partialReason ? 'partial' : stockSplits.length > 0 ? 'split-adjusted' : 'verified',
      partialReason,
      splits: stockSplits,
      missingShares: result.shortfalls.reduce(
        (sum, shortfall) => sum + shortfall.shares * factorAfter[shortfall.tradeIndex],
        0
      ),
      sellsChecked: result.sellsChecked,
      sellsMatched: result.sellsMatched
    })
  }

  return { listings, adjustedShares }
}
