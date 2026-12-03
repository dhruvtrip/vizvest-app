import type { PartialDataWarning } from '@/types/trading212'
import type { DataQuality, Portfolio, Position } from '@/lib/portfolio'
import { formatDay, formatShares } from '@/lib/format'

/**
 * What the user is told about the limits of their data, in one place.
 *
 * Partial exports: a file that starts after the account's first trade lacks
 * the purchases made before it. The share ledger (`lib/portfolio/ledger.ts`)
 * proves this per position: either more shares are sold than the file shows
 * being bought, or the profit Trading 212 reported on a sale implies a
 * different purchase cost than the buys in the file.
 *
 * Stock splits: Trading 212 exports often omit them. The ledger recovers a
 * split when the same profit figures prove it.
 *
 * Unused rows: rows in another account currency and row types the dashboard
 * does not use are listed, never dropped silently.
 */

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`

/** `Shares are restated for a stock split: 20:1 on Jun 6, 2022.` Empty when the position has no split. */
export function getSplitExplanation(position: Position): string {
  if (position.splits.length === 0) return ''
  const list = position.splits.map((split) => `${split.ratio} on ${formatDay(split.dayKey)}`).join(', ')
  const noun = position.splits.length === 1 ? 'a stock split' : 'stock splits'
  const inferred = position.splits.some((split) => split.source === 'inferred')
  return (
    `Shares are restated for ${noun}: ${list}.` +
    (inferred
      ? ' Your export does not list it. It was worked out from the profit Trading 212 reported on your sales, which every sale matches once it is applied.'
      : '')
  )
}

/** One sentence for each thing the dashboard left out or worked out. Empty when there is nothing to say. */
export function getDataNotes(quality: DataQuality, baseCurrency: string): string[] {
  const notes: string[] = []

  const excludedRows = quality.excludedCurrencies.reduce((sum, entry) => sum + entry.rowCount, 0)
  if (excludedRows > 0) {
    const currencies = quality.excludedCurrencies.map((entry) => entry.currency || 'no currency').join(', ')
    notes.push(
      `${plural(excludedRows, 'row is', 'rows are')} in another account currency (${currencies}) and ` +
        `left out of every figure. Your export holds no exact rate between ${baseCurrency} and other account currencies.`
    )
  }

  if (quality.inferredSplits.length > 0) {
    const list = quality.inferredSplits
      .map((split) => `${split.ticker} ${split.ratio} on ${formatDay(split.dayKey)}`)
      .join(', ')
    notes.push(
      `${plural(quality.inferredSplits.length, 'stock split is', 'stock splits are')} missing from your export and ` +
        `applied from the profit Trading 212 reported on your sales: ${list}.`
    )
  }

  if (quality.unconvertedTaxRows > 0) {
    notes.push(
      `Withholding tax on ${plural(quality.unconvertedTaxRows, 'dividend is', 'dividends are')} in a currency ` +
        'this export cannot convert, and is not included in the tax total.'
    )
  }

  if (quality.excludedFeeRows > 0) {
    notes.push(
      `${plural(quality.excludedFeeRows, 'row has', 'rows have')} a fee in another currency, which is not included in the fee total.`
    )
  }

  const ignoredRows = quality.ignoredActions.reduce((sum, entry) => sum + entry.rowCount, 0)
  if (ignoredRows > 0) {
    const list = quality.ignoredActions.map((entry) => `${entry.action} (${entry.rowCount})`).join(', ')
    notes.push(`${plural(ignoredRows, 'row is', 'rows are')} of a type the dashboard does not use: ${list}.`)
  }

  return notes
}

/** Why this position's history is incomplete, in a sentence. Empty when it is complete. */
export function getPositionPartialExplanation(position: Position): string {
  switch (position.partialReason) {
    case 'shortfall':
      return (
        `This file shows ${formatShares(position.missingShares)} more shares sold than bought, ` +
        'so some were bought before it starts. Shares held and cost basis cannot be worked out from it.'
      )
    case 'mismatch':
      return (
        'The profit Trading 212 reported on your sales does not match the purchases in this file, ' +
        'so earlier purchases are missing. Shares held may be understated and cost basis is not shown.'
      )
    case 'currency':
      return 'Some trades of this stock are in another account currency and are left out, so its figures are incomplete.'
    case 'untraded':
      return 'This file holds dividends for this stock but none of its trades, so the shares were bought before it starts.'
    default:
      return ''
  }
}

/** Summarises which positions have history missing from the uploaded files. */
export function detectPartialData(portfolio: Portfolio): PartialDataWarning {
  const affected = portfolio.positions.filter((position) => position.quality === 'partial')
  return {
    isPartialData: affected.length > 0,
    affectedPositionIds: affected.map((position) => position.id),
    affectedTickers: affected.map((position) => position.ticker),
    reasons: affected.map((position) => `${position.ticker}: ${getPositionPartialExplanation(position)}`),
    dateRange: portfolio.dateRange
  }
}

/** The dashboard-level notice, or an empty string when every position is complete. */
export function getPartialDataExplanation(warning: PartialDataWarning): string {
  if (!warning.isPartialData) return ''
  const { start, end } = warning.dateRange
  const count = warning.affectedPositionIds.length
  const stocks = count === 1 ? '1 stock has' : `${count} stocks have`
  return (
    `This data covers ${formatDay(start)} to ${formatDay(end)}. ${stocks} history from before that period, ` +
    `so shares held and cost basis are incomplete for ${count === 1 ? 'it' : 'them'}. ` +
    'Stocks you only bought in this period may have earlier purchases too. ' +
    'Upload your full history for exact figures.'
  )
}
