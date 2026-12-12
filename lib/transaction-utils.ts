/**
 * Trading 212 transaction actions.
 * Single source of truth for what each value of the export's Action column means.
 */

export const TransactionAction = {
  MARKET_BUY: 'Market buy',
  LIMIT_BUY: 'Limit buy',
  STOP_BUY: 'Stop buy',
  STOP_LIMIT_BUY: 'Stop limit buy',
  MARKET_SELL: 'Market sell',
  LIMIT_SELL: 'Limit sell',
  STOP_SELL: 'Stop sell',
  STOP_LIMIT_SELL: 'Stop limit sell',
  DEPOSIT: 'Deposit',
  WITHDRAWAL: 'Withdrawal',
  DIVIDEND: 'Dividend (Dividend)',
  INTEREST: 'Interest on cash',
  LENDING_INTEREST: 'Lending interest',
  STOCK_SPLIT_CLOSE: 'Stock split close',
  STOCK_SPLIT_OPEN: 'Stock split open',
  /** Older exports: one row per split, `No. of shares` stating the change. */
  STOCK_SPLIT: 'Stock split',
  RESULT_ADJUSTMENT: 'Result adjustment',
  CURRENCY_CONVERSION: 'Currency conversion',
  STOCK_DISTRIBUTION: 'Stock distribution',
  CUSTOM_STOCK_DISTRIBUTION: 'Custom stock distribution',
  SPIN_OFF: 'Spin off',
  TRANSFER_IN: 'Transfer in',
  TRANSFER_OUT: 'Transfer out'
} as const

export type TransactionActionType = typeof TransactionAction[keyof typeof TransactionAction]

/** What a row is, independent of the exact wording Trading 212 used. */
export type TransactionKind =
  | 'buy'
  | 'sell'
  | 'dividend'
  | 'deposit'
  | 'withdrawal'
  | 'interest'
  | 'split-close'
  | 'split-open'
  /** A correction Trading 212 makes to realised profit. Cash, tied to no stock. */
  | 'adjustment'
  /**
   * Shares that arrive without a trade: a stock distribution (stock dividend,
   * spin-off, takeover paid in shares, warrants), or a transfer in from
   * another account. Their cost is not in the file.
   */
  | 'shares-in'
  /**
   * Shares that leave without a trade: a transfer out, or the zero-price,
   * zero-total sell Trading 212 exports for the shares given up in a takeover
   * paid in shares. No cash moves and nothing is realised.
   */
  | 'shares-out'
  /** The older single `Stock split` row. */
  | 'split-single'
  /** Cash moved between the account's currencies. `Total` is the fee charged. */
  | 'conversion'
  | 'other'

const BUY_ACTIONS: ReadonlySet<string> = new Set([
  TransactionAction.MARKET_BUY,
  TransactionAction.LIMIT_BUY,
  TransactionAction.STOP_BUY,
  TransactionAction.STOP_LIMIT_BUY
].map((action) => action.toLowerCase()))

const SELL_ACTIONS: ReadonlySet<string> = new Set([
  TransactionAction.MARKET_SELL,
  TransactionAction.LIMIT_SELL,
  TransactionAction.STOP_SELL,
  TransactionAction.STOP_LIMIT_SELL
].map((action) => action.toLowerCase()))

const INTEREST_ACTIONS: ReadonlySet<string> = new Set([
  TransactionAction.INTEREST,
  TransactionAction.LENDING_INTEREST
].map((action) => action.toLowerCase()))

/** Share movements without a trade. Matched on the whole action, so an unknown wording stays `other`. */
const SHARES_IN_ACTIONS: ReadonlySet<string> = new Set([
  'stock distribution',
  'custom stock distribution',
  'spin off',
  'spin-off',
  'spinoff',
  'stock dividend',
  'stock dividends',
  'scrip dividend',
  'scrip dividends',
  'transfer in'
])

const SHARES_OUT_ACTIONS: ReadonlySet<string> = new Set(['transfer out'])

const normalise = (action: unknown): string =>
  typeof action === 'string' ? action.trim().toLowerCase() : ''

/** Classifies an Action value. Anything not recognised is `other` and is never counted as money in or out. */
export function classifyAction(action: unknown): TransactionKind {
  const value = normalise(action)
  if (!value) return 'other'
  if (BUY_ACTIONS.has(value)) return 'buy'
  if (SELL_ACTIONS.has(value)) return 'sell'
  // "Dividend (Ordinary)", "Dividend (Bonus)", "Dividend adjustment", …
  if (value.startsWith('dividend')) return 'dividend'
  if (value === 'deposit') return 'deposit'
  if (value === 'withdrawal') return 'withdrawal'
  if (INTEREST_ACTIONS.has(value)) return 'interest'
  if (value === 'stock split close') return 'split-close'
  if (value === 'stock split open') return 'split-open'
  if (value === 'result adjustment') return 'adjustment'
  if (SHARES_IN_ACTIONS.has(value)) return 'shares-in'
  if (SHARES_OUT_ACTIONS.has(value)) return 'shares-out'
  if (value === 'stock split') return 'split-single'
  if (value === 'currency conversion') return 'conversion'
  return 'other'
}

/**
 * The label of a dividend row, lower case: `ordinary` for `Dividend (Ordinary)`,
 * `return of capital` for `Dividend (Return of capital)`. Empty when the row has none.
 */
export function dividendLabel(action: unknown): string {
  const match = /\(([^)]*)\)\s*$/.exec(normalise(action))
  return match ? match[1].trim().replace(/\s+/g, ' ') : ''
}

/**
 * Dividend labels that pay back capital instead of distributing profit, with
 * their manufactured-payment and non-US variants. Labels that can be either
 * (`Tax exempted`) are not on the list: the row does not say which it is.
 */
const CAPITAL_RETURN_LABELS: ReadonlySet<string> = new Set(['return of capital', 'demerger', 'interim liquidation'])

/** A dividend label without its manufactured-payment and non-US variants: `return of capital` for `RETURN_OF_CAPITAL_NON_US`. */
function plainDividendLabel(action: unknown): string {
  return dividendLabel(action)
    .replace(/[\s_]+manufactured[\s_]+payment$/, '')
    .replace(/[\s_]+non[\s_]+us$/, '')
    .replace(/_/g, ' ')
}

/** True for a dividend row that returns capital (return of capital, demerger, interim liquidation). */
export function isCapitalReturn(action: unknown): boolean {
  if (classifyAction(action) !== 'dividend') return false
  return CAPITAL_RETURN_LABELS.has(plainDividendLabel(action))
}

/**
 * True for `Dividend (Tax exempted)` and its variants. Trading 212 uses the
 * label for ordinary dividends paid without withholding tax and for
 * repayments of share premium, which return capital; the row does not say which.
 */
export function isTaxExemptedDividend(action: unknown): boolean {
  return classifyAction(action) === 'dividend' && plainDividendLabel(action) === 'tax exempted'
}

/** True for `Dividend adjustment` (or `Dividend (Adjustment)`): a correction to an earlier payment, not a payment. */
export function isDividendAdjustment(action: unknown): boolean {
  return /^dividend\s*(\(\s*adjustment\s*\)|adjustment)$/.test(normalise(action))
}

/** Buy order of any type (market, limit, stop, stop limit). */
export function isBuyAction(action: string): boolean {
  return classifyAction(action) === 'buy'
}

/** Sell order of any type (market, limit, stop, stop limit). */
export function isSellAction(action: string): boolean {
  return classifyAction(action) === 'sell'
}

/** Buy or sell. */
export function isTradeAction(action: string): boolean {
  const kind = classifyAction(action)
  return kind === 'buy' || kind === 'sell'
}

/** Any dividend row, whatever its sub-type. */
export function isDividendAction(action: string): boolean {
  return classifyAction(action) === 'dividend'
}

export function isDepositAction(action: string): boolean {
  return classifyAction(action) === 'deposit'
}
