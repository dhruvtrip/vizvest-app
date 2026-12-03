import type { Trading212Transaction } from '@/types/trading212'
import { buildPortfolio } from '@/lib/portfolio'
import { calculateOverview } from '@/lib/portfolio/metrics/overview'
import {
  calculateTradingMetrics,
  computeTradingStats,
  datedTrades,
  monthlyVolumes,
  tradingYears,
  weekdayActivity
} from '@/lib/portfolio/metrics/trading'
import { dividendGrowth, dividendsByPeriod, summarizeDividends } from '@/lib/portfolio/metrics/dividends'

/**
 * Every figure the dashboard shows, as plain JSON.
 * `reference.py` produces the same shape from its own calculation, and
 * `parity.test.ts` compares the two field by field.
 */
export function summarize(raw: Trading212Transaction[], forcedBaseCurrency?: string) {
  const portfolio = buildPortfolio(raw, forcedBaseCurrency)
  const { transactions, positions, baseCurrency } = portfolio
  const overview = calculateOverview(portfolio)
  const dividends = summarizeDividends(transactions, positions)
  const trades = datedTrades(transactions)

  const tradingFor = (rows: typeof transactions) => {
    const { mostTradedStock, ...metrics } = calculateTradingMetrics(rows, positions, baseCurrency)
    return {
      ...metrics,
      mostTradedStock: mostTradedStock && { positionId: mostTradedStock.positionId, count: mostTradedStock.count }
    }
  }

  return {
    baseCurrency,
    rowCount: transactions.length,
    dateRange: portfolio.dateRange,
    overview: { ...overview, fees: { total: overview.fees.total, lines: Object.fromEntries(overview.fees.lines.map((l) => [l.name, l.amount])) } },
    positions: Object.fromEntries(
      positions.map((p) => [
        p.id,
        {
          ticker: p.ticker,
          tickers: [...p.tickers].sort(),
          name: p.name,
          shares: p.shares,
          status: p.status,
          costBasis: p.costBasis,
          buyVolume: p.buyVolume,
          buyShares: p.buyShares,
          buyCount: p.buyCount,
          sellVolume: p.sellVolume,
          sellShares: p.sellShares,
          sellCount: p.sellCount,
          netCashFlow: p.netCashFlow,
          netShareFlow: p.netShareFlow,
          realizedResult: p.realizedResult,
          dividendsNet: p.dividendsNet,
          dividendCount: p.dividendCount,
          quality: p.quality,
          partialReason: p.partialReason,
          splits: p.splits.map((s) => ({ dayKey: s.dayKey, ratio: s.ratio, source: s.source })),
          missingShares: p.missingShares,
          dateRange: p.dateRange
        }
      ])
    ),
    trading: {
      all: tradingFor(trades),
      byYear: Object.fromEntries(
        tradingYears(transactions).map((year) => [year, tradingFor(trades.filter((t) => t.when!.year === year))])
      ),
      weekdays: weekdayActivity(transactions).map(({ name, count, buys, sells, volume }) => ({ name, count, buys, sells, volume })),
      months: monthlyVolumes(transactions)
    },
    stats: computeTradingStats(transactions),
    dividends: {
      totalGross: dividends.totalGross,
      totalTax: dividends.totalTax,
      totalNet: dividends.totalNet,
      paymentCount: dividends.paymentCount,
      unconvertedTaxRows: dividends.unconvertedTaxRows,
      byStock: Object.fromEntries(
        dividends.byStock.map((s) => [
          s.positionId,
          { gross: s.gross, tax: s.tax, net: s.net, paymentCount: s.paymentCount, lastDay: s.lastDay, lastPerShare: s.lastPerShare }
        ])
      ),
      byMonth: dividendsByPeriod(dividends.payments, 'month'),
      byQuarter: dividendsByPeriod(dividends.payments, 'quarter'),
      byYear: dividendGrowth(dividends.payments).map(({ year, total, paymentCount, growth }) => ({ year, total, paymentCount, growth: growth ?? null }))
    },
    quality: {
      excludedCurrencies: Object.fromEntries(portfolio.quality.excludedCurrencies.map((e) => [e.currency, e.rowCount])),
      ignoredActions: Object.fromEntries(portfolio.quality.ignoredActions.map((e) => [e.action, e.rowCount])),
      inferredSplits: portfolio.quality.inferredSplits
        .map((s) => `${s.positionId} ${s.dayKey} ${s.ratio}`)
        .sort(),
      unconvertedTaxRows: portfolio.quality.unconvertedTaxRows,
      excludedFeeRows: portfolio.quality.excludedFeeRows
    }
  }
}
