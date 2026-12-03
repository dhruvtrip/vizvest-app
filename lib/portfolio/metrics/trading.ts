import type { NormalizedTransaction } from '@/types/trading212'
import { resultInBase } from '../normalize'
import { compareText } from '../text'
import { daysBetween } from '../time'
import type { Position } from '../types'

export const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

export interface TradingMetrics {
  /** Every buy and sell, whatever its currency. */
  totalTransactions: number
  buyCount: number
  sellCount: number
  totalBuyVolume: number
  totalSellVolume: number
  netCashFlow: number
  /** Result of the sells, plus any result adjustments among the rows. */
  realizedPnL: number
  /** Result adjustments among the rows, counted in `realizedPnL`. */
  resultAdjustments: number
  /** Buys and sells as a share of all trades, 0 to 100. */
  buyShare: number
  sellShare: number
  /** Sells whose Result is stated in the base currency: the sells a win rate can be judged on. */
  sellsWithResult: number
  profitableTrades: number
  losingTrades: number
  /** Sells with a Result of exactly zero. */
  breakEvenTrades: number
  /** Share of `sellsWithResult` with a positive Result, 0 to 100. */
  winRate: number
  /**
   * Volume per trade. Trades in another account currency add nothing to the
   * volumes, so they are left out of these averages too.
   */
  averageTransactionSize: number
  averageBuySize: number
  averageSellSize: number
  mostTradedStock: { positionId: string; ticker: string; name: string; count: number } | null
  baseCurrency: string
}

const isTrade = (transaction: NormalizedTransaction) => transaction.kind === 'buy' || transaction.kind === 'sell'

/** Buys and sells with a valid date, the population every activity figure is drawn from. */
export function datedTrades(transactions: NormalizedTransaction[]): NormalizedTransaction[] {
  return transactions.filter((transaction) => isTrade(transaction) && transaction.when !== null)
}

/**
 * The dated rows `calculateTradingMetrics` works from: trades, and the result
 * adjustments that belong to the same period's realised profit.
 */
export function datedActivity(transactions: NormalizedTransaction[]): NormalizedTransaction[] {
  return transactions.filter(
    (transaction) =>
      transaction.when !== null && (isTrade(transaction) || (transaction.kind === 'adjustment' && transaction.inBaseCurrency))
  )
}

/** Years that have trades, most recent first. */
export function tradingYears(transactions: NormalizedTransaction[]): number[] {
  const years = new Set<number>()
  for (const trade of datedTrades(transactions)) years.add(trade.when!.year)
  return [...years].sort((a, b) => b - a)
}

/** Totals for a set of rows from `datedActivity` (already filtered to the period wanted). */
export function calculateTradingMetrics(
  transactions: NormalizedTransaction[],
  positions: Position[],
  baseCurrency: string
): TradingMetrics {
  const metrics: TradingMetrics = {
    totalTransactions: 0,
    buyCount: 0,
    sellCount: 0,
    totalBuyVolume: 0,
    totalSellVolume: 0,
    netCashFlow: 0,
    realizedPnL: 0,
    resultAdjustments: 0,
    buyShare: 0,
    sellShare: 0,
    sellsWithResult: 0,
    profitableTrades: 0,
    losingTrades: 0,
    breakEvenTrades: 0,
    winRate: 0,
    averageTransactionSize: 0,
    averageBuySize: 0,
    averageSellSize: 0,
    mostTradedStock: null,
    baseCurrency
  }
  const tradeCounts = new Map<string, number>()
  let valuedBuys = 0
  let valuedSells = 0

  for (const trade of transactions) {
    if (trade.kind === 'adjustment' && trade.inBaseCurrency) {
      metrics.resultAdjustments += trade.totalInBaseCurrency
      metrics.realizedPnL += trade.totalInBaseCurrency
      continue
    }
    if (!isTrade(trade)) continue
    const volume = Math.abs(trade.totalInBaseCurrency)
    if (trade.kind === 'buy') {
      metrics.buyCount++
      metrics.totalBuyVolume += volume
      if (trade.inBaseCurrency) valuedBuys++
    } else {
      metrics.sellCount++
      metrics.totalSellVolume += volume
      if (trade.inBaseCurrency) valuedSells++
      const result = resultInBase(trade)
      if (result !== null) {
        metrics.sellsWithResult++
        metrics.realizedPnL += result
        if (result > 0) metrics.profitableTrades++
        else if (result < 0) metrics.losingTrades++
        else metrics.breakEvenTrades++
      }
    }
    if (trade.positionId) tradeCounts.set(trade.positionId, (tradeCounts.get(trade.positionId) ?? 0) + 1)
  }

  const ratio = (amount: number, count: number) => (count > 0 ? amount / count : 0)
  metrics.totalTransactions = metrics.buyCount + metrics.sellCount
  metrics.netCashFlow = metrics.totalBuyVolume - metrics.totalSellVolume
  metrics.buyShare = ratio(metrics.buyCount, metrics.totalTransactions) * 100
  metrics.sellShare = ratio(metrics.sellCount, metrics.totalTransactions) * 100
  metrics.winRate = ratio(metrics.profitableTrades, metrics.sellsWithResult) * 100
  metrics.averageTransactionSize = ratio(metrics.totalBuyVolume + metrics.totalSellVolume, valuedBuys + valuedSells)
  metrics.averageBuySize = ratio(metrics.totalBuyVolume, valuedBuys)
  metrics.averageSellSize = ratio(metrics.totalSellVolume, valuedSells)

  const byId = new Map(positions.map((position) => [position.id, position]))
  for (const [positionId, count] of tradeCounts) {
    const position = byId.get(positionId)
    const ticker = position?.ticker ?? positionId
    const best = metrics.mostTradedStock
    // Most trades wins; equal counts go to the ticker that sorts first.
    if (!best || count > best.count || (count === best.count && compareText(ticker, best.ticker) < 0)) {
      metrics.mostTradedStock = { positionId, ticker, name: position?.name ?? ticker, count }
    }
  }
  return metrics
}

export interface WeekdayActivity {
  /** 0 = Sunday … 6 = Saturday */
  weekday: number
  name: string
  count: number
  buys: number
  sells: number
  volume: number
  /** This weekday's trades as a share of all trades counted, 0 to 100. */
  share: number
}

/** Trades per weekday, Sunday first. */
export function weekdayActivity(transactions: NormalizedTransaction[]): WeekdayActivity[] {
  const days = WEEKDAY_NAMES.map((name, weekday) => ({ weekday, name, count: 0, buys: 0, sells: 0, volume: 0, share: 0 }))
  let total = 0
  for (const trade of datedTrades(transactions)) {
    const day = days[trade.when!.weekday]
    day.count++
    total++
    if (trade.kind === 'buy') day.buys++
    else day.sells++
    day.volume += Math.abs(trade.totalInBaseCurrency)
  }
  for (const day of days) day.share = total > 0 ? (day.count / total) * 100 : 0
  return days
}

export interface MonthlyVolume {
  /** `YYYY-MM` */
  monthKey: string
  buys: number
  sells: number
  /** Buys plus sells. */
  total: number
}

/** Buy and sell volume per calendar month from the first trade to the last, quiet months included. */
export function monthlyVolumes(transactions: NormalizedTransaction[]): MonthlyVolume[] {
  const byMonth = new Map<string, MonthlyVolume>()
  let first = Infinity
  let last = -Infinity
  for (const trade of datedTrades(transactions)) {
    const { year, month, monthKey } = trade.when!
    const serial = year * 12 + (month - 1)
    first = Math.min(first, serial)
    last = Math.max(last, serial)
    const entry = byMonth.get(monthKey) ?? { monthKey, buys: 0, sells: 0, total: 0 }
    const volume = Math.abs(trade.totalInBaseCurrency)
    if (trade.kind === 'buy') entry.buys += volume
    else entry.sells += volume
    entry.total += volume
    byMonth.set(monthKey, entry)
  }
  if (!Number.isFinite(first)) return []

  const months: MonthlyVolume[] = []
  for (let serial = first; serial <= last; serial++) {
    const monthKey = `${String(Math.floor(serial / 12)).padStart(4, '0')}-${String((serial % 12) + 1).padStart(2, '0')}`
    months.push(byMonth.get(monthKey) ?? { monthKey, buys: 0, sells: 0, total: 0 })
  }
  return months
}

// ---------------------------------------------------------------------------
// Highlights
// ---------------------------------------------------------------------------

export interface TradingStats {
  /** Most calendar days in a row with at least one trade. Days are `YYYY-MM-DD`. */
  longestStreak: { days: number; startDay: string; endDay: string } | null
  busiestDay: { count: number; day: string } | null
  favoriteDay: { day: string; percentage: number } | null
  mostActiveMonth: { monthKey: string; count: number } | null
  tradesPerActiveDay: number
}

function tradingDays(transactions: NormalizedTransaction[]): string[] {
  return [...new Set(datedTrades(transactions).map((trade) => trade.when!.dayKey))].sort()
}

/** Counts by key and returns the largest; equal counts go to the earliest key. */
function busiest(keys: string[]): { key: string; count: number } | null {
  const counts = new Map<string, number>()
  for (const key of keys) counts.set(key, (counts.get(key) ?? 0) + 1)
  let best: { key: string; count: number } | null = null
  for (const [key, count] of counts) {
    if (!best || count > best.count || (count === best.count && key < best.key)) best = { key, count }
  }
  return best
}

export function longestStreak(transactions: NormalizedTransaction[]): TradingStats['longestStreak'] {
  const days = tradingDays(transactions)
  if (days.length === 0) return null

  let best = { days: 1, startDay: days[0], endDay: days[0] }
  let runStart = days[0]
  let runLength = 1
  for (let i = 1; i < days.length; i++) {
    if (daysBetween(days[i - 1], days[i]) === 1) {
      runLength++
    } else {
      runLength = 1
      runStart = days[i]
    }
    if (runLength > best.days) best = { days: runLength, startDay: runStart, endDay: days[i] }
  }
  return best
}

export function busiestDay(transactions: NormalizedTransaction[]): TradingStats['busiestDay'] {
  const best = busiest(datedTrades(transactions).map((trade) => trade.when!.dayKey))
  return best ? { count: best.count, day: best.key } : null
}

export function favoriteDay(transactions: NormalizedTransaction[]): TradingStats['favoriteDay'] {
  const days = weekdayActivity(transactions)
  const total = days.reduce((sum, day) => sum + day.count, 0)
  if (total === 0) return null
  // Equal counts go to the earlier weekday, Sunday first.
  const best = days.reduce((top, day) => (day.count > top.count ? day : top), days[0])
  return { day: best.name, percentage: Math.round((best.count / total) * 100) }
}

export function mostActiveMonth(transactions: NormalizedTransaction[]): TradingStats['mostActiveMonth'] {
  const best = busiest(datedTrades(transactions).map((trade) => trade.when!.monthKey))
  return best ? { monthKey: best.key, count: best.count } : null
}

/** Average trades on days with at least one trade, to one decimal. */
export function tradesPerActiveDay(transactions: NormalizedTransaction[]): number {
  const trades = datedTrades(transactions)
  if (trades.length === 0) return 0
  return Math.round((trades.length / tradingDays(transactions).length) * 10) / 10
}

export function computeTradingStats(transactions: NormalizedTransaction[]): TradingStats | null {
  if (datedTrades(transactions).length === 0) return null
  return {
    longestStreak: longestStreak(transactions),
    busiestDay: busiestDay(transactions),
    favoriteDay: favoriteDay(transactions),
    mostActiveMonth: mostActiveMonth(transactions),
    tradesPerActiveDay: tradesPerActiveDay(transactions)
  }
}
