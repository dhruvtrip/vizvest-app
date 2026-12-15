import type { Trading212Transaction } from '@/types/trading212'
import { isCapitalReturn, isDividendAdjustment } from '@/lib/transaction-utils'

/**
 * What a dividend row is for the figures.
 * - `payment`: dividend income paid.
 * - `reversal`: a `Dividend adjustment`, or a dividend row with a negative
 *   Total. It takes back (part of) an earlier payment: it counts in the
 *   totals, but is not a payment of its own.
 * - `capital-return`: capital paid back (return of capital, demerger, interim
 *   liquidation). Cash received, but not dividend income.
 */
export type DividendRole = 'payment' | 'reversal' | 'capital-return'

/** The role of a dividend row. Only meaningful for rows of kind `dividend`. */
export function dividendRole(transaction: Trading212Transaction): DividendRole {
  if (isCapitalReturn(transaction.Action)) return 'capital-return'
  if (isDividendAdjustment(transaction.Action) || transaction.Total < 0) return 'reversal'
  return 'payment'
}

/**
 * True when the row pays out on the shares it states, so they were held on
 * its record date: a payment of income or of capital with a positive Total.
 * A reversal only restates an earlier payment.
 */
export function paysOnShares(transaction: Trading212Transaction): boolean {
  return transaction.Total > 0 && !isDividendAdjustment(transaction.Action)
}
