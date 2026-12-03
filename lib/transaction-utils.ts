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
  RESULT_ADJUSTMENT: 'Result adjustment'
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
  return 'other'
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
