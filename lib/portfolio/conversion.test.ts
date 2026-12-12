import { describe, expect, it } from 'vitest'
import { getDataNotes } from '@/lib/data-notes'
import { ACME, CONVERSION_HEADER, FULL_HEADER, buy, conversion, csv, deposit, load } from './__fixtures__/csv'
import { CONVERSION_FEE_NAME, conversionFeeFromTotal, conversionFeeKnown, feesOf } from './normalize'
import { calculateOverview } from './metrics/overview'
import { parseTrading212Csv } from './parse'

const parseOne = (row: Parameters<typeof csv>[0][number], header = CONVERSION_HEADER) => {
  const parsed = parseTrading212Csv(csv([row], header))
  expect(parsed.errors).toEqual([])
  return parsed.transactions[0]
}

describe('reading currency conversion rows', () => {
  it('reads both amounts with their currencies, and never as fees', () => {
    const row = parseOne(conversion('2024-01-03 09:00:00', [100, 'EUR'], [108.2, 'USD'], 0.16))
    expect(row).toMatchObject({
      'Currency conversion from amount': 100,
      'Currency (Currency conversion from amount)': 'EUR',
      'Currency conversion to amount': 108.2,
      'Currency (Currency conversion to amount)': 'USD',
      fees: []
    })
  })

  it('reads the fee from Total when the row proves it is the fee', () => {
    const row = parseOne(conversion('2024-01-03 09:00:00', [100, 'EUR'], [108.2, 'USD'], 0.16))
    expect(conversionFeeFromTotal(row)).toEqual({ name: CONVERSION_FEE_NAME, amount: 0.16, currency: 'USD' })
    expect(feesOf(row)).toEqual([{ name: CONVERSION_FEE_NAME, amount: 0.16, currency: 'USD' }])
    // Exactly 1% of the amount received still counts; a zero fee is known, and no fee line.
    expect(conversionFeeFromTotal(parseOne(conversion('2024-01-03 09:00:00', [1.1, 'USD'], [1, 'EUR'], 0.01)))?.amount).toBe(0.01)
    const free = parseOne(conversion('2024-01-03 09:00:00', [10, 'USD'], [9.2, 'EUR'], 0))
    expect(conversionFeeKnown(free)).toBe(true)
    expect(feesOf(free)).toEqual([])
  })

  it.each([
    ['Total in the currency converted from', { 'Currency (Total)': 'EUR' }],
    ['Total above 1% of the amount received', { Total: 1.1 }],
    ['no amount converted', { 'Currency conversion from amount': '' }],
    ['no amount received', { 'Currency conversion to amount': '' }],
    ['no currency received', { 'Currency (Currency conversion to amount)': '' }]
  ])('leaves the fee unknown with %s', (_case, extra) => {
    const row = parseOne(conversion('2024-01-03 09:00:00', [100, 'EUR'], [108.2, 'USD'], 0.16, extra))
    expect(conversionFeeFromTotal(row)).toBeNull()
    expect(conversionFeeKnown(row)).toBe(false)
    expect(feesOf(row)).toEqual([])
  })

  it('uses the fee columns when the row fills them, not Total as well', () => {
    const row = parseOne(
      conversion('2024-01-03 09:00:00', [20, 'USD'], [18.4, 'EUR'], 0.03, {
        'Currency conversion fee': 0.03,
        'Currency (Currency conversion fee)': 'EUR'
      })
    )
    expect(conversionFeeFromTotal(row)).toBeNull()
    expect(conversionFeeKnown(row)).toBe(true)
    expect(feesOf(row)).toEqual([{ name: 'Currency conversion fee', amount: 0.03, currency: 'EUR' }])
  })

  it('reads nothing into a row from an export without the amount columns', () => {
    const row = parseOne({ Action: 'Currency conversion', Time: '2024-01-03 09:00:00', Total: 0.15, 'Currency (Total)': 'EUR' }, FULL_HEADER)
    expect(conversionFeeKnown(row)).toBe(false)
  })
})

describe('currency conversions in the portfolio', () => {
  const rows = [
    deposit('2024-01-02 09:00:00', 1000),
    conversion('2024-01-03 09:00:00', [50, 'USD'], [46.2, 'EUR'], 0.07),
    conversion('2024-01-04 09:00:00', [100, 'EUR'], [108.2, 'USD'], 0.16),
    conversion('2024-01-05 09:00:00', [100, 'USD'], [92, 'EUR'], 92),
    buy('2024-01-08 10:00:00', ACME, 30, 50)
  ]

  it('counts a fee in the account currency, and reports one in another currency', () => {
    const portfolio = load(rows, CONVERSION_HEADER)
    expect(calculateOverview(portfolio).fees).toEqual({ total: 0.07, lines: [{ name: CONVERSION_FEE_NAME, amount: 0.07 }] })
    expect(portfolio.quality).toMatchObject({
      conversionRows: 3,
      conversionFeesFromTotal: 2,
      excludedFeeRows: 1,
      ignoredActions: [{ action: 'Currency conversion', rowCount: 1 }]
    })
  })

  it('does not check the cash balance while any conversion is in the file', () => {
    // 1,500 spent against 1,000 paid in, but conversions moved cash at rates the file does not hold.
    const verifiedOnly = load([rows[0], rows[1], rows[4]], CONVERSION_HEADER)
    expect(verifiedOnly.quality.ignoredActions).toEqual([])
    expect(verifiedOnly.quality.history).toMatchObject({ cashChecked: false, cashShortfall: null, incomplete: false })
    expect(load([rows[0], rows[4]], CONVERSION_HEADER).quality.history).toMatchObject({ cashChecked: true, incomplete: true })
  })

  it('says where the fee was read from', () => {
    const portfolio = load([rows[0], rows[1], buy('2024-01-08 10:00:00', ACME, 10, 50)], CONVERSION_HEADER)
    expect(getDataNotes(portfolio.quality, portfolio.baseCurrency)).toEqual([
      `The fee on 1 currency conversion is read from the row's Total, under "${CONVERSION_FEE_NAME}" (a fee in another currency is left out of the fee total). ` +
        'Trading 212 does not document these rows, so each Total was checked to be in the currency converted to ' +
        'and no more than 1% of the amount received.'
    ])
  })
})
