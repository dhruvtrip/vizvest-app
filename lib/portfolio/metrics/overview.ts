import type { NormalizedTransaction } from '@/types/trading212'
import { compareText } from '../text'
import { dividendRole } from '../income'
import { feesOf, resultInBase } from '../normalize'
import type { Portfolio } from '../types'

export interface FeeLine {
  /** Column name from the export, for example `Currency conversion fee`. */
  name: string
  amount: number
}

export interface CashLine {
  total: number
  count: number
}

export interface OverviewMetrics {
  baseCurrency: string
  /** Everything paid for buys, fees included (the export's Total). */
  buyVolume: number
  /** Everything received from sells, after fees. */
  sellVolume: number
  netInvested: number
  /**
   * Profit on sells, before fees: the Result column of every sell, plus the
   * result adjustments Trading 212 booked afterwards.
   */
  realizedPnL: number
  /** Result adjustment rows, counted in `realizedPnL`. They name no stock, so no position shows them. */
  resultAdjustments: CashLine
  /** Net dividend income received. Reversals reduce it; capital returned is not in it. */
  dividendsNet: number
  /**
   * Capital paid back as a dividend (return of capital, demerger, interim
   * liquidation): cash received, but not income. `count` leaves reversals out.
   */
  capitalReturns: CashLine
  fees: { total: number; lines: FeeLine[] }
  deposits: CashLine
  withdrawals: CashLine
  interest: CashLine
  holdingsCount: number
  closedCount: number
  /** Positions the file cannot place as held or closed (`Position.status` `unknown`). */
  incompleteCount: number
  /** Cost basis of the holdings that have one. */
  holdingsCostBasis: number
  /** Holdings whose cost basis is unknown, and so missing from `holdingsCostBasis`. */
  holdingsWithoutCostBasis: number
  /** Realised result of the closed positions. */
  closedResult: number
}

/** Every fee and transaction-tax column in the base currency, largest first. */
export function summarizeFees(transactions: NormalizedTransaction[]): { total: number; lines: FeeLine[] } {
  const byName = new Map<string, number>()
  for (const transaction of transactions) {
    if (!transaction.inBaseCurrency) continue
    const rowCurrency = transaction.detectedBaseCurrency
    for (const fee of feesOf(transaction)) {
      if ((fee.currency || rowCurrency) !== rowCurrency) continue
      byName.set(fee.name, (byName.get(fee.name) ?? 0) + fee.amount)
    }
  }
  const lines = [...byName]
    .map(([name, amount]) => ({ name, amount }))
    .sort((a, b) => b.amount - a.amount || compareText(a.name, b.name))
  return { total: lines.reduce((sum, line) => sum + line.amount, 0), lines }
}

/** The figures of the portfolio overview. */
export function calculateOverview(portfolio: Portfolio): OverviewMetrics {
  const metrics: OverviewMetrics = {
    baseCurrency: portfolio.baseCurrency,
    buyVolume: 0,
    sellVolume: 0,
    netInvested: 0,
    realizedPnL: 0,
    dividendsNet: 0,
    capitalReturns: { total: 0, count: 0 },
    fees: summarizeFees(portfolio.transactions),
    deposits: { total: 0, count: 0 },
    withdrawals: { total: 0, count: 0 },
    interest: { total: 0, count: 0 },
    resultAdjustments: { total: 0, count: 0 },
    holdingsCount: 0,
    closedCount: 0,
    incompleteCount: 0,
    holdingsCostBasis: 0,
    holdingsWithoutCostBasis: 0,
    closedResult: 0
  }

  for (const transaction of portfolio.transactions) {
    if (!transaction.inBaseCurrency) continue
    const total = transaction.totalInBaseCurrency
    switch (transaction.kind) {
      case 'buy':
        metrics.buyVolume += Math.abs(total)
        break
      case 'sell':
        metrics.sellVolume += Math.abs(total)
        metrics.realizedPnL += resultInBase(transaction) ?? 0
        break
      case 'dividend':
        if (dividendRole(transaction) !== 'capital-return') {
          metrics.dividendsNet += total
        } else {
          metrics.capitalReturns.total += total
          if (total >= 0) metrics.capitalReturns.count++
        }
        break
      case 'deposit':
        metrics.deposits.total += total
        metrics.deposits.count++
        break
      case 'withdrawal':
        metrics.withdrawals.total += Math.abs(total)
        metrics.withdrawals.count++
        break
      case 'interest':
        metrics.interest.total += total
        metrics.interest.count++
        break
      case 'adjustment':
        metrics.resultAdjustments.total += total
        metrics.resultAdjustments.count++
        metrics.realizedPnL += total
        break
    }
  }
  metrics.netInvested = metrics.buyVolume - metrics.sellVolume

  for (const position of portfolio.positions) {
    if (position.status === 'holding') {
      metrics.holdingsCount++
      if (position.costBasis === null) metrics.holdingsWithoutCostBasis++
      else metrics.holdingsCostBasis += position.costBasis
    } else if (position.status === 'closed') {
      metrics.closedCount++
      metrics.closedResult += position.realizedResult
    } else {
      metrics.incompleteCount++
    }
  }
  return metrics
}
