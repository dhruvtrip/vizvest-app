import type { NormalizedTransaction } from '@/types/trading212'
import { compareText } from './text'
import { SHARE_EPSILON } from './ledger'
import { resultInBase } from './normalize'
import type { Listing, PartialReason, Position, StockSplit } from './types'

const REASON_PRIORITY: PartialReason[] = ['shortfall', 'mismatch', 'currency', 'untraded']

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
  start: string
  end: string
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
    if (kind !== 'buy' && kind !== 'sell' && kind !== 'dividend') return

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
        start: '',
        end: ''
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
    } else if (transaction.inBaseCurrency) {
      draft.dividendCount++
      draft.dividendsNet += transaction.totalInBaseCurrency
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
    const ticker = tickers[0] ?? draft.isin ?? draft.id

    const reasons = new Set<PartialReason>()
    for (const listing of own) if (listing.partialReason) reasons.add(listing.partialReason)
    // Dividends with no trades at all: the shares were bought before the file starts.
    if (own.length === 0) reasons.add('untraded')
    const partialReason = REASON_PRIORITY.find((reason) => reasons.has(reason)) ?? null

    const splits: StockSplit[] = []
    for (const listing of own) {
      for (const split of listing.splits) {
        const seen = splits.some((other) => other.dayKey === split.dayKey && other.ratio === split.ratio)
        if (!seen) splits.push(split)
      }
    }
    splits.sort((a, b) => compareText(a.dayKey, b.dayKey))

    const shares = own.reduce((sum, listing) => sum + listing.shares, 0)
    const quality = partialReason ? 'partial' : splits.length > 0 ? 'split-adjusted' : 'verified'

    positions.push({
      id: draft.id,
      isin: draft.isin,
      ticker,
      tickers,
      name: draft.name || ticker,
      baseCurrency,
      shares,
      status: shares > SHARE_EPSILON ? 'holding' : 'closed',
      costBasis: quality === 'partial' ? null : own.reduce((sum, listing) => sum + (listing.costBasis ?? 0), 0),
      buyVolume: draft.buyVolume,
      buyShares: draft.buyShares,
      buyCount: draft.buyCount,
      sellVolume: draft.sellVolume,
      sellShares: draft.sellShares,
      sellCount: draft.sellCount,
      netCashFlow: draft.buyVolume - draft.sellVolume,
      netShareFlow: draft.buyShares - draft.sellShares,
      realizedResult: draft.realizedResult,
      dividendsNet: draft.dividendsNet,
      dividendCount: draft.dividendCount,
      quality,
      partialReason,
      splits,
      missingShares: own.reduce((sum, listing) => sum + listing.missingShares, 0),
      dateRange: { start: draft.start, end: draft.end },
      listings: own
    })
  }

  // Holdings first, by what is tied up in them; then closed positions, largest first.
  // Ticker is the final tie-break, so the order never depends on the file's row order.
  const weight = (position: Position) =>
    position.status === 'holding' && position.costBasis !== null ? position.costBasis : Math.abs(position.netCashFlow)
  return positions.sort((a, b) => {
    if (a.status !== b.status) return a.status === 'holding' ? -1 : 1
    return weight(b) - weight(a) || compareText(a.ticker, b.ticker)
  })
}
