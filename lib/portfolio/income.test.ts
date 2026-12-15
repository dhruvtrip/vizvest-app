import { describe, expect, it } from 'vitest'
import { isDividendAdjustment, isTaxExemptedDividend } from '@/lib/transaction-utils'
import { ACME, GLOBEX, buy, deposit, dividend, load, position, sell } from './__fixtures__/csv'
import { dividendRole, paysOnShares } from './income'
import { calculateOverview } from './metrics/overview'
import { dividendsByPeriod, summarizeDividends } from './metrics/dividends'
import type { Trading212Transaction } from '@/types/trading212'

const row = (Action: string, Total: number): Trading212Transaction => ({ Action, Time: '2024-01-01 00:00:00', Total, 'Currency (Total)': 'EUR' })

describe('dividend labels', () => {
  it.each([
    ['Dividend (Tax exempted)', true],
    ['Dividend (Tax exempted manufactured payment)', true],
    ['Dividend (TAX_EXEMPTED_NON_US)', true],
    ['Dividend (Ordinary)', false],
    ['Interest on cash', false]
  ])('%s is tax exempted: %s', (action, expected) => {
    expect(isTaxExemptedDividend(action)).toBe(expected)
  })

  it.each([
    ['Dividend adjustment', true],
    ['Dividend (Adjustment)', true],
    [' dividend  adjustment ', true],
    ['Dividend (Ordinary)', false],
    ['Result adjustment', false]
  ])('%s is a dividend adjustment: %s', (action, expected) => {
    expect(isDividendAdjustment(action)).toBe(expected)
  })

  it('gives every dividend row one role', () => {
    expect(dividendRole(row('Dividend (Ordinary)', 5))).toBe('payment')
    expect(dividendRole(row('Dividend (Ordinary)', 0))).toBe('payment')
    expect(dividendRole(row('Dividend (Ordinary)', -5))).toBe('reversal')
    expect(dividendRole(row('Dividend adjustment', 0.5))).toBe('reversal')
    expect(dividendRole(row('Dividend (Return of capital)', 5))).toBe('capital-return')
    expect(dividendRole(row('Dividend (Return of capital)', -5))).toBe('capital-return')
  })

  it('takes only a positive payment as proof of shares held', () => {
    expect(paysOnShares(row('Dividend (Ordinary)', 5))).toBe(true)
    expect(paysOnShares(row('Dividend (Demerger)', 5))).toBe(true)
    expect(paysOnShares(row('Dividend (Ordinary)', -5))).toBe(false)
    expect(paysOnShares(row('Dividend (Ordinary)', 0))).toBe(false)
    expect(paysOnShares(row('Dividend adjustment', 5))).toBe(false)
  })
})

describe('capital returned as a dividend', () => {
  const rows = [
    deposit('2024-01-01 09:00:00', 1000),
    buy('2024-01-02 10:00:00', ACME, 10, 100),
    dividend('2024-03-01 09:00:00', ACME, 5, { tax: 1 }),
    dividend('2024-04-01 09:00:00', ACME, 20, { action: 'Dividend (Return of capital)', tax: 2 }),
    dividend('2024-05-01 09:00:00', ACME, 4, { action: 'Dividend (Demerger)' }),
    // Paid for by the capital returned: without it the account would be 25 short.
    buy('2024-05-02 10:00:00', ACME, 1, 25)
  ]

  it('is cash received, not dividend income', () => {
    const portfolio = load(rows)
    const overview = calculateOverview(portfolio)
    expect(overview.dividendsNet).toBe(5)
    expect(overview.capitalReturns).toEqual({ total: 24, count: 2 })
    expect(position(portfolio, ACME.isin)).toMatchObject({ dividendsNet: 5, dividendCount: 1, capitalReturned: 24 })
    expect(portfolio.quality).toMatchObject({ capitalReturnRows: 2, taxExemptedRows: 0 })
    // Still cash: the second buy is paid for.
    expect(portfolio.quality.history).toMatchObject({ cashChecked: true, cashShortfall: null, incomplete: false })
  })

  it('is left out of every dividend figure, its tax included', () => {
    const portfolio = load(rows)
    const summary = summarizeDividends(portfolio.transactions, portfolio.positions)
    expect(summary).toMatchObject({ totalNet: 5, totalTax: 1, totalGross: 6, paymentCount: 1, averagePayment: 5 })
    expect(summary.capitalReturns).toEqual({ total: 24, count: 2 })
    expect(summary.payments).toHaveLength(1)
    expect(dividendsByPeriod(summary.payments, 'month').map((month) => month.key)).toEqual(['2024-03'])
    expect(summarizeDividends(portfolio.transactions, portfolio.positions, ACME.isin).capitalReturns.total).toBe(24)
    expect(summarizeDividends(portfolio.transactions, portfolio.positions, GLOBEX.isin).capitalReturns.total).toBe(0)
  })

  it('changes neither cost basis nor realised profit', () => {
    const plain = load([deposit('2024-01-01 09:00:00', 1000), buy('2024-01-02 10:00:00', ACME, 10, 50), sell('2024-02-01 10:00:00', ACME, 5, 60, 50)])
    const withReturn = load([
      deposit('2024-01-01 09:00:00', 1000),
      buy('2024-01-02 10:00:00', ACME, 10, 50),
      dividend('2024-01-15 09:00:00', ACME, 30, { action: 'Dividend (Return of capital)' }),
      sell('2024-02-01 10:00:00', ACME, 5, 60, 50)
    ])
    expect(position(withReturn, ACME.isin)).toMatchObject({
      costBasis: position(plain, ACME.isin).costBasis,
      realizedResult: 50,
      quality: 'verified'
    })
  })

  it('still proves the shares it was paid on were held', () => {
    const portfolio = load([
      deposit('2024-01-01 09:00:00', 1000),
      buy('2024-01-02 10:00:00', ACME, 10, 50),
      dividend('2024-03-01 09:00:00', ACME, 30, { action: 'Dividend (Return of capital)', shares: 25 })
    ])
    expect(position(portfolio, ACME.isin)).toMatchObject({ partialReason: 'dividend', missingShares: 15 })
  })

  it('leaves its unconvertible tax out of the count of tax not converted', () => {
    const portfolio = load([
      dividend('2024-03-01 09:00:00', ACME, 7.65, { action: 'Dividend (Return of capital)', perShare: 0.85, currency: 'USD', tax: 1, taxCurrency: 'GBP' })
    ])
    expect(portfolio.quality.unconvertedTaxRows).toBe(0)
  })

  it('counts tax exempted dividends as income', () => {
    const portfolio = load([dividend('2024-03-01 09:00:00', ACME, 6, { action: 'Dividend (Tax exempted)' })])
    expect(calculateOverview(portfolio)).toMatchObject({ dividendsNet: 6, capitalReturns: { total: 0, count: 0 } })
    expect(portfolio.quality.taxExemptedRows).toBe(1)
  })
})

describe('dividend reversals', () => {
  const rows = [
    deposit('2024-01-01 09:00:00', 1000),
    buy('2024-01-02 10:00:00', ACME, 10, 50),
    dividend('2024-03-01 09:00:00', ACME, 8.5, { tax: 1.5 }),
    // Taken back in full, its tax with it, and stating more shares than were held.
    dividend('2024-03-04 09:00:00', ACME, -8.5, { tax: 1.5, shares: 40, perShare: 0.2125 }),
    dividend('2024-03-05 09:00:00', ACME, 8, { tax: 1.4, perShare: 0.8 }),
    dividend('2024-04-02 09:00:00', ACME, 0.3, { action: 'Dividend adjustment', shares: 40, perShare: 0.0075 })
  ]

  it('reduce income but are not payments', () => {
    const portfolio = load(rows)
    expect(position(portfolio, ACME.isin)).toMatchObject({ dividendCount: 2, quality: 'verified', partialReason: null })
    expect(position(portfolio, ACME.isin).dividendsNet).toBeCloseTo(8.3, 10)
    const summary = summarizeDividends(portfolio.transactions, portfolio.positions)
    expect(summary.paymentCount).toBe(2)
    expect(summary.totalNet).toBeCloseTo(8.3, 10)
    expect(summary.averagePayment).toBeCloseTo(4.15, 10)
    expect(summary.payments.map((payment) => payment.reversal)).toEqual([false, true, false, true])
    expect(summary.byStock[0]).toMatchObject({ paymentCount: 2, lastDay: '2024-03-05', lastPerShare: { amount: 0.8, currency: 'EUR' } })
    expect(dividendsByPeriod(summary.payments, 'month').map(({ key, paymentCount }) => [key, paymentCount])).toEqual([
      ['2024-03', 2],
      ['2024-04', 0]
    ])
  })

  it('take their tax back with them', () => {
    const portfolio = load(rows)
    const summary = summarizeDividends(portfolio.transactions, portfolio.positions)
    expect(summary.totalTax).toBeCloseTo(1.4, 10)
    expect(summary.totalGross).toBeCloseTo(9.7, 10)
  })
})
