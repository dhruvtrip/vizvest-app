import type { NormalizedTransaction } from '@/types/trading212'
import { dividendRole } from '../income'
import { compareText } from '../text'
import type { Position } from '../types'

/**
 * Dividend income.
 *
 * `Total` on a dividend row is the net amount that reached the account, in the
 * base currency. Gross is net plus the tax withheld at source. `Price / share`
 * on these rows is also net of that tax.
 *
 * Rows that pay back capital (return of capital, demerger, interim
 * liquidation) are not income and are left out of every figure here; they are
 * counted in `capitalReturns`. A reversal (`Dividend adjustment`, or a negative
 * Total) counts in the amounts but is not a payment: it is in no payment count
 * and no average's divisor.
 */

export interface DividendPayment {
  /** `YYYY-MM-DD`, empty when the row has no valid date. */
  day: string
  /** Sort key of the payment time (UTC milliseconds). */
  sortKey: number
  positionId: string
  ticker: string
  name: string
  gross: number
  tax: number
  net: number
  shares: number
  /** Net amount per share in `perShareCurrency`, as exported. */
  perShare: number
  perShareCurrency: string
  /** True for a reversal of an earlier payment: counted in the amounts, not as a payment. */
  reversal: boolean
}

export interface StockDividends {
  positionId: string
  ticker: string
  name: string
  gross: number
  tax: number
  net: number
  /** Payments, reversals left out. */
  paymentCount: number
  /** Net income per payment. Zero without payments. */
  averagePayment: number
  /** This stock's net income as a share of all net dividends, 0 to 100. Zero when the total is not positive. */
  shareOfTotal: number
  /** Day of the most recent payment (not reversal), `YYYY-MM-DD`. Empty without one. */
  lastDay: string
  /** Net per share of the most recent payment that states one. */
  lastPerShare: { amount: number; currency: string } | null
}

export interface DividendSummary {
  totalGross: number
  totalTax: number
  totalNet: number
  /** Payments, reversals left out. */
  paymentCount: number
  /** Net income per payment. Zero without payments. */
  averagePayment: number
  /** Withholding tax as a share of gross dividends, 0 to 100. Zero when gross is not positive. */
  taxShare: number
  /** Oldest first. */
  payments: DividendPayment[]
  /** Largest net income first. */
  byStock: StockDividends[]
  /** Rows whose withholding tax could not be converted and is counted as zero. */
  unconvertedTaxRows: number
  /** Capital paid back as dividends, left out of every figure above. `count` leaves reversals out. */
  capitalReturns: { total: number; count: number }
}

export type DividendPeriod = 'month' | 'quarter' | 'year'

export interface DividendPeriodTotal {
  /** `YYYY-MM`, `YYYY-Qn` or `YYYY` */
  key: string
  amount: number
  /** Running total up to and including this period. */
  cumulative: number
  /** Payments, reversals left out. */
  paymentCount: number
}

export interface YearComparison {
  year: string
  total: number
  paymentCount: number
  /** Change on the calendar year before, in percent. Undefined when that year paid nothing. */
  growth?: number
}

const UNKNOWN_POSITION = 'unknown'

/**
 * Dividend payments in the base currency.
 * @param positionId Limit the summary to one position.
 */
export function summarizeDividends(
  transactions: NormalizedTransaction[],
  positions: Position[],
  positionId?: string
): DividendSummary {
  const byId = new Map(positions.map((position) => [position.id, position]))
  const payments: DividendPayment[] = []
  const capitalReturns = { total: 0, count: 0 }
  let unconvertedTaxRows = 0

  for (const transaction of transactions) {
    if (transaction.kind !== 'dividend' || !transaction.inBaseCurrency) continue
    const id = transaction.positionId ?? UNKNOWN_POSITION
    if (positionId !== undefined && id !== positionId) continue

    const role = dividendRole(transaction)
    if (role === 'capital-return') {
      capitalReturns.total += transaction.totalInBaseCurrency
      if (transaction.totalInBaseCurrency >= 0) capitalReturns.count++
      continue
    }
    if (transaction.withholdingTaxInBaseCurrency === null) unconvertedTaxRows++
    const tax = transaction.withholdingTaxInBaseCurrency ?? 0
    const net = transaction.totalInBaseCurrency
    const position = byId.get(id)
    const ticker = position?.ticker ?? transaction.Ticker ?? '—'

    payments.push({
      day: transaction.when?.dayKey ?? '',
      sortKey: transaction.when?.sortKey ?? Number.NEGATIVE_INFINITY,
      positionId: id,
      ticker,
      name: position?.name ?? transaction.Name ?? ticker,
      gross: net + tax,
      tax,
      net,
      shares: transaction['No. of shares'] ?? 0,
      perShare: transaction['Price / share'] ?? 0,
      perShareCurrency: transaction['Currency (Price / share)'] ?? '',
      reversal: role === 'reversal'
    })
  }
  payments.sort((a, b) => a.sortKey - b.sortKey)

  const stocks = new Map<string, StockDividends>()
  for (const payment of payments) {
    let stock = stocks.get(payment.positionId)
    if (!stock) {
      stock = {
        positionId: payment.positionId,
        ticker: payment.ticker,
        name: payment.name,
        gross: 0,
        tax: 0,
        net: 0,
        paymentCount: 0,
        averagePayment: 0,
        shareOfTotal: 0,
        lastDay: '',
        lastPerShare: null
      }
      stocks.set(payment.positionId, stock)
    }
    stock.gross += payment.gross
    stock.tax += payment.tax
    stock.net += payment.net
    if (payment.reversal) continue
    stock.paymentCount++
    // Payments are oldest first, so the last one seen is the most recent.
    stock.lastDay = payment.day
    // Some payments state no per-share amount; keep the last payment that does.
    if (payment.perShare > 0) stock.lastPerShare = { amount: payment.perShare, currency: payment.perShareCurrency }
  }

  const sum = (pick: (payment: DividendPayment) => number) =>
    payments.reduce((total, payment) => total + pick(payment), 0)
  const totalGross = sum((payment) => payment.gross)
  const totalTax = sum((payment) => payment.tax)
  const totalNet = sum((payment) => payment.net)
  const paymentCount = payments.filter((payment) => !payment.reversal).length
  for (const stock of stocks.values()) {
    stock.averagePayment = stock.paymentCount > 0 ? stock.net / stock.paymentCount : 0
    stock.shareOfTotal = totalNet > 0 ? (stock.net / totalNet) * 100 : 0
  }

  return {
    totalGross,
    totalTax,
    totalNet,
    paymentCount,
    averagePayment: paymentCount > 0 ? totalNet / paymentCount : 0,
    taxShare: totalGross > 0 ? (totalTax / totalGross) * 100 : 0,
    payments,
    byStock: [...stocks.values()].sort((a, b) => b.net - a.net || compareText(a.ticker, b.ticker)),
    unconvertedTaxRows,
    capitalReturns
  }
}

function periodKey(day: string, period: DividendPeriod): string {
  const year = day.slice(0, 4)
  if (period === 'year') return year
  if (period === 'month') return day.slice(0, 7)
  return `${year}-Q${Math.floor((Number(day.slice(5, 7)) - 1) / 3) + 1}`
}

/** Net dividends per period that had a payment, oldest first. Undated payments are left out. */
export function dividendsByPeriod(payments: DividendPayment[], period: DividendPeriod): DividendPeriodTotal[] {
  const totals = new Map<string, DividendPeriodTotal>()
  for (const payment of payments) {
    if (!payment.day) continue
    const key = periodKey(payment.day, period)
    const entry = totals.get(key) ?? { key, amount: 0, cumulative: 0, paymentCount: 0 }
    entry.amount += payment.net
    if (!payment.reversal) entry.paymentCount++
    totals.set(key, entry)
  }
  const ordered = [...totals.values()].sort((a, b) => compareText(a.key, b.key))
  let running = 0
  for (const entry of ordered) {
    running += entry.amount
    entry.cumulative = running
  }
  return ordered
}

/** The median amount of the periods given: periods that had a payment. Zero without any. */
export function medianPeriodAmount(periods: DividendPeriodTotal[]): number {
  if (periods.length === 0) return 0
  const sorted = periods.map((period) => period.amount).sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

/**
 * Net dividends per calendar year that had a payment, with the change on the
 * calendar year before. No change is given when that year paid nothing.
 */
export function dividendGrowth(payments: DividendPayment[]): YearComparison[] {
  const years = dividendsByPeriod(payments, 'year')
  const totals = new Map(years.map((entry) => [entry.key, entry.amount]))
  return years.map((entry) => {
    const previous = totals.get(String(Number(entry.key) - 1)) ?? 0
    return {
      year: entry.key,
      total: entry.amount,
      paymentCount: entry.paymentCount,
      growth: previous > 0 ? ((entry.amount - previous) / previous) * 100 : undefined
    }
  })
}

/** Label for a period key: `Jan 2024`-style labels are built by the caller; quarters read `Q1 2024`. */
export function quarterLabel(key: string): string {
  const [year, quarter] = key.split('-')
  return `${quarter} ${year}`
}
