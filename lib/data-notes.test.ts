import { describe, expect, it } from 'vitest'
import { ACME, GLOBEX, buy, load, position, sell } from '@/lib/portfolio/__fixtures__/csv'
import {
  detectPartialData,
  getDataNotes,
  getPartialDataExplanation,
  getPositionPartialExplanation,
  getSplitExplanation
} from './data-notes'

describe('partial data', () => {
  it('says nothing about a complete history', () => {
    const portfolio = load([buy('2024-01-02 10:00:00', ACME, 1, 10)])
    const warning = detectPartialData(portfolio)
    expect(warning).toEqual({
      isPartialData: false,
      affectedPositionIds: [],
      affectedTickers: [],
      reasons: [],
      dateRange: { start: '2024-01-02', end: '2024-01-02' }
    })
    expect(getPartialDataExplanation(warning)).toBe('')
    expect(getPositionPartialExplanation(portfolio.positions[0])).toBe('')
  })

  it('names the affected stocks and the period covered, in the days of the export', () => {
    const portfolio = load([
      sell('2023-12-31 23:30:00', ACME, 5, 10, 5),
      buy('2024-06-30 00:10:00', GLOBEX, 1, 10)
    ])
    const warning = detectPartialData(portfolio)
    expect(warning).toMatchObject({ isPartialData: true, affectedPositionIds: [ACME.isin], affectedTickers: ['ACME'] })
    expect(warning.reasons[0]).toContain('ACME: This file shows 5 more shares sold than bought')
    expect(getPartialDataExplanation(warning)).toBe(
      'This data covers Dec 31, 2023 to Jun 30, 2024. 1 stock has history from before that period, ' +
        'so shares held and cost basis are incomplete for it. Stocks you only bought in this period may have ' +
        'earlier purchases too. Upload your full history for exact figures.'
    )
  })
})

describe('split and data notes', () => {
  const portfolio = load([
    buy('2022-01-10 10:00:00', ACME, 1, 2000),
    buy('2022-07-11 10:00:00', ACME, 10, 110),
    sell('2022-08-01 10:00:00', ACME, 15, 120, 250),
    buy('2022-08-02 10:00:00', GLOBEX, 1, 80, { account: 'GBP' }),
    { Action: 'Card debit', Time: '2022-08-03 10:00:00', Total: -3, 'Currency (Total)': 'EUR' }
  ])

  it('explains an inferred split on the position', () => {
    expect(getSplitExplanation(position(portfolio, ACME.isin))).toBe(
      'Shares are restated for a stock split: 20:1 on Jul 11, 2022. Your export does not list it. ' +
        'It was worked out from the profit Trading 212 reported on your sales, which every sale matches once it is applied.'
    )
    expect(getSplitExplanation(position(portfolio, GLOBEX.isin))).toBe('')
  })

  it('lists everything left out or worked out', () => {
    expect(getDataNotes(portfolio.quality, portfolio.baseCurrency)).toEqual([
      '1 row is in another account currency (GBP) and left out of every figure. Your export holds no exact rate between EUR and other account currencies.',
      '1 stock split is missing from your export and applied from the profit Trading 212 reported on your sales: ACME 20:1 on Jul 11, 2022.',
      '1 row is of a type the dashboard does not use: Card debit (1).'
    ])
  })

  it('has nothing to say about a clean file', () => {
    const clean = load([buy('2024-01-02 10:00:00', ACME, 1, 10)])
    expect(getDataNotes(clean.quality, clean.baseCurrency)).toEqual([])
  })
})
