import type { NormalizedTransaction } from '@/types/trading212'

/**
 * How far a position's figures can be trusted.
 * - `verified`: every sell matches the profit Trading 212 reported for it.
 * - `split-adjusted`: the same, after applying one or more stock splits.
 * - `partial`: the file does not hold the position's whole history, so the
 *   share count is a lower bound and the cost basis is unknown.
 */
export type PositionQuality = 'verified' | 'split-adjusted' | 'partial'

/**
 * Why a position is partial.
 * - `shortfall`: more shares were sold than the file shows being bought.
 * - `mismatch`: Trading 212's profit implies a different average cost than the buys in the file.
 * - `currency`: some trades are in another account currency and were left out.
 * - `untraded`: dividends were paid but the file holds none of the stock's trades.
 */
export type PartialReason = 'shortfall' | 'mismatch' | 'currency' | 'untraded'

export interface StockSplit {
  /** Day of the first trade made after the split, `YYYY-MM-DD`. */
  dayKey: string
  /** New shares per old share: 20 for a 20-for-1 split, 1/15 for a 1-for-15 consolidation. */
  factor: number
  /** `20:1`, `1:15` */
  ratio: string
  /** `export`: stated by split rows in the file. `inferred`: recovered from the Result column. */
  source: 'export' | 'inferred'
}

/** One tradable line of a security: an ISIN in one price currency. Trading 212 keeps average cost per listing. */
export interface Listing {
  key: string
  positionId: string
  currency: string
  /** Shares held now, in today's units. Never negative. */
  shares: number
  /** Average-cost basis of the shares still held, before fees. Null when partial. */
  costBasis: number | null
  quality: PositionQuality
  partialReason: PartialReason | null
  splits: StockSplit[]
  /** Shares sold that the file never shows being bought (today's units). */
  missingShares: number
  /** Sells checked against the Result column, and how many matched. */
  sellsChecked: number
  sellsMatched: number
}

/** A company held or traded, across all its tickers and listings. */
export interface Position {
  /** ISIN, or `ticker:<TICKER>` when the export has no ISIN. */
  id: string
  isin: string
  /** Most recent ticker. */
  ticker: string
  /** Every ticker seen, most recent first. */
  tickers: string[]
  name: string
  baseCurrency: string
  shares: number
  status: 'holding' | 'closed'
  costBasis: number | null
  buyVolume: number
  buyShares: number
  buyCount: number
  sellVolume: number
  sellShares: number
  sellCount: number
  /** Buy volume minus sell volume. */
  netCashFlow: number
  /** Shares bought minus shares sold in the file, in today's units. Negative when the file is partial. */
  netShareFlow: number
  /** Sum of the Result column over the position's sells: profit before fees. */
  realizedResult: number
  dividendsNet: number
  dividendCount: number
  quality: PositionQuality
  partialReason: PartialReason | null
  splits: StockSplit[]
  missingShares: number
  /** First and last day with any row for this position, `YYYY-MM-DD`. */
  dateRange: { start: string; end: string }
  listings: Listing[]
}

export interface ExcludedCurrency {
  /** Empty string when the row states no currency. */
  currency: string
  rowCount: number
}

export interface IgnoredAction {
  action: string
  rowCount: number
}

export interface InferredSplitNote {
  positionId: string
  ticker: string
  name: string
  dayKey: string
  ratio: string
}

/** Everything the dashboard should tell the user about rows it could not use in full. */
export interface DataQuality {
  /** Rows in another account currency, left out of every money figure. */
  excludedCurrencies: ExcludedCurrency[]
  /** Row types the dashboard does not use (card payments, adjustments, …). */
  ignoredActions: IgnoredAction[]
  /** Splits missing from the export and recovered from the Result column. */
  inferredSplits: InferredSplitNote[]
  /** Dividend rows whose withholding tax could not be converted to the base currency. */
  unconvertedTaxRows: number
  /** Fee amounts in another currency, left out of the fee total. */
  excludedFeeRows: number
}

export interface Portfolio {
  baseCurrency: string
  transactions: NormalizedTransaction[]
  positions: Position[]
  quality: DataQuality
  /** First and last day of any dated row, `YYYY-MM-DD`. Empty strings when nothing is dated. */
  dateRange: { start: string; end: string }
}
