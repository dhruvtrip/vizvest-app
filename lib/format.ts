import { dayKeyToDate } from '@/lib/portfolio/time'

/**
 * Number, money and date formatting for the dashboard.
 * Dates are calendar days from the export (UTC) and are always formatted in
 * UTC, so the day shown never shifts with the viewer's timezone.
 */

const CURRENCY_SYMBOLS: Record<string, string> = {
  USD: '$',
  EUR: '€',
  GBP: '£',
  JPY: '¥',
  CHF: 'CHF',
  CAD: 'C$',
  AUD: 'A$'
}

const twoDecimals = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const shareFormat = new Intl.NumberFormat('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 4 })

export function getCurrencySymbol(currency: string): string {
  return CURRENCY_SYMBOLS[currency.toUpperCase()] || currency
}

/** `€1,234.50`, `-€12.00`, `581.60p`. An amount that rounds to zero never shows a minus sign. */
export function formatCurrency(amount: number, currency: string): string {
  const rounded = Math.round(Math.abs(amount) * 100) / 100
  const sign = amount < 0 && rounded > 0 ? '-' : ''
  const figure = twoDecimals.format(rounded)
  // Pence (GBX, written GBp by some sources) follow the number.
  if (currency.toUpperCase() === 'GBX') return `${sign}${figure}p`
  return `${sign}${getCurrencySymbol(currency)}${figure}`
}

/** Like `formatCurrency`, with a `+` on gains. */
export function formatSignedCurrency(amount: number, currency: string): string {
  const formatted = formatCurrency(amount, currency)
  return amount >= 0.005 ? `+${formatted}` : formatted
}

/** Share quantity with up to four decimals. */
export function formatShares(shares: number): string {
  return shareFormat.format(shares)
}

type DayStyle = 'medium' | 'short' | 'weekday'

const DAY_FORMATS: Record<DayStyle, Intl.DateTimeFormat> = {
  medium: new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }),
  short: new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }),
  weekday: new Intl.DateTimeFormat('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC'
  })
}

const MONTH_FORMATS = {
  short: new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' }),
  long: new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })
}

/** Formats a `YYYY-MM-DD` day: `Dec 8, 2024` (medium), `Dec 8` (short), `Sun, Dec 8, 2024` (weekday). */
export function formatDay(dayKey: string | undefined | null, style: DayStyle = 'medium'): string {
  if (!dayKey) return '—'
  return DAY_FORMATS[style].format(dayKeyToDate(dayKey))
}

/** Formats a `YYYY-MM` month: `Dec 2024` (short) or `December 2024` (long). */
export function formatMonth(monthKey: string, style: 'short' | 'long' = 'short'): string {
  return MONTH_FORMATS[style].format(dayKeyToDate(`${monthKey}-01`))
}
