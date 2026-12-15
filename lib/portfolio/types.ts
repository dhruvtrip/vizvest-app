import type { NormalizedTransaction } from '@/types/trading212'

/**
 * What the file says about a position's figures.
 * - `verified`: nothing in the file contradicts them. Every sell that states a
 *   profit matches it. This does not prove the file holds the whole history;
 *   see `DataQuality.history`.
 * - `split-adjusted`: the same, after applying one or more stock splits.
 * - `partial`: the file proves that part of the position's history is missing
 *   from it (or a stock split is), so the shares counted may be too few or too
 *   many and the cost basis is unknown.
 */
export type PositionQuality = 'verified' | 'split-adjusted' | 'partial'

/**
 * Why a position is partial.
 * - `shortfall`: more shares were sold than the file shows being bought.
 * - `mismatch`: Trading 212's profit implies a different average cost than the buys in the file.
 * - `dividend`: a dividend was paid on more shares than the file shows being held.
 * - `jump`: the price changed several times over between two trades close together, as it does at a
 *   stock split, and no sale in the file confirms the share count across it.
 * - `currency`: some trades are in another account currency and were left out.
 * - `untraded`: dividends were paid but the file holds none of the stock's trades.
 * - `corporate-action`: shares moved without a trade. Shares received (a stock
 *   distribution, spin-off or transfer in) have no cost in the file, and
 *   shares given up in a takeover paid in shares are not linked to what
 *   replaced them. The share count includes them and stays a fact; the cost
 *   basis does not. Proves nothing about the file's reach.
 * - `fraction`: at a split where Trading 212 paid out fractions of a share in
 *   cash (`KnownSplit.fractionsPaidOut`), a fraction was held. How many shares
 *   remained is not in the file. Proves nothing about the file's reach.
 */
export type PartialReason =
  | 'shortfall'
  | 'mismatch'
  | 'dividend'
  | 'jump'
  | 'currency'
  | 'untraded'
  | 'corporate-action'
  | 'fraction'

/**
 * Where a split comes from.
 * - `export`: stated by split rows in the file.
 * - `known`: from the built-in table of splits that exports do not record (`known-splits.ts`).
 * - `inferred`: recovered from the profit Trading 212 reported on the sales after it.
 * - `confirmed`: a suspected split (`SuspectedSplit`) that the user confirmed.
 */
export type SplitSource = 'export' | 'known' | 'inferred' | 'confirmed'

export interface StockSplit {
  /**
   * `export` and `known`: the day the split took effect. `inferred` and
   * `confirmed`: the day of the first trade made after it, the latest it can
   * have happened.
   */
  dayKey: string
  /** `inferred` and `confirmed`: the day of the last trade made before the split, the earliest it can have happened. */
  afterDay: string | null
  /** New shares per old share: 20 for a 20-for-1 split, 1/15 for a 1-for-15 consolidation. */
  factor: number
  /** `20:1`, `1:15`, `3:2` */
  ratio: string
  source: SplitSource
}

/** A price change that may be a stock split the file does not record: the days of the trades either side of it. */
export interface PriceJump {
  afterDay: string
  dayKey: string
}

/** One tradable line of a security: an ISIN in one price currency. Trading 212 keeps average cost per listing. */
export interface Listing {
  key: string
  positionId: string
  currency: string
  /** Shares the file's trades add up to, in today's units. Never negative. What is held when the listing is not partial. */
  shares: number
  /** Average-cost basis of the shares still held, before fees. Null when partial. */
  costBasis: number | null
  quality: PositionQuality
  partialReason: PartialReason | null
  /** Set when `partialReason` is `jump`. */
  priceJump: PriceJump | null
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
  /** Shares the file's trades add up to, in today's units. What is held when the position is not partial. */
  shares: number
  /**
   * `holding`: shares are held. `closed`: everything bought was sold (or left
   * without a trade). `unknown`: the file counts no shares but proves its
   * history of the stock is incomplete, so it cannot say whether any are held.
   */
  status: 'holding' | 'closed' | 'unknown'
  /** Average-cost basis of the shares held, before fees. Null when partial. */
  costBasis: number | null
  /** `costBasis` per share held. Null when nothing is held or the cost basis is unknown. */
  costPerShare: number | null
  /** Buy volume per share bought, fees included, in today's share units. Null without buys. */
  averageBuyPrice: number | null
  /** Sell volume per share sold, after fees, in today's share units. Null without sells. */
  averageSellPrice: number | null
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
  /** Shares received without a trade (stock distribution, spin-off, transfer in), in today's units. Counted in `shares`. */
  sharesReceived: number
  /** Shares that left without a trade (transfer out, takeover paid in shares), in today's units. Counted in `shares`. */
  sharesGivenUp: number
  /** Sum of the Result column over the position's sells: profit before fees. */
  realizedResult: number
  /** Net dividend income: payments less reversals, capital returned left out. */
  dividendsNet: number
  /** Dividend payments, reversals left out. */
  dividendCount: number
  /** Capital paid back as a dividend (return of capital, demerger, interim liquidation). Not income. */
  capitalReturned: number
  quality: PositionQuality
  partialReason: PartialReason | null
  /** The earliest unconfirmed price jump among the listings, when `partialReason` is `jump`. */
  priceJump: PriceJump | null
  splits: StockSplit[]
  /** Shares sold, or paid a dividend on, beyond what the file shows being held (today's units). */
  missingShares: number
  /** Sells that state a profit in the base currency, and how many of them the replay reproduces. */
  sellsChecked: number
  sellsMatched: number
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

/**
 * How shares moved without a trade.
 * - `received`: a stock distribution, spin-off, stock dividend or transfer in. Their cost is not in the file.
 * - `transferred-out`: a transfer out, removed at average cost.
 * - `takeover`: a sell at price 0 for a total of 0, the shares given up in a takeover paid in shares.
 */
export type ShareMovementKind = 'received' | 'transferred-out' | 'takeover'

export interface ShareMovement {
  /** The row's Action, as written in the export. */
  action: string
  kind: ShareMovementKind
  rowCount: number
}

export interface AppliedSplitNote extends StockSplit {
  positionId: string
  ticker: string
  name: string
}

export interface SplitRatio {
  /** New shares per old share. */
  factor: number
  /** `20:1`, `1:15` */
  ratio: string
}

/**
 * A price change that looks like a stock split, which nothing in the file
 * confirms or rules out. Not applied: the stock stays unconfirmed until the
 * user says whether it was a split (`SplitDecisions.answers`).
 */
export interface SuspectedSplit extends PriceJump {
  /** Names this price change in `SplitDecisions.answers`. */
  id: string
  positionId: string
  ticker: string
  name: string
  /** Currency of the two prices. */
  currency: string
  /** Price of the trade before the change and of the trade after it, in the share units of the later trade. */
  priceBefore: number
  priceAfter: number
  /** How many times over the price changed, at least `PRICE_JUMP_MIN_RATIO`. */
  times: number
  /** The split ratio closest to the price change. */
  suggested: SplitRatio
  /** Every ratio that fits the price change and that no sale rules out, closest first. Starts with `suggested`. */
  candidates: SplitRatio[]
}

/** The user's answer to a suspected split. */
export interface SplitAnswer {
  /** `SuspectedSplit.id` */
  id: string
  /** New shares per old share to apply, or null when the user says it was a price move, not a split. */
  factor: number | null
}

/**
 * A split the dashboard applied on its own (from the built-in table, or
 * inferred) that the user says did not happen. Identified by company, ratio
 * and time, not by source: once switched off it is not applied from either.
 */
export interface SwitchedOffSplit {
  positionId: string
  factor: number
  afterDay: string | null
  dayKey: string
}

/** What the user has told the dashboard about stock splits. Held in memory only, like the data itself. */
export interface SplitDecisions {
  answers: SplitAnswer[]
  switchedOff: SwitchedOffSplit[]
}

/**
 * Whether the file reaches back to the start of the account.
 *
 * A file can never prove that it does. It can prove that it does not: more
 * cash is spent than it shows coming in, or shares are sold or paid dividends
 * that it never shows being bought.
 */
export interface HistoryCheck {
  /** True when anything below shows that earlier rows are missing. */
  incomplete: boolean
  /**
   * False when the running cash balance could not be checked, because some
   * rows are in another currency or of a type the dashboard does not use.
   */
  cashChecked: boolean
  /** The lowest point of the running cash balance when it falls below zero: the day and how far below. */
  cashShortfall: { dayKey: string; amount: number } | null
  /** Positions whose own rows prove missing history (`shortfall`, `mismatch`, `dividend`, `untraded`). */
  positionsMissingHistory: number
}

/**
 * Rows of the categories an export can be made without (Trading 212 lets the
 * user untick orders, deposits and withdrawals, dividends and interest), in
 * any currency. None of a category may mean the export left it out; it never
 * proves that it did.
 */
export interface ExportCategories {
  trades: number
  deposits: number
  dividends: number
  interest: number
  /**
   * The longest stretch in days over which the file shows a company held: from
   * its first buy to its last sale, or to the file's last day while still held.
   * Positions the file cannot place as held or closed are left out. Zero without any.
   */
  longestHoldingDays: number
}

/** Everything the dashboard should tell the user about rows it could not use in full. */
export interface DataQuality {
  /** Rows in another account currency, left out of every money figure. */
  excludedCurrencies: ExcludedCurrency[]
  /** Row types the dashboard does not use (card payments, adjustments, …). */
  ignoredActions: IgnoredAction[]
  /** Every stock split applied to a position, oldest first. */
  appliedSplits: AppliedSplitNote[]
  /** Price changes that may be splits and wait for the user's answer, oldest first. */
  suspectedSplits: SuspectedSplit[]
  /**
   * Split rows whose other half is not in the file, split rows that state no
   * ratio, and single `Stock split` rows whose ratio the holding before them
   * does not pin down. Not applied.
   */
  unpairedSplitRows: number
  /** Rows that moved shares without a trade, by action, most rows first. */
  shareMovements: ShareMovement[]
  history: HistoryCheck
  /** Dividend rows whose withholding tax could not be converted to the base currency. */
  unconvertedTaxRows: number
  /** Fee amounts in another currency, left out of the fee total. */
  excludedFeeRows: number
  /** Dividend rows in the base currency that return capital: counted as cash received, not as income. */
  capitalReturnRows: number
  /** `Dividend (Tax exempted)` rows in the base currency: counted as income, though the label also covers repayments of share premium. */
  taxExemptedRows: number
  /**
   * `Currency conversion` rows, in any currency. They move cash between the
   * account's currencies, so with any of them the cash balance is not checked.
   * Those whose fee is not known are also in `ignoredActions`.
   */
  conversionRows: number
  /** Conversion rows whose fee was read from their Total (`conversionFeeFromTotal`). */
  conversionFeesFromTotal: number
  categories: ExportCategories
}

export interface Portfolio {
  baseCurrency: string
  transactions: NormalizedTransaction[]
  positions: Position[]
  quality: DataQuality
  /** First and last day of any dated row, `YYYY-MM-DD`. Empty strings when nothing is dated. */
  dateRange: { start: string; end: string }
}
