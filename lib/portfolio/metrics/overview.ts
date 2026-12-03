import type { NormalizedTransaction } from '@/types/trading212'
import { compareText } from '../text'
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
  /** Sum of the Result column: profit on sells, before fees. */
  realizedPnL: number
  /** Net dividends received. Negative adjustments reduce it. */
  dividendsNet: number
  fees: { total: number; lines: FeeLine[] }
  deposits: CashLine
  withdrawals: CashLine
  interest: CashLine
  holdingsCount: number
  closedCount: number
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
    fees: summarizeFees(portfolio.transactions),
    deposits: { total: 0, count: 0 },
    withdrawals: { total: 0, count: 0 },
    interest: { total: 0, count: 0 },
    holdingsCount: 0,
    closedCount: 0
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
        metrics.dividendsNet += total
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
    }
  }
  metrics.netInvested = metrics.buyVolume - metrics.sellVolume

  for (const position of portfolio.positions) {
    if (position.buyCount + position.sellCount === 0) continue
    if (position.status === 'holding') metrics.holdingsCount++
    else metrics.closedCount++
  }
  return metrics
}
