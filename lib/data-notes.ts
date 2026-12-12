import type { PartialDataWarning } from '@/types/trading212'
import {
  CONVERSION_FEE_MAX_SHARE,
  CONVERSION_FEE_NAME,
  type DataQuality,
  type PartialReason,
  type Portfolio,
  type Position,
  type ShareMovement,
  type ShareMovementKind,
  type SplitSource,
  type StockSplit,
  type SuspectedSplit
} from '@/lib/portfolio'
import type { ConflictingDuplicate } from '@/lib/csv-merger'
import { formatCount, formatCurrency, formatDay, formatShares } from '@/lib/format'

/**
 * What the user is told about the limits of their data, in one place.
 *
 * Partial exports: a file that starts after the account's first trade lacks
 * the purchases made before it. The share ledger (`lib/portfolio/ledger.ts`)
 * proves this per position: either more shares are sold than the file shows
 * being bought, or the profit Trading 212 reported on a sale implies a
 * different purchase cost than the buys in the file.
 *
 * A file can also be shown to start after the account did, without naming a
 * stock: it spends more cash than it shows coming in. What no file can prove
 * is that it is complete, so nothing here says that it is.
 *
 * Stock splits: exports record them only from about December 2024. Older
 * ones come from a built-in list, or are recovered when the profit figures
 * prove them. A price change that only looks like a split is never applied:
 * it is put to the user as a suspected split, to confirm or reject.
 *
 * Share movements: shares that arrive or leave without a trade (stock
 * distributions, transfers, takeovers paid in shares) change the share count,
 * but the cost of shares received is not in the file, so those positions show
 * no cost basis.
 *
 * Unused rows: rows in another account currency and row types the dashboard
 * does not use are listed, never dropped silently.
 */

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`

/** `20:1 on Jun 6, 2022`, or `1:15 between May 4, 2021 and May 27, 2021` when only the trades around it date it. */
export function describeSplit(split: StockSplit): string {
  if (split.afterDay && split.afterDay !== split.dayKey) {
    return `${split.ratio} between ${formatDay(split.afterDay)} and ${formatDay(split.dayKey)}`
  }
  return `${split.ratio} on ${formatDay(split.dayKey)}`
}

const SOURCE_LABELS: Record<SplitSource, string> = {
  export: 'Recorded in your export',
  known: "From Vizvest's list of known splits",
  inferred: 'Worked out from the profit Trading 212 reported on your sales',
  confirmed: 'Confirmed by you'
}

/** Where a split comes from, as a short label. */
export function describeSplitSource(source: SplitSource): string {
  return SOURCE_LABELS[source]
}

/** Where the position's splits come from, in a sentence. Empty when they are all in the export. */
function splitSourceNote(splits: StockSplit[]): string {
  const sources = new Set(splits.map((split) => split.source))
  const origins: string[] = []
  if (sources.has('known')) origins.push("Vizvest's list of known splits")
  if (sources.has('inferred')) origins.push('the profit Trading 212 reported on your sales, which match once applied')
  if (sources.has('confirmed')) origins.push('your own confirmation')
  if (origins.length === 0) return ''
  const one = splits.length === 1
  return ` Your export does not record ${one ? 'it' : 'all of them'}: ${one ? 'it comes' : 'they come'} from ${origins.join(', and from ')}.`
}

/** `Price went from $0.51 on May 4, 2021 to $7.61 on May 27, 2021, about 15 times as much.` */
export function describeSuspectedSplit(suspected: SuspectedSplit): string {
  const rose = suspected.priceAfter > suspected.priceBefore
  return (
    `The price went from ${formatCurrency(suspected.priceBefore, suspected.currency)} on ${formatDay(suspected.afterDay)} ` +
    `to ${formatCurrency(suspected.priceAfter, suspected.currency)} on ${formatDay(suspected.dayKey)}, ` +
    `about ${rose ? `${formatCount(suspected.times)} times as much` : `a ${ordinalFraction(suspected.times)} of it`}.`
  )
}

/** `15` → `15th`: the denominator of "a 15th of it". */
function ordinalFraction(times: number): string {
  const whole = Math.round(times)
  if (whole === 2) return 'half'
  if (whole === 3) return 'third'
  if (whole === 4) return 'quarter'
  const tens = whole % 100
  const suffix = tens >= 11 && tens <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][whole % 10] ?? 'th'
  return `${formatCount(whole)}${suffix}`
}

export interface SplitNotice {
  /** True while a suspected split waits for the user's answer. */
  needsAnswer: boolean
  lead: string
  detail: string
}

/**
 * What to tell the user about stock splits as soon as a file is read: first
 * anything that needs their answer, otherwise what was applied without being
 * in the file. Null when the file's own rows cover every split.
 */
export function getSplitNotice(quality: DataQuality): SplitNotice | null {
  const pending = quality.suspectedSplits.length
  if (pending > 0) {
    return {
      needsAnswer: true,
      lead: `${plural(pending, 'possible stock split needs', 'possible stock splits need')} your confirmation.`,
      detail:
        'A large price change can look like a split. Until you say which it was, shares held and cost basis of ' +
        `${pending === 1 ? 'that stock' : 'those stocks'} are not shown.`
    }
  }
  const unrecorded = quality.appliedSplits.filter((split) => split.source === 'known' || split.source === 'inferred').length
  if (unrecorded > 0) {
    return {
      needsAnswer: false,
      lead: `${plural(unrecorded, 'stock split was', 'stock splits were')} applied that your export does not record.`,
      detail: 'Check that they are right. You can switch off any that did not happen.'
    }
  }
  return null
}

/** `A 1:15 consolidation: 15 old shares became 1.` / `A 20:1 split: each share became 20.` */
export function describeRatio(factor: number, ratio: string): string {
  const [fresh, old] = ratio.split(':')
  return factor >= 1
    ? `A ${ratio} split: ${old === '1' ? 'each share' : `every ${old} shares`} became ${fresh}.`
    : `A ${ratio} consolidation: every ${old} shares became ${fresh}.`
}

/** `Shares are restated for a stock split: 20:1 on Jun 6, 2022.` Empty when the position has no split. */
export function getSplitExplanation(position: Position): string {
  if (position.splits.length === 0) return ''
  const noun = position.splits.length === 1 ? 'a stock split' : 'stock splits'
  return `Shares are restated for ${noun}: ${position.splits.map(describeSplit).join(', ')}.${splitSourceNote(position.splits)}`
}

/**
 * What the share count rests on: what was added up, and what it was checked
 * against. Says so when nothing checks it.
 */
export function getShareCountBasis(position: Position, historyIncomplete: boolean): string {
  const counted =
    'Shares bought minus shares sold in this file' +
    (position.sharesReceived > 0 ? ', plus shares received without a trade' : '') +
    (position.sharesGivenUp > 0 ? ', minus shares that left without a sale' : '') +
    (position.splits.length > 0 ? ', restated for stock splits.' : '.')
  const { sellsChecked, sellsMatched } = position
  const checked =
    sellsChecked === 0
      ? ' The file holds no sale of this stock to check the count against.'
      : sellsMatched < sellsChecked
        ? ` ${sellsMatched} of its ${sellsChecked} sales match the profit Trading 212 reported for them.`
        : sellsChecked === 1
          ? ' Its one sale matches the profit Trading 212 reported for it.'
          : ` All ${sellsChecked} of its sales match the profit Trading 212 reported for them.`
  const caveat = historyIncomplete
    ? ' The file does not go back to the start of your account, so you may hold more than this.'
    : ''
  return counted + checked + caveat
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

  const unrecorded = quality.appliedSplits.filter((split) => split.source !== 'export')
  if (unrecorded.length > 0) {
    const list = unrecorded.map((split) => `${split.ticker} ${describeSplit(split)}`).join(', ')
    notes.push(
      `${plural(unrecorded.length, 'stock split', 'stock splits')} your export does not record ` +
        `${unrecorded.length === 1 ? 'is' : 'are'} applied, so shares are in today's units: ${list}.`
    )
  }

  if (quality.unpairedSplitRows > 0) {
    notes.push(
      `${plural(quality.unpairedSplitRows, 'stock split row', 'stock split rows')} could not be used: the matching row ` +
        'is in an export you did not upload, or the row states no ratio. Upload the export for the neighbouring period to include the split.'
    )
  }

  notes.push(...getShareMovementNotes(quality))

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

  if (quality.capitalReturnRows > 0) {
    notes.push(
      `${plural(quality.capitalReturnRows, 'dividend row pays', 'dividend rows pay')} back capital (return of capital, ` +
        'demerger or liquidation). They are counted as cash received, not as dividend income.'
    )
  }

  if (quality.taxExemptedRows > 0) {
    notes.push(
      `${plural(quality.taxExemptedRows, 'dividend is', 'dividends are')} labelled Tax exempted and counted as income. ` +
        'Trading 212 uses that label both for ordinary dividends and for repayments of share premium, which pay back capital; ' +
        'the export does not say which.'
    )
  }

  const { categories } = quality
  // With a cash shortfall the partial-data notice says this already.
  if (categories.trades > 0 && categories.deposits === 0 && quality.history.cashShortfall === null) {
    notes.push(`The file has trades but no deposits. ${NO_DEPOSITS_CAUSE} ${EVERY_CATEGORY}`)
  }
  if (
    categories.deposits > 0 &&
    categories.dividends === 0 &&
    categories.interest === 0 &&
    categories.longestHoldingDays >= LONG_HOLDING_DAYS
  ) {
    notes.push(
      'The file has no dividends and no interest, though it shows shares held for over a year. ' +
        `That can be right, but if you expected some, it may have been exported without those categories. ${EVERY_CATEGORY}`
    )
  }

  if (quality.conversionFeesFromTotal > 0) {
    notes.push(
      `The fee on ${plural(quality.conversionFeesFromTotal, 'currency conversion', 'currency conversions')} is read from ` +
        `the row's Total, under "${CONVERSION_FEE_NAME}" (a fee in another currency is left out of the fee total). Trading 212 does not document these rows, so each Total ` +
        `was checked to be in the currency converted to and no more than ${CONVERSION_FEE_MAX_SHARE * 100}% of the amount received.`
    )
  }

  return notes
}

const CONFLICTS_LISTED = 3

/**
 * What to tell the user when files share a transaction but disagree on it:
 * which copy was kept, why that can happen and what to do. Empty without any.
 */
export function describeConflictingDuplicates(conflicts: ConflictingDuplicate[]): string {
  if (conflicts.length === 0) return ''
  const listed = conflicts.slice(0, CONFLICTS_LISTED).map((conflict) => `ID ${conflict.id}: ${conflict.fields.join(', ')}`)
  const more = conflicts.length > CONFLICTS_LISTED ? `, and ${formatCount(conflicts.length - CONFLICTS_LISTED)} more` : ''
  const keptFrom = [...new Set(conflicts.map((conflict) => conflict.fileNames[0]))].join(', ')
  return (
    `${plural(conflicts.length, 'transaction is', 'transactions are')} in more than one file with different details ` +
    `(${listed.join('; ')}${more}). The copy from the file uploaded first is kept (${keptFrom}). ` +
    'Trading 212 sometimes restates a transaction after the fact, for example to correct a fee, so the other copy may be the right one. ' +
    'To be sure, export the period the files share again and upload it in place of the older files.'
  )
}

/** `€24.00 of capital paid back as dividends …`: why an amount is not in the dividend figures. Empty when it is zero. */
export function describeCapitalReturned(amount: number, currency: string): string {
  if (amount === 0) return ''
  return (
    `${formatCurrency(amount, currency)} paid back as capital (return of capital, demerger or liquidation) ` +
    'is cash received, not income, and is not included.'
  )
}

/** What the dashboard did with rows that moved shares without a trade: one sentence per kind of movement. */
export function getShareMovementNotes(quality: DataQuality): string[] {
  const notes: string[] = []
  const of = (kind: ShareMovementKind) => quality.shareMovements.filter((entry) => entry.kind === kind)
  const count = (entries: ShareMovement[]) => entries.reduce((sum, entry) => sum + entry.rowCount, 0)
  const list = (entries: ShareMovement[]) => entries.map((entry) => `${entry.action} (${entry.rowCount})`).join(', ')

  const received = of('received')
  if (received.length > 0) {
    notes.push(
      `${plural(count(received), 'row moved', 'rows moved')} shares in without a trade (${list(received)}). ` +
        'The cost of shares received is not in your export, so those stocks show no cost basis.'
    )
  }
  const transferred = of('transferred-out')
  if (transferred.length > 0) {
    notes.push(
      `${plural(count(transferred), 'row moved', 'rows moved')} shares out without a sale (${list(transferred)}). ` +
        'They leave at average cost, as Trading 212 counts them, and nothing is counted as sold.'
    )
  }
  const takeovers = of('takeover')
  if (takeovers.length > 0) {
    notes.push(
      `${plural(count(takeovers), 'sale at a price of 0 is', 'sales at a price of 0 are')} shares given up in a takeover ` +
        `paid in shares (${list(takeovers)}). They are not counted as sales, profits or losses, and your export does not ` +
        'link them to the shares received in exchange.'
    )
  }
  return notes
}

/** Why a position is partial because shares moved without a trade. */
function corporateActionExplanation(position: Position): string {
  const parts: string[] = []
  if (position.sharesReceived > 0) {
    parts.push(
      `${formatShares(position.sharesReceived)} shares arrived without a trade (a stock distribution, spin-off or transfer in). ` +
        'Their cost is not in this file, so the cost basis cannot be worked out from it.'
    )
  }
  if (position.sharesGivenUp > 0) {
    parts.push(
      `${formatShares(position.sharesGivenUp)} shares left without a sale: transferred out, or given up in a takeover paid in shares, ` +
        'which the file shows as a sale at a price of 0. Nothing is counted as gained or lost on them, and the file does not say ' +
        'what shares given up in a takeover were exchanged for.'
    )
  }
  parts.push('The share count includes these movements.')
  return parts.join(' ')
}

const MISSING_CAUSE = 'Either some were bought before the file starts, or a stock split is missing from it.'

/** Holding this long without a dividend or interest row is worth a word: the export may have left them out. */
const LONG_HOLDING_DAYS = 365

const NO_DEPOSITS_CAUSE =
  'It may have been exported without the Transactions category (deposits and withdrawals), which Trading 212 lets you untick.'
const EVERY_CATEGORY = 'To be sure, export again with every category ticked.'

/** Why this position's history is incomplete, in a sentence or two. Empty when the file raises no doubt. */
export function getPositionPartialExplanation(position: Position): string {
  switch (position.partialReason) {
    case 'shortfall':
      return (
        `This file shows ${formatShares(position.missingShares)} more shares sold than it shows you holding. ` +
        `${MISSING_CAUSE} Shares held and cost basis cannot be worked out from it.`
      )
    case 'mismatch':
      return (
        'The profit Trading 212 reported on your sales does not match the purchases in this file. ' +
        'Either earlier purchases are missing from it, or a stock split is. Shares held and cost basis cannot be worked out from it.'
      )
    case 'dividend':
      return (
        `A dividend was paid on ${formatShares(position.missingShares)} more shares than this file shows you holding at the time. ` +
        `${MISSING_CAUSE} Shares held and cost basis cannot be worked out from it.`
      )
    case 'jump':
      return (
        (position.priceJump
          ? `The price of this stock changed several times over between ${formatDay(position.priceJump.afterDay)} and ${formatDay(position.priceJump.dayKey)}. `
          : 'The price of this stock changed several times over between two of your trades. ') +
        'That can be a stock split or consolidation the file does not record, or just a large price move: no sale in the file settles it. ' +
        'Shares held and cost basis are not shown until you confirm which it was.'
      )
    case 'currency':
      return 'Some trades of this stock are in another account currency and are left out, so its figures are incomplete.'
    case 'untraded':
      return 'This file holds dividends for this stock but none of its trades, so the shares were bought before it starts.'
    case 'corporate-action':
      return corporateActionExplanation(position)
    case 'fraction':
      return (
        'At a stock split of this stock, Trading 212 paid out fractions of a share in cash instead of splitting them, ' +
        'and this file does not show how many shares remained. The count here splits the fraction too, so it may be ' +
        'higher than what you hold, and the cost basis cannot be worked out from it.'
      )
    default:
      return ''
  }
}

/**
 * Partial reasons that say nothing about the file's reach: a suspected split is
 * put to the user in the split review, and shares that moved without a trade or
 * fractions paid out at a split would not be cleared up by a longer history.
 */
const NOT_ABOUT_HISTORY: ReadonlySet<PartialReason> = new Set(['jump', 'corporate-action', 'fraction'])

/** Summarises which positions have history missing from the uploaded files. */
export function detectPartialData(portfolio: Portfolio): PartialDataWarning {
  const affected = portfolio.positions.filter(
    (position) =>
      position.quality === 'partial' && position.partialReason !== null && !NOT_ABOUT_HISTORY.has(position.partialReason)
  )
  const { history } = portfolio.quality
  return {
    isPartialData: affected.length > 0 || history.incomplete,
    startsLate: history.cashShortfall !== null,
    noDeposits: portfolio.quality.categories.trades > 0 && portfolio.quality.categories.deposits === 0,
    affectedPositionIds: affected.map((position) => position.id),
    affectedTickers: affected.map((position) => position.ticker),
    reasons: affected.map((position) => `${position.ticker}: ${getPositionPartialExplanation(position)}`),
    dateRange: portfolio.dateRange
  }
}

/** The dashboard-level notice, or an empty string when the file raises no doubt about its history. */
export function getPartialDataExplanation(warning: PartialDataWarning): string {
  if (!warning.isPartialData) return ''
  const { start, end } = warning.dateRange
  const count = warning.affectedPositionIds.length
  const parts = [`This data covers ${formatDay(start)} to ${formatDay(end)}.`]
  if (warning.startsLate && warning.noDeposits) {
    // Without deposits, money spent but never paid in may only mean the deposits were left out.
    parts.push(
      'It shows money spent but no deposits at all. Either it does not go back to the start of your account, ' +
        'or it was exported without the Transactions category (deposits and withdrawals), which Trading 212 lets you untick. ' +
        EVERY_CATEGORY
    )
  } else if (warning.startsLate) {
    parts.push('It does not go back to the start of your account: it shows more money spent than paid in.')
  }
  if (count > 0) {
    parts.push(
      `For ${count === 1 ? '1 stock' : `${count} stocks`} the file cannot confirm the share count, ` +
        `so shares held and cost basis are not shown for ${count === 1 ? 'it' : 'them'}.`
    )
  }
  parts.push(
    'Shares and cost basis count only the trades in the file, so a stock you only bought in this period may have earlier purchases too. ' +
      'Upload your full history for exact figures.'
  )
  return parts.join(' ')
}
