import type { Trading212Transaction } from '@/types/trading212'
import { buildPortfolio, type SplitDecisions } from '@/lib/portfolio'
import { calculateOverview } from '@/lib/portfolio/metrics/overview'
import {
  calculateTradingMetrics,
  computeTradingStats,
  datedActivity,
  monthlyVolumes,
  tradingYears,
  weekdayActivity
} from '@/lib/portfolio/metrics/trading'
import {
  dividendGrowth,
  dividendsByPeriod,
  medianPeriodAmount,
  summarizeDividends
} from '@/lib/portfolio/metrics/dividends'

/**
 * Every figure the dashboard shows, as plain JSON.
 * `reference.py` produces the same shape from its own calculation, and
 * `parity.test.ts` compares the two field by field.
 */
export function summarize(raw: Trading212Transaction[], forcedBaseCurrency?: string, splitDecisions?: SplitDecisions) {
  const portfolio = buildPortfolio(raw, forcedBaseCurrency, splitDecisions)
  const { transactions, positions, baseCurrency } = portfolio
  const overview = calculateOverview(portfolio)
  const dividends = summarizeDividends(transactions, positions)
  const activity = datedActivity(transactions)
  const months = dividendsByPeriod(dividends.payments, 'month')
  const quarters = dividendsByPeriod(dividends.payments, 'quarter')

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
          costPerShare: p.costPerShare,
          averageBuyPrice: p.averageBuyPrice,
          averageSellPrice: p.averageSellPrice,
          buyVolume: p.buyVolume,
          buyShares: p.buyShares,
          buyCount: p.buyCount,
          sellVolume: p.sellVolume,
          sellShares: p.sellShares,
          sellCount: p.sellCount,
          netCashFlow: p.netCashFlow,
          netShareFlow: p.netShareFlow,
          sharesReceived: p.sharesReceived,
          sharesGivenUp: p.sharesGivenUp,
          realizedResult: p.realizedResult,
          dividendsNet: p.dividendsNet,
          dividendCount: p.dividendCount,
          capitalReturned: p.capitalReturned,
          quality: p.quality,
          partialReason: p.partialReason,
          priceJump: p.priceJump,
          splits: p.splits.map((s) => ({ dayKey: s.dayKey, afterDay: s.afterDay, ratio: s.ratio, source: s.source })),
          missingShares: p.missingShares,
          sellsChecked: p.sellsChecked,
          sellsMatched: p.sellsMatched,
          dateRange: p.dateRange
        }
      ])
    ),
    trading: {
      all: tradingFor(activity),
      byYear: Object.fromEntries(
        tradingYears(transactions).map((year) => [year, tradingFor(activity.filter((t) => t.when!.year === year))])
      ),
      weekdays: weekdayActivity(transactions).map(({ name, count, buys, sells, volume, share }) => ({ name, count, buys, sells, volume, share })),
      months: monthlyVolumes(transactions)
    },
    stats: computeTradingStats(transactions),
    dividends: {
      totalGross: dividends.totalGross,
      totalTax: dividends.totalTax,
      totalNet: dividends.totalNet,
      paymentCount: dividends.paymentCount,
      averagePayment: dividends.averagePayment,
      taxShare: dividends.taxShare,
      unconvertedTaxRows: dividends.unconvertedTaxRows,
      capitalReturns: dividends.capitalReturns,
      byStock: Object.fromEntries(
        dividends.byStock.map((s) => [
          s.positionId,
          {
            gross: s.gross,
            tax: s.tax,
            net: s.net,
            paymentCount: s.paymentCount,
            averagePayment: s.averagePayment,
            shareOfTotal: s.shareOfTotal,
            lastDay: s.lastDay,
            lastPerShare: s.lastPerShare
          }
        ])
      ),
      byMonth: months,
      byQuarter: quarters,
      medianMonth: medianPeriodAmount(months),
      medianQuarter: medianPeriodAmount(quarters),
      byYear: dividendGrowth(dividends.payments).map(({ year, total, paymentCount, growth }) => ({ year, total, paymentCount, growth: growth ?? null }))
    },
    quality: {
      excludedCurrencies: Object.fromEntries(portfolio.quality.excludedCurrencies.map((e) => [e.currency, e.rowCount])),
      ignoredActions: Object.fromEntries(portfolio.quality.ignoredActions.map((e) => [e.action, e.rowCount])),
      shareMovements: Object.fromEntries(portfolio.quality.shareMovements.map((e) => [`${e.kind} ${e.action}`, e.rowCount])),
      appliedSplits: portfolio.quality.appliedSplits
        .map((s) => `${s.positionId} ${s.afterDay ?? ''} ${s.dayKey} ${s.ratio} ${s.source}`)
        .sort(),
      suspectedSplits: portfolio.quality.suspectedSplits.map((s) => ({
        id: s.id,
        positionId: s.positionId,
        currency: s.currency,
        afterDay: s.afterDay,
        dayKey: s.dayKey,
        priceBefore: s.priceBefore,
        priceAfter: s.priceAfter,
        times: s.times,
        suggested: s.suggested.ratio,
        candidates: s.candidates.map((c) => c.ratio)
      })),
      unpairedSplitRows: portfolio.quality.unpairedSplitRows,
      history: portfolio.quality.history,
      unconvertedTaxRows: portfolio.quality.unconvertedTaxRows,
      excludedFeeRows: portfolio.quality.excludedFeeRows,
      capitalReturnRows: portfolio.quality.capitalReturnRows,
      taxExemptedRows: portfolio.quality.taxExemptedRows,
      conversionRows: portfolio.quality.conversionRows,
      conversionFeesFromTotal: portfolio.quality.conversionFeesFromTotal,
      categories: portfolio.quality.categories
    }
  }
}
