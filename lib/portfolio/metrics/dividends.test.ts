import { describe, expect, it } from 'vitest'
import { ACME, GLOBEX, buy, load, position, type Row } from '../__fixtures__/csv'
import { dividendGrowth, dividendsByPeriod, quarterLabel, summarizeDividends } from './dividends'

interface DividendOptions {
  shares?: number
  /** Net amount per share, in `currency`. */
  perShare?: number
  currency?: string
  tax?: number
  taxCurrency?: string
  action?: string
}

/** A dividend row: `Total` is the net amount received in the account currency. */
function dividend(time: string, security: typeof ACME, net: number, options: DividendOptions = {}): Row {
  return {
    Action: options.action ?? 'Dividend (Dividend)',
    Time: time,
    ISIN: security.isin,
    Ticker: security.ticker,
    Name: security.name,
    'No. of shares': options.shares ?? 10,
    'Price / share': options.perShare ?? net / (options.shares ?? 10),
    'Currency (Price / share)': options.currency ?? 'EUR',
    Total: net,
    'Currency (Total)': 'EUR',
    'Withholding tax': options.tax ?? '',
    'Currency (Withholding tax)': options.tax === undefined ? '' : options.taxCurrency ?? 'EUR'
  }
}

const summaryOf = (rows: Row[], positionId?: string) => {
  const portfolio = load(rows)
  return summarizeDividends(portfolio.transactions, portfolio.positions, positionId)
}

describe('summarizeDividends', () => {
  it('adds tax back to the net amount to get gross', () => {
    const summary = summaryOf([dividend('2024-03-01 09:00:00', ACME, 8.5, { tax: 1.5 })])
    expect(summary).toMatchObject({ totalNet: 8.5, totalTax: 1.5, totalGross: 10, paymentCount: 1, unconvertedTaxRows: 0 })
  })

  it("converts tax stated in the share's currency at the payment's own rate", () => {
    // 10 shares × 0.85 USD net = 8.50 USD, received as 7.65 EUR: 0.90 EUR per USD.
    const summary = summaryOf([
      dividend('2024-03-01 09:00:00', ACME, 7.65, { perShare: 0.85, currency: 'USD', tax: 1.5, taxCurrency: 'USD' })
    ])
    expect(summary.totalTax).toBeCloseTo(1.35, 10)
    expect(summary.totalGross).toBeCloseTo(9, 10)
  })

  it('reports tax it cannot convert instead of guessing', () => {
    const summary = summaryOf([
      dividend('2024-03-01 09:00:00', ACME, 7.65, { perShare: 0.85, currency: 'USD', tax: 1, taxCurrency: 'GBP' })
    ])
    expect(summary).toMatchObject({ totalTax: 0, totalGross: 7.65, unconvertedTaxRows: 1 })
  })

  it('lets a negative adjustment reduce income', () => {
    const summary = summaryOf([
      dividend('2024-03-01 09:00:00', ACME, 10),
      dividend('2024-03-05 09:00:00', ACME, -2, { perShare: 0, action: 'Dividend (Ordinary)' })
    ])
    expect(summary.totalNet).toBe(8)
    expect(summary.byStock[0]).toMatchObject({ net: 8, paymentCount: 2, lastDay: '2024-03-05' })
    // The adjustment states no per-share amount, so the last real payment's stays.
    expect(summary.byStock[0].lastPerShare).toEqual({ amount: 1, currency: 'EUR' })
  })

  it('recognises every kind of dividend row', () => {
    const kinds = ['Dividend (Ordinary)', 'Dividend (Dividend)', 'Dividend (Bonus)', 'Dividend (Dividends paid by us corporations)', 'Dividend (Ordinary manufactured payment)']
    const summary = summaryOf(kinds.map((action, index) => dividend(`2024-03-0${index + 1} 09:00:00`, ACME, 1, { action })))
    expect(summary.paymentCount).toBe(5)
  })

  it('groups by company, largest income first, under the latest ticker', () => {
    const renamed = { ...ACME, ticker: 'ACM2', name: 'Acme Holdings' }
    const summary = summaryOf([
      dividend('2023-03-01 09:00:00', ACME, 3),
      dividend('2024-03-01 09:00:00', renamed, 4, { perShare: 0.4 }),
      dividend('2024-04-01 09:00:00', GLOBEX, 20)
    ])
    expect(summary.byStock.map((stock) => [stock.ticker, stock.net, stock.paymentCount])).toEqual([
      ['GLBX', 20, 1],
      ['ACM2', 7, 2]
    ])
    expect(summary.byStock[1]).toMatchObject({ positionId: ACME.isin, name: 'Acme Holdings', lastDay: '2024-03-01' })
    expect(summary.payments.map((payment) => payment.day)).toEqual(['2023-03-01', '2024-03-01', '2024-04-01'])
  })

  it('can be limited to one position', () => {
    const rows = [dividend('2024-03-01 09:00:00', ACME, 3), dividend('2024-04-01 09:00:00', GLOBEX, 20)]
    expect(summaryOf(rows, ACME.isin)).toMatchObject({ totalNet: 3, paymentCount: 1 })
    expect(summaryOf(rows, 'XX9999999999')).toMatchObject({ totalNet: 0, paymentCount: 0, byStock: [] })
  })

  it('leaves dividends in another account currency out', () => {
    const summary = summaryOf([
      dividend('2024-03-01 09:00:00', ACME, 3),
      dividend('2024-03-02 09:00:00', ACME, 4),
      { ...dividend('2024-03-03 09:00:00', ACME, 50), 'Currency (Total)': 'GBP' }
    ])
    expect(summary).toMatchObject({ totalNet: 7, paymentCount: 2 })
  })
})

describe('positions with dividends', () => {
  it('adds dividends to the position that paid them', () => {
    const portfolio = load([buy('2024-01-02 10:00:00', ACME, 10, 10), dividend('2024-03-01 09:00:00', ACME, 8.5, { tax: 1.5 })])
    expect(position(portfolio, ACME.isin)).toMatchObject({ dividendsNet: 8.5, dividendCount: 1, quality: 'verified' })
  })

  it('marks a stock with dividends but no trades as partial', () => {
    const portfolio = load([dividend('2024-03-01 09:00:00', ACME, 8.5)])
    expect(position(portfolio, ACME.isin)).toMatchObject({
      shares: 0,
      buyCount: 0,
      sellCount: 0,
      dividendsNet: 8.5,
      quality: 'partial',
      partialReason: 'untraded'
    })
  })
})

describe('dividendsByPeriod', () => {
  const payments = summaryOf([
    dividend('2023-12-31 23:30:00', ACME, 1),
    dividend('2024-01-01 00:15:00', ACME, 2),
    dividend('2024-03-31 09:00:00', ACME, 4),
    dividend('2024-04-01 09:00:00', ACME, 8),
    dividend('2024-04-20 09:00:00', GLOBEX, 16)
  ]).payments

  it('totals each month on its own UTC calendar', () => {
    expect(dividendsByPeriod(payments, 'month')).toEqual([
      { key: '2023-12', amount: 1, cumulative: 1, paymentCount: 1 },
      { key: '2024-01', amount: 2, cumulative: 3, paymentCount: 1 },
      { key: '2024-03', amount: 4, cumulative: 7, paymentCount: 1 },
      { key: '2024-04', amount: 24, cumulative: 31, paymentCount: 2 }
    ])
  })

  it('totals quarters and years', () => {
    expect(dividendsByPeriod(payments, 'quarter').map((entry) => [entry.key, entry.amount])).toEqual([
      ['2023-Q4', 1],
      ['2024-Q1', 6],
      ['2024-Q2', 24]
    ])
    expect(dividendsByPeriod(payments, 'year').map((entry) => [entry.key, entry.amount])).toEqual([
      ['2023', 1],
      ['2024', 30]
    ])
    expect(quarterLabel('2024-Q2')).toBe('Q2 2024')
  })
})

describe('dividendGrowth', () => {
  it('compares each year with the calendar year before', () => {
    const { payments } = summaryOf([
      dividend('2021-06-01 09:00:00', ACME, 10),
      dividend('2022-06-01 09:00:00', ACME, 15),
      dividend('2024-06-01 09:00:00', ACME, 30),
      dividend('2025-06-01 09:00:00', ACME, 24)
    ])
    expect(dividendGrowth(payments)).toEqual([
      { year: '2021', total: 10, paymentCount: 1, growth: undefined },
      { year: '2022', total: 15, paymentCount: 1, growth: 50 },
      // 2023 paid nothing, so 2024 has no year to compare with.
      { year: '2024', total: 30, paymentCount: 1, growth: undefined },
      { year: '2025', total: 24, paymentCount: 1, growth: -20 }
    ])
  })
})
