import { describe, expect, it } from 'vitest'
import { ACME, GLOBEX, buy, dividend, load, position, type Row } from '../__fixtures__/csv'
import { dividendGrowth, dividendsByPeriod, medianPeriodAmount, quarterLabel, summarizeDividends } from './dividends'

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
    // It takes money back but is not a payment: the last payment is still the one before it.
    expect(summary.byStock[0]).toMatchObject({ net: 8, paymentCount: 1, lastDay: '2024-03-01' })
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

describe('dividend ratios', () => {
  it('averages net income over the payments', () => {
    const summary = summaryOf([
      dividend('2024-03-01 09:00:00', ACME, 3),
      dividend('2024-06-01 09:00:00', ACME, 4),
      dividend('2024-04-01 09:00:00', GLOBEX, 20)
    ])
    expect(summary.averagePayment).toBe(9) // 27 ÷ 3
    expect(summary.byStock.map((stock) => [stock.ticker, stock.averagePayment])).toEqual([
      ['GLBX', 20],
      ['ACME', 3.5] // 7 ÷ 2
    ])
  })

  it('counts a negative adjustment in the net amount but not as a payment', () => {
    const summary = summaryOf([
      dividend('2024-03-01 09:00:00', ACME, 10),
      dividend('2024-03-05 09:00:00', ACME, -2, { perShare: 0, action: 'Dividend (Ordinary)' })
    ])
    expect(summary.averagePayment).toBe(8) // 8 ÷ 1
    expect(summary.byStock[0].averagePayment).toBe(8)
  })

  it('states withholding tax as a share of gross', () => {
    // 8.50 net + 1.50 tax = 10 gross: 15%.
    const one = summaryOf([dividend('2024-03-01 09:00:00', ACME, 8.5, { tax: 1.5 })])
    expect(one.taxShare).toBeCloseTo(15, 10)

    // 8.50 + 1.50 and 10 + 0: 1.50 of 20 gross.
    const two = summaryOf([dividend('2024-03-01 09:00:00', ACME, 8.5, { tax: 1.5 }), dividend('2024-04-01 09:00:00', GLOBEX, 10)])
    expect(two.taxShare).toBeCloseTo(7.5, 10)

    expect(summaryOf([dividend('2024-03-01 09:00:00', ACME, 10)]).taxShare).toBe(0)
  })

  it('takes the tax share over tax it could convert only', () => {
    // 7.65 net; 1.50 USD of tax is 1.35 at the payment's own 0.90: 1.35 of 9 gross.
    const summary = summaryOf([
      dividend('2024-03-01 09:00:00', ACME, 7.65, { perShare: 0.85, currency: 'USD', tax: 1.5, taxCurrency: 'USD' })
    ])
    expect(summary.taxShare).toBeCloseTo(15, 8)
  })

  it("states each stock's part of all net dividends", () => {
    const summary = summaryOf([
      dividend('2024-03-01 09:00:00', ACME, 3),
      dividend('2024-06-01 09:00:00', ACME, 4),
      dividend('2024-04-01 09:00:00', GLOBEX, 20)
    ])
    const [globex, acme] = summary.byStock
    expect(globex.shareOfTotal).toBeCloseTo((20 / 27) * 100, 10) // 74.07
    expect(acme.shareOfTotal).toBeCloseTo((7 / 27) * 100, 10) // 25.93
    expect(globex.shareOfTotal + acme.shareOfTotal).toBeCloseTo(100, 10)
  })

  it('takes the share of the stocks shown, so one position alone is all of it', () => {
    const rows = [dividend('2024-03-01 09:00:00', ACME, 3), dividend('2024-04-01 09:00:00', GLOBEX, 20)]
    expect(summaryOf(rows, ACME.isin).byStock[0].shareOfTotal).toBe(100)
  })

  it('gives zeroes without payments, and no share when the total is not positive', () => {
    expect(summarizeDividends([], [])).toMatchObject({ totalNet: 0, paymentCount: 0, averagePayment: 0, taxShare: 0, byStock: [] })
    const reversed = summaryOf([dividend('2024-03-05 09:00:00', ACME, -2, { perShare: 0, action: 'Dividend (Ordinary)' })])
    expect(reversed).toMatchObject({ totalNet: -2, paymentCount: 0, averagePayment: 0, taxShare: 0 })
    expect(reversed.byStock[0]).toMatchObject({ net: -2, paymentCount: 0, averagePayment: 0, shareOfTotal: 0, lastDay: '' })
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

  it('leaves a payment without a date out', () => {
    const [dated] = summaryOf([dividend('2024-03-31 09:00:00', ACME, 4)]).payments
    const undated = { ...dated, day: '', net: 5 }
    expect(dividendsByPeriod([undated, dated], 'year')).toEqual([{ key: '2024', amount: 4, cumulative: 4, paymentCount: 1 }])
  })
})

describe('medianPeriodAmount', () => {
  const months = (...amounts: number[]) =>
    dividendsByPeriod(
      summaryOf(amounts.map((amount, index) => dividend(`2024-${String(index + 1).padStart(2, '0')}-10 09:00:00`, ACME, amount))).payments,
      'month'
    )

  it('is the middle amount of an odd number of periods', () => {
    expect(medianPeriodAmount(months(30, 1, 8))).toBe(8) // 1, 8, 30
  })

  it('is halfway between the two middle amounts of an even number', () => {
    expect(medianPeriodAmount(months(30, 1, 8, 4))).toBe(6) // 1, 4, 8, 30
    expect(medianPeriodAmount(months(2, 5))).toBe(3.5)
  })

  it('is the amount itself for one period, and zero for none', () => {
    expect(medianPeriodAmount(months(12))).toBe(12)
    expect(medianPeriodAmount([])).toBe(0)
  })

  it('takes the periods as totals, not the single payments', () => {
    // January 1 + 9, February 4, March 6: the periods are 10, 4 and 6.
    const { payments } = summaryOf([
      dividend('2024-01-05 09:00:00', ACME, 1),
      dividend('2024-01-20 09:00:00', GLOBEX, 9),
      dividend('2024-02-05 09:00:00', ACME, 4),
      dividend('2024-03-05 09:00:00', ACME, 6)
    ])
    expect(medianPeriodAmount(dividendsByPeriod(payments, 'month'))).toBe(6)
  })

  it('does not reorder the periods it is given', () => {
    const periods = months(30, 1, 8)
    medianPeriodAmount(periods)
    expect(periods.map((period) => period.amount)).toEqual([30, 1, 8])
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
