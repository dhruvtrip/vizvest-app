import type { NormalizedTransaction } from '@/types/trading212'
import { compareText } from './text'
import { SHARE_EPSILON } from './ledger'
import { dividendRole, paysOnShares } from './income'
import { resultInBase } from './normalize'
import { daysBetween } from './time'
import type { Listing, PartialReason, Position, SplitSource, StockSplit } from './types'

/**
 * Which reason describes a position when its listings give several. Reasons
 * that prove rows missing from the file come first, then those that leave the
 * share count in doubt, then `corporate-action` and `fraction`, which prove
 * nothing missing. (`untraded` only ever stands alone.)
 */
const REASON_PRIORITY: PartialReason[] = [
  'shortfall',
  'mismatch',
  'dividend',
  'jump',
  'currency',
  'corporate-action',
  'fraction',
  'untraded'
]

/**
 * Reasons that leave the share count standing: it counts every share that
 * came and went, or more than are held (`fraction`). A position they describe
 * whose count is zero holds nothing.
 */
const COUNT_STANDS: ReadonlySet<PartialReason> = new Set(['corporate-action', 'fraction'])

/**
 * How long before its payment a dividend's record date can lie. The shares a
 * dividend row states were held at some point in this stretch.
 */
export const DIVIDEND_LOOKBACK_DAYS = 120
const MS_PER_DAY = 86_400_000

interface Draft {
  id: string
  isin: string
  name: string
  /** Ticker → chronological rank of the last row that used it. */
  tickers: Map<string, number>
  buyVolume: number
  buyShares: number
  buyCount: number
  sellVolume: number
  sellShares: number
  sellCount: number
  realizedResult: number
  dividendsNet: number
  dividendCount: number
  capitalReturned: number
  sharesReceived: number
  sharesGivenUp: number
  start: string
  end: string
  /** Shares the file's trades and share movements add up to after each of them, in today's units. Oldest first. */
  balances: { sortKey: number; shares: number }[]
  dividends: { sortKey: number; dayKey: string; shares: number }[]
}

/** Most trusted first: when two listings state the same split, the better source describes it. */
const SOURCE_TRUST: SplitSource[] = ['export', 'known', 'confirmed', 'inferred']

/**
 * Stock splits of a company, oldest first. The same split shows up once on
 * each listing it was applied to; where its day is only known as a stretch
 * between two trades, each listing narrows it and the narrowest stretch is
 * kept. Two splits on one listing are always two splits, whatever their ratio.
 */
function mergeSplits(listings: Listing[]): StockSplit[] {
  const merged: { split: StockSplit; listings: Set<string> }[] = []
  for (const listing of listings) {
    for (const split of listing.splits) {
      const same = merged.find(
        ({ split: other, listings: seenOn }) =>
          !seenOn.has(listing.key) &&
          Math.abs(other.factor / split.factor - 1) < 1e-9 &&
          (other.afterDay ?? other.dayKey) <= split.dayKey &&
          (split.afterDay ?? split.dayKey) <= other.dayKey
      )
      if (!same) {
        merged.push({ split: { ...split }, listings: new Set([listing.key]) })
        continue
      }
      same.listings.add(listing.key)
      const known = same.split
      if (SOURCE_TRUST.indexOf(split.source) < SOURCE_TRUST.indexOf(known.source)) {
        same.split = { ...split }
      } else if (split.source === known.source && split.afterDay !== null && known.afterDay !== null) {
        if (split.dayKey < known.dayKey) known.dayKey = split.dayKey
        if (split.afterDay > known.afterDay) known.afterDay = split.afterDay
      }
    }
  }
  return merged.map(({ split }) => split).sort((a, b) => compareText(a.dayKey, b.dayKey))
}

/**
 * The most shares a dividend was paid on beyond what the file shows being
 * held, in today's units. Zero when every dividend is covered.
 *
 * A dividend row states the shares it was paid on: the holding on the record
 * date, some time before the payment. When that is more than the file ever
 * shows in the months before, shares were bought before the file starts (or a
 * split is missing from it).
 */
function uncoveredDividendShares(draft: Draft, splits: StockSplit[]): number {
  let worst = 0
  for (const dividend of draft.dividends) {
    const from = dividend.sortKey - DIVIDEND_LOOKBACK_DAYS * MS_PER_DAY
    let held = 0
    let most = 0
    for (const balance of draft.balances) {
      if (balance.sortKey > dividend.sortKey) break
      // The balance going into the stretch counts, as does every balance within it.
      if (balance.sortKey >= from) most = Math.max(most, held, balance.shares)
      held = balance.shares
    }
    most = Math.max(most, held)

    // The row's shares are in the units of its record date. Splits after the payment restate them;
    // one that may fall between record date and payment is given the benefit of the doubt.
    let shares = dividend.shares
    for (const split of splits) {
      const earliestDay = split.afterDay ?? split.dayKey
      if (earliestDay > dividend.dayKey) shares *= split.factor
      else if (daysBetween(split.dayKey, dividend.dayKey) <= DIVIDEND_LOOKBACK_DAYS) shares *= Math.min(1, split.factor)
    }
    const tolerance = Math.max(SHARE_EPSILON, shares * 1e-6)
    if (shares - most > tolerance) worst = Math.max(worst, shares - most)
  }
  return worst
}

/**
 * Groups rows into positions, one per company (ISIN). Tickers that were
 * renamed, and the USD and EUR listings of the same share, land in the same
 * position. Expects `adjustedShares` to be set on every trade already.
 */
export function buildPositions(
  transactions: NormalizedTransaction[],
  listings: Listing[],
  baseCurrency: string
): Position[] {
  const drafts = new Map<string, Draft>()

  // Oldest first; rows sharing a timestamp keep file order (the sort is stable).
  const chronological = [...transactions]
    .sort((a, b) => (a.when?.sortKey ?? Number.NEGATIVE_INFINITY) - (b.when?.sortKey ?? Number.NEGATIVE_INFINITY))

  chronological.forEach((transaction, rank) => {
    const { positionId, kind } = transaction
    if (!positionId) return
    if (kind !== 'buy' && kind !== 'sell' && kind !== 'dividend' && kind !== 'shares-in' && kind !== 'shares-out') return

    let draft = drafts.get(positionId)
    if (!draft) {
      draft = {
        id: positionId,
        isin: transaction.ISIN?.trim() ?? '',
        name: '',
        tickers: new Map(),
        buyVolume: 0,
        buyShares: 0,
        buyCount: 0,
        sellVolume: 0,
        sellShares: 0,
        sellCount: 0,
        realizedResult: 0,
        dividendsNet: 0,
        dividendCount: 0,
        capitalReturned: 0,
        sharesReceived: 0,
        sharesGivenUp: 0,
        start: '',
        end: '',
        balances: [],
        dividends: []
      }
      drafts.set(positionId, draft)
    }

    const ticker = transaction.Ticker?.trim()
    if (ticker) draft.tickers.set(ticker, rank)
    if (transaction.Name) draft.name = transaction.Name

    const day = transaction.when?.dayKey
    if (day) {
      if (!draft.start || day < draft.start) draft.start = day
      if (!draft.end || day > draft.end) draft.end = day
    }

    const amount = Math.abs(transaction.totalInBaseCurrency)
    if (kind === 'buy') {
      draft.buyCount++
      draft.buyVolume += amount
      draft.buyShares += transaction.adjustedShares
    } else if (kind === 'sell') {
      draft.sellCount++
      draft.sellVolume += amount
      draft.sellShares += transaction.adjustedShares
      draft.realizedResult += resultInBase(transaction) ?? 0
    } else if (kind === 'shares-in') {
      draft.sharesReceived += transaction.adjustedShares
    } else if (kind === 'shares-out') {
      // Shares leaving without a trade: no sale, nothing realised.
      draft.sharesGivenUp += transaction.adjustedShares
    } else {
      if (transaction.inBaseCurrency) {
        // Capital paid back is not income; a reversal changes income but is no payment.
        const role = dividendRole(transaction)
        if (role === 'capital-return') draft.capitalReturned += transaction.totalInBaseCurrency
        else draft.dividendsNet += transaction.totalInBaseCurrency
        if (role === 'payment') draft.dividendCount++
      }
      const shares = transaction['No. of shares']
      if (transaction.when && typeof shares === 'number' && shares > 0 && paysOnShares(transaction)) {
        draft.dividends.push({ sortKey: transaction.when.sortKey, dayKey: transaction.when.dayKey, shares })
      }
    }

    if (kind !== 'dividend' && transaction.when) {
      const last = draft.balances[draft.balances.length - 1]?.shares ?? 0
      const change = kind === 'buy' || kind === 'shares-in' ? transaction.adjustedShares : -transaction.adjustedShares
      draft.balances.push({ sortKey: transaction.when.sortKey, shares: last + change })
    }
  })

  const listingsByPosition = new Map<string, Listing[]>()
  for (const listing of listings) {
    const group = listingsByPosition.get(listing.positionId) ?? []
    group.push(listing)
    listingsByPosition.set(listing.positionId, group)
  }

  const positions: Position[] = []
  for (const draft of drafts.values()) {
    const own = listingsByPosition.get(draft.id) ?? []
    const tickers = [...draft.tickers.entries()].sort((a, b) => b[1] - a[1]).map(([ticker]) => ticker)
    const ticker = tickers[0] ?? draft.id

    const reasons = new Set<PartialReason>()
    for (const listing of own) if (listing.partialReason) reasons.add(listing.partialReason)
    // Dividends with no trades at all: the shares were bought before the file starts.
    if (own.length === 0) reasons.add('untraded')
    const splits = mergeSplits(own)
    // Checked only where the trades alone leave the share count standing: other partial ledgers' balances mean nothing.
    const countStands = [...reasons].every((reason) => COUNT_STANDS.has(reason))
    const uncovered = countStands ? uncoveredDividendShares(draft, splits) : 0
    if (uncovered > 0) reasons.add('dividend')
    const partialReason = REASON_PRIORITY.find((reason) => reasons.has(reason)) ?? null

    const shares = own.reduce((sum, listing) => sum + listing.shares, 0)
    const quality = partialReason ? 'partial' : splits.length > 0 ? 'split-adjusted' : 'verified'
    const held = shares > SHARE_EPSILON
    const costBasis = quality === 'partial' ? null : own.reduce((sum, listing) => sum + (listing.costBasis ?? 0), 0)

    positions.push({
      id: draft.id,
      isin: draft.id.startsWith('ticker:') ? draft.isin : draft.id,
      ticker,
      tickers,
      name: draft.name || ticker,
      baseCurrency,
      shares,
      // No shares counted and a share count in doubt: held or not, the file cannot say.
      status: held ? 'holding' : partialReason !== null && !COUNT_STANDS.has(partialReason) ? 'unknown' : 'closed',
      costBasis,
      costPerShare: held && costBasis !== null ? costBasis / shares : null,
      averageBuyPrice: draft.buyShares > 0 ? draft.buyVolume / draft.buyShares : null,
      averageSellPrice: draft.sellShares > 0 ? draft.sellVolume / draft.sellShares : null,
      buyVolume: draft.buyVolume,
      buyShares: draft.buyShares,
      buyCount: draft.buyCount,
      sellVolume: draft.sellVolume,
      sellShares: draft.sellShares,
      sellCount: draft.sellCount,
      netCashFlow: draft.buyVolume - draft.sellVolume,
      netShareFlow: draft.buyShares - draft.sellShares,
      sharesReceived: draft.sharesReceived,
      sharesGivenUp: draft.sharesGivenUp,
      realizedResult: draft.realizedResult,
      dividendsNet: draft.dividendsNet,
      dividendCount: draft.dividendCount,
      capitalReturned: draft.capitalReturned,
      quality,
      partialReason,
      priceJump:
        partialReason === 'jump'
          ? own
              .flatMap((listing) => (listing.priceJump ? [listing.priceJump] : []))
              .sort((a, b) => compareText(a.dayKey, b.dayKey))[0] ?? null
          : null,
      splits,
      missingShares: own.reduce((sum, listing) => sum + listing.missingShares, 0) + uncovered,
      sellsChecked: own.reduce((sum, listing) => sum + listing.sellsChecked, 0),
      sellsMatched: own.reduce((sum, listing) => sum + listing.sellsMatched, 0),
      dateRange: { start: draft.start, end: draft.end },
      listings: own
    })
  }

  // Holdings first, by what is tied up in them; then closed positions and those the file cannot
  // place, largest first. Ticker is the final tie-break, so the order never depends on row order.
  const rank = { holding: 0, closed: 1, unknown: 2 }
  const weight = (position: Position) =>
    position.status === 'holding' && position.costBasis !== null ? position.costBasis : Math.abs(position.netCashFlow)
  return positions.sort(
    (a, b) => rank[a.status] - rank[b.status] || weight(b) - weight(a) || compareText(a.ticker, b.ticker)
  )
}
