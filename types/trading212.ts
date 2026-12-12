import type { TransactionKind } from '@/lib/transaction-utils'
import type { Timestamp } from '@/lib/portfolio/time'

/**
 * Trading 212 CSV Transaction Type
 * Based on Trading 212 export format
 * 
 * Note: Some fields are optional depending on transaction type:
 * - Stock transactions (Market buy/sell): Have Ticker, shares, price
 * - Account transactions (Deposit): No ticker, shares, or price
 * - Dividend transactions: Have ticker and dividend-specific data
 */
export interface Trading212Transaction {
  Action: string
  Time: string
  ISIN?: string
  Ticker?: string
  Name?: string
  Notes?: string
  ID?: string
  'No. of shares'?: number
  'Price / share'?: number
  'Currency (Price / share)'?: string
  'Exchange rate'?: number
  Result?: number
  'Currency (Result)'?: string
  Total: number
  'Currency (Total)': string
  'Withholding tax'?: number
  'Currency (Withholding tax)'?: string
  'Currency conversion fee'?: number
  'Currency (Currency conversion fee)'?: string
  /** `Currency conversion` rows: the cash converted, in the currency it was converted from. */
  'Currency conversion from amount'?: number
  'Currency (Currency conversion from amount)'?: string
  /** `Currency conversion` rows: the cash received, in the currency it was converted to. */
  'Currency conversion to amount'?: number
  'Currency (Currency conversion to amount)'?: string
  /**
   * Every fee and transaction-tax column found on the row (currency conversion,
   * stamp duty, FINRA, deposit fee, …). Filled in by the CSV parser.
   */
  fees?: FeeEntry[]
}

/** One fee or transaction-tax column of a row, as exported. */
export interface FeeEntry {
  /** Column name, for example `Currency conversion fee` or `Stamp duty reserve tax`. */
  name: string
  /** Amount charged, always positive. */
  amount: number
  currency: string
}

/**
 * A row after normalisation: classified, timestamped and expressed in the
 * account's base currency. Built by `buildPortfolio` in `lib/portfolio`.
 */
export interface NormalizedTransaction extends Trading212Transaction {
  /** `Total` when the row is in the base currency, otherwise 0 (see `inBaseCurrency`). */
  totalInBaseCurrency: number
  detectedBaseCurrency: string
  kind: TransactionKind
  /**
   * False when the row's `Currency (Total)` is not the base currency. The
   * export holds no rate between account currencies, so such rows are left out
   * of every money figure instead of being converted on a guess.
   */
  inBaseCurrency: boolean
  /** Parsed `Time`, or null when it is missing or malformed. */
  when: Timestamp | null
  /** The position (company) this row belongs to, or null for cash rows. */
  positionId: string | null
  /** Sum of the row's fee and transaction-tax columns that are in the base currency. */
  feesInBaseCurrency: number
  /**
   * Dividend rows: tax withheld at source in the base currency. Null when the
   * export does not hold enough to convert it.
   */
  withholdingTaxInBaseCurrency: number | null
  /**
   * Trades: `No. of shares` restated in today's share units, after every
   * stock split that followed the trade.
   */
  adjustedShares: number
}

/** Which positions have history missing from the uploaded files. */
export interface PartialDataWarning {
  /** True when the file proves it does not hold the whole history: of the account, or of some positions. */
  isPartialData: boolean
  /** True when the file spends more cash than it shows coming in, so it starts after the account did. */
  startsLate: boolean
  /**
   * True when the file has trades but not one deposit. It may have been
   * exported without deposits and withdrawals, so a cash shortfall need not
   * mean that it starts late.
   */
  noDeposits: boolean
  /** Ids of the affected positions (see `Position.id`). */
  affectedPositionIds: string[]
  /** Display tickers of the affected positions, in the same order. */
  affectedTickers: string[]
  /** One sentence per affected position. */
  reasons: string[]
  /** First and last day covered by the upload, `YYYY-MM-DD`. */
  dateRange: { start: string; end: string }
}
