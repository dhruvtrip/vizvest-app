import { describe, expect, it } from 'vitest'
import { ACME, GLOBEX, buy, load, position, sell, type Row } from './__fixtures__/csv'
import { calculateOverview } from './metrics/overview'

const cash = (action: string, time: string, total: number, extra: Row = {}): Row => ({
  Action: action,
  Time: time,
  Total: total,
  'Currency (Total)': 'EUR',
  ...extra
})

describe('share ledger', () => {
  it('keeps average cost and matches the Result of each sale', () => {
    const portfolio = load([
      buy('2024-01-02 10:00:00', ACME, 10, 10),
      buy('2024-02-02 10:00:00', ACME, 10, 20),
      // 20 shares cost 300, average 15: selling 5 at 30 makes 150 − 75 = 75.
      sell('2024-03-02 10:00:00', ACME, 5, 30, 75)
    ])
    expect(position(portfolio, ACME.isin)).toMatchObject({
      shares: 15,
      status: 'holding',
      costBasis: 225,
      buyVolume: 300,
      sellVolume: 150,
      buyShares: 20,
      sellShares: 5,
      netCashFlow: 150,
      realizedResult: 75,
      quality: 'verified',
      partialReason: null,
      splits: []
    })
    expect(portfolio.positions[0].listings[0]).toMatchObject({ sellsChecked: 1, sellsMatched: 1 })
  })

  it('takes fees out of cost and proceeds, as Trading 212 does for Result', () => {
    const fee = (amount: number) => ({
      extra: { 'Currency conversion fee': amount, 'Currency (Currency conversion fee)': 'EUR' }
    })
    const portfolio = load([
      buy('2024-01-02 10:00:00', ACME, 10, 10, fee(1)), // Total 101, cost before fees 100
      sell('2024-03-02 10:00:00', ACME, 5, 30, 100, fee(0.5)) // Total 149.50, proceeds before fees 150
    ])
    const acme = position(portfolio, ACME.isin)
    expect(acme.quality).toBe('verified')
    expect(acme.costBasis).toBeCloseTo(50, 10)
    expect(acme.buyVolume).toBe(101)
    expect(acme.sellVolume).toBe(149.5)
    expect(calculateOverview(portfolio).fees).toEqual({
      total: 1.5,
      lines: [{ name: 'Currency conversion fee', amount: 1.5 }]
    })
  })

  it('resets cost when a position is sold out and bought again', () => {
    const portfolio = load([
      buy('2024-01-02 10:00:00', ACME, 4, 10),
      sell('2024-02-02 10:00:00', ACME, 4, 12, 8),
      buy('2024-03-02 10:00:00', ACME, 2, 50)
    ])
    expect(position(portfolio, ACME.isin)).toMatchObject({ shares: 2, costBasis: 100, quality: 'verified' })
  })

  it('treats a dust balance as sold out', () => {
    const portfolio = load([
      buy('2024-01-02 10:00:00', ACME, 0.3333333, 30),
      sell('2024-02-02 10:00:00', ACME, 0.33333329, 30, 0)
    ])
    expect(position(portfolio, ACME.isin)).toMatchObject({ shares: 0, status: 'closed' })
  })

  it('accepts a Result that differs by rounding, and rejects one that differs by more', () => {
    const rows = (result: number) => [
      buy('2024-01-02 10:00:00', ACME, 3, 10),
      sell('2024-02-02 10:00:00', ACME, 1, 15, result)
    ]
    expect(position(load(rows(5.02)), ACME.isin).quality).toBe('verified')
    expect(position(load(rows(5.05)), ACME.isin)).toMatchObject({ quality: 'partial', partialReason: 'mismatch' })
  })

  it('orders trades by time, and by file order within the same second', () => {
    const portfolio = load([
      sell('2024-02-02 10:00:00', ACME, 5, 30, 100),
      buy('2024-01-02 10:00:00', ACME, 5, 10),
      // Same second: the buy is listed first and must be applied first.
      buy('2024-03-02 10:00:00', ACME, 2, 10),
      sell('2024-03-02 10:00:00', ACME, 2, 12, 4)
    ])
    expect(position(portfolio, ACME.isin)).toMatchObject({ shares: 0, quality: 'verified', realizedResult: 104 })
  })
})

describe('stock splits', () => {
  it('recovers a forward split missing from the export', () => {
    const portfolio = load([
      buy('2022-01-10 10:00:00', ACME, 1, 2000),
      // 20:1 split here: the one share becomes 20.
      buy('2022-07-11 10:00:00', ACME, 10, 110), // 30 shares cost 3100
      sell('2022-08-01 10:00:00', ACME, 15, 120, 250) // 1800 − 15 × 103.3333 = 250
    ])
    const acme = position(portfolio, ACME.isin)
    expect(acme).toMatchObject({ status: 'holding', quality: 'split-adjusted', buyShares: 30, sellShares: 15 })
    expect(acme.shares).toBeCloseTo(15, 9)
    expect(acme.costBasis).toBeCloseTo(1550, 9)
    expect(acme.splits).toEqual([{ dayKey: '2022-07-11', factor: 20, ratio: '20:1', source: 'inferred' }])
    expect(portfolio.transactions[0].adjustedShares).toBe(20)
    expect(portfolio.quality.inferredSplits).toEqual([
      { positionId: ACME.isin, ticker: 'ACME', name: 'Acme Corp', dayKey: '2022-07-11', ratio: '20:1' }
    ])
  })

  it('recovers a consolidation (reverse split)', () => {
    const portfolio = load([
      buy('2021-01-10 10:00:00', ACME, 100, 1),
      // 1:10 consolidation: 100 shares become 10.
      buy('2021-06-01 10:00:00', ACME, 5, 13), // 15 shares cost 165
      sell('2021-07-01 10:00:00', ACME, 15, 12, 15)
    ])
    const acme = position(portfolio, ACME.isin)
    expect(acme).toMatchObject({ shares: 0, status: 'closed', quality: 'split-adjusted' })
    expect(acme.splits).toEqual([{ dayKey: '2021-06-01', factor: 0.1, ratio: '1:10', source: 'inferred' }])
    expect(acme.buyShares).toBeCloseTo(15, 9)
  })

  it('recovers two splits of the same stock', () => {
    const portfolio = load([
      buy('2020-01-10 10:00:00', ACME, 1, 1000),
      sell('2020-09-01 10:00:00', ACME, 2, 260, 20), // after 4:1: 4 shares at 250
      sell('2022-09-01 10:00:00', ACME, 6, 90, 40) // after 3:1: 6 shares at 83.3333
    ])
    const acme = position(portfolio, ACME.isin)
    expect(acme.splits.map((split) => split.ratio)).toEqual(['4:1', '3:1'])
    expect(acme).toMatchObject({ status: 'closed', quality: 'split-adjusted' })
    expect(portfolio.transactions[0].adjustedShares).toBe(12)
  })

  it('does not invent a split when no ratio makes the sales match', () => {
    const portfolio = load([
      buy('2022-01-10 10:00:00', ACME, 1, 2000),
      buy('2022-07-11 10:00:00', ACME, 10, 110),
      sell('2022-08-01 10:00:00', ACME, 5, 120, 123.45)
    ])
    expect(position(portfolio, ACME.isin)).toMatchObject({
      shares: 6,
      costBasis: null,
      quality: 'partial',
      partialReason: 'mismatch',
      splits: []
    })
    expect(portfolio.quality.inferredSplits).toEqual([])
  })

  it('does not treat a price move without a failing sale as a split', () => {
    const portfolio = load([
      buy('2022-01-10 10:00:00', ACME, 1, 2000),
      buy('2022-07-11 10:00:00', ACME, 10, 100),
      sell('2022-08-01 10:00:00', ACME, 11, 100, -1900) // 11 shares cost 3000: a real crash, no split
    ])
    expect(position(portfolio, ACME.isin)).toMatchObject({ quality: 'verified', splits: [], shares: 0 })
  })

  it('applies split rows the export does state', () => {
    const split = (action: string, shares: number): Row => ({
      Action: action,
      Time: '2024-06-10 07:00:00',
      ISIN: ACME.isin,
      Ticker: ACME.ticker,
      Name: ACME.name,
      'No. of shares': shares
    })
    const portfolio = load([
      buy('2024-01-02 10:00:00', ACME, 2, 300),
      split('Stock split close', 2),
      split('Stock split open', 6),
      sell('2024-07-01 10:00:00', ACME, 3, 110, 30) // 6 shares at 100
    ])
    const acme = position(portfolio, ACME.isin)
    expect(acme).toMatchObject({ shares: 3, costBasis: 300, quality: 'split-adjusted' })
    expect(acme.splits).toEqual([{ dayKey: '2024-06-10', factor: 3, ratio: '3:1', source: 'export' }])
    expect(portfolio.quality.inferredSplits).toEqual([])
    expect(portfolio.quality.ignoredActions).toEqual([])
  })

  it('applies a stated split that comes after the last trade', () => {
    const portfolio = load([
      buy('2024-01-02 10:00:00', ACME, 2, 300),
      { Action: 'Stock split close', Time: '2024-06-10 07:00:00', ISIN: ACME.isin, Ticker: 'ACME', 'No. of shares': 2 },
      { Action: 'Stock split open', Time: '2024-06-10 07:00:00', ISIN: ACME.isin, Ticker: 'ACME', 'No. of shares': 20 }
    ])
    expect(position(portfolio, ACME.isin)).toMatchObject({ shares: 20, costBasis: 600, buyShares: 20 })
  })
})

describe('partial history', () => {
  it('flags a sale of shares the file never shows being bought', () => {
    const portfolio = load([
      sell('2024-01-02 10:00:00', ACME, 5, 10, 5),
      buy('2024-02-02 10:00:00', ACME, 3, 10)
    ])
    expect(position(portfolio, ACME.isin)).toMatchObject({
      shares: 3,
      costBasis: null,
      quality: 'partial',
      partialReason: 'shortfall',
      missingShares: 5,
      netShareFlow: -2,
      realizedResult: 5
    })
  })

  it('flags a holding whose reported profit implies earlier, cheaper purchases', () => {
    const portfolio = load([
      buy('2024-01-02 10:00:00', ACME, 10, 50),
      sell('2024-02-02 10:00:00', ACME, 4, 60, 140) // implies an average cost of 25, not 50
    ])
    expect(position(portfolio, ACME.isin)).toMatchObject({ quality: 'partial', partialReason: 'mismatch', costBasis: null })
  })

  it('leaves complete positions untouched when another is partial', () => {
    const portfolio = load([
      sell('2024-01-02 10:00:00', ACME, 5, 10, 5),
      buy('2024-01-03 10:00:00', GLOBEX, 1, 10)
    ])
    expect(position(portfolio, GLOBEX.isin).quality).toBe('verified')
  })
})

describe('positions', () => {
  it('holds the USD and EUR listings of one company as one position', () => {
    const us = { isin: 'XX0000000009', ticker: 'TSLA', name: 'Tesla', currency: 'USD' }
    const de = { isin: 'XX0000000009', ticker: 'TL0', name: 'Tesla' }
    const portfolio = load([
      buy('2024-01-02 10:00:00', us, 2, 220, { rate: 1.1 }), // 400 EUR
      buy('2024-02-02 10:00:00', de, 1, 180),
      sell('2024-03-02 10:00:00', us, 1, 242, 20, { rate: 1.1 }) // 220 − 200
    ])
    expect(portfolio.positions).toHaveLength(1)
    const tesla = portfolio.positions[0]
    expect(tesla).toMatchObject({ id: 'XX0000000009', ticker: 'TSLA', tickers: ['TSLA', 'TL0'], shares: 2, quality: 'verified' })
    expect(tesla.costBasis).toBeCloseTo(380, 9)
    expect(tesla.listings.map((listing) => listing.currency).sort()).toEqual(['EUR', 'USD'])
  })

  it('follows a ticker rename', () => {
    const before = { isin: 'XX0000000010', ticker: 'FB', name: 'Facebook' }
    const after = { isin: 'XX0000000010', ticker: 'META', name: 'Meta Platforms' }
    const portfolio = load([
      buy('2021-01-02 10:00:00', before, 2, 100),
      sell('2023-01-02 10:00:00', after, 1, 150, 50)
    ])
    expect(portfolio.positions).toHaveLength(1)
    expect(portfolio.positions[0]).toMatchObject({ ticker: 'META', name: 'Meta Platforms', tickers: ['META', 'FB'], shares: 1, quality: 'verified' })
  })

  it('falls back to the ticker when a row has no ISIN', () => {
    const portfolio = load([buy('2024-01-02 10:00:00', { isin: '', ticker: 'ACME', name: 'Acme Corp' }, 1, 10)])
    expect(portfolio.positions[0]).toMatchObject({ id: 'ticker:ACME', isin: '', ticker: 'ACME' })
  })

  it('lists holdings first, largest first', () => {
    const portfolio = load([
      buy('2024-01-02 10:00:00', ACME, 1, 10),
      buy('2024-01-02 10:00:00', GLOBEX, 1, 500),
      buy('2024-01-02 10:00:00', { isin: 'XX0000000003', ticker: 'GONE', name: 'Gone' }, 1, 900),
      sell('2024-01-03 10:00:00', { isin: 'XX0000000003', ticker: 'GONE', name: 'Gone' }, 1, 900, 0)
    ])
    expect(portfolio.positions.map((entry) => entry.ticker)).toEqual(['GLBX', 'ACME', 'GONE'])
  })

  it('recognises every order type', () => {
    const order = (action: string, row: Row): Row => ({ ...row, Action: action })
    const portfolio = load([
      order('Limit buy', buy('2024-01-02 10:00:00', ACME, 1, 10)),
      order('Stop buy', buy('2024-01-03 10:00:00', ACME, 1, 10)),
      order('Stop limit buy', buy('2024-01-04 10:00:00', ACME, 1, 10)),
      order('Limit sell', sell('2024-01-05 10:00:00', ACME, 1, 10, 0)),
      order('Stop sell', sell('2024-01-06 10:00:00', ACME, 1, 10, 0)),
      order('Stop limit sell', sell('2024-01-07 10:00:00', ACME, 1, 10, 0))
    ])
    expect(position(portfolio, ACME.isin)).toMatchObject({ buyCount: 3, sellCount: 3, shares: 0, quality: 'verified' })
    expect(portfolio.quality.ignoredActions).toEqual([])
  })
})

describe('account currency', () => {
  const gbpBuy = buy('2024-01-05 10:00:00', GLOBEX, 1, 80, { account: 'GBP' })

  it('uses the most common currency and leaves rows in another one out of every figure', () => {
    const portfolio = load([
      buy('2024-01-02 10:00:00', ACME, 1, 10),
      buy('2024-01-03 10:00:00', ACME, 1, 10),
      gbpBuy
    ])
    expect(portfolio.baseCurrency).toBe('EUR')
    expect(portfolio.quality.excludedCurrencies).toEqual([{ currency: 'GBP', rowCount: 1 }])
    expect(calculateOverview(portfolio).buyVolume).toBe(20)
    expect(position(portfolio, GLOBEX.isin)).toMatchObject({ buyVolume: 0, quality: 'partial', partialReason: 'currency', costBasis: null })
  })

  it('honours a currency chosen by the user', () => {
    const portfolio = load([buy('2024-01-02 10:00:00', ACME, 1, 10), buy('2024-01-03 10:00:00', ACME, 1, 10), gbpBuy], undefined, 'gbp')
    expect(portfolio.baseCurrency).toBe('GBP')
    expect(calculateOverview(portfolio).buyVolume).toBe(80)
    expect(portfolio.quality.excludedCurrencies).toEqual([{ currency: 'EUR', rowCount: 2 }])
  })

  it('breaks a tie in favour of the currency seen first', () => {
    expect(load([gbpBuy, buy('2024-01-02 10:00:00', ACME, 1, 10)]).baseCurrency).toBe('GBP')
  })

  it('ignores a Result stated in another currency', () => {
    const portfolio = load([
      buy('2024-01-02 10:00:00', ACME, 1, 10),
      { ...sell('2024-01-03 10:00:00', ACME, 1, 12, 2), 'Currency (Result)': 'USD' }
    ])
    expect(position(portfolio, ACME.isin).realizedResult).toBe(0)
  })
})

describe('overview', () => {
  it('adds up cash movements, interest and every kind of fee', () => {
    const portfolio = load([
      cash('Deposit', '2024-01-01 09:00:00', 1000, { 'Deposit fee': 7, 'Currency (Deposit fee)': 'EUR' }),
      cash('Deposit', '2024-01-02 09:00:00', 500),
      cash('Withdrawal', '2024-03-01 09:00:00', -200),
      cash('Interest on cash', '2024-02-01 09:00:00', 0.42),
      cash('Lending interest', '2024-02-02 09:00:00', 0.08),
      buy('2024-01-03 10:00:00', ACME, 10, 10, {
        extra: {
          'Stamp duty reserve tax': 0.5,
          'Currency (Stamp duty reserve tax)': 'EUR',
          'Finra fee': 0.01,
          'Currency (Finra fee)': 'EUR'
        }
      }),
      sell('2024-01-04 10:00:00', ACME, 4, 12, 8),
      cash('Result adjustment', '2024-01-05 09:00:00', -1),
      cash('Card debit', '2024-01-06 09:00:00', -3)
    ])
    expect(calculateOverview(portfolio)).toEqual({
      baseCurrency: 'EUR',
      buyVolume: 100,
      sellVolume: 48,
      netInvested: 52,
      realizedPnL: 8,
      dividendsNet: 0,
      fees: {
        total: 7.51,
        lines: [
          { name: 'Deposit fee', amount: 7 },
          { name: 'Stamp duty reserve tax', amount: 0.5 },
          { name: 'Finra fee', amount: 0.01 }
        ]
      },
      deposits: { total: 1500, count: 2 },
      withdrawals: { total: 200, count: 1 },
      interest: { total: 0.5, count: 2 },
      holdingsCount: 1,
      closedCount: 0
    })
    expect(portfolio.quality.ignoredActions).toEqual([
      { action: 'Result adjustment', rowCount: 1 },
      { action: 'Card debit', rowCount: 1 }
    ])
    expect(portfolio.dateRange).toEqual({ start: '2024-01-01', end: '2024-03-01' })
  })

  it('counts a fee stated in another currency as excluded, not as zero silently', () => {
    const portfolio = load([
      buy('2024-01-03 10:00:00', ACME, 10, 10, { extra: { 'Finra fee': 0.02, 'Currency (Finra fee)': 'USD' } })
    ])
    expect(calculateOverview(portfolio).fees.total).toBe(0)
    expect(portfolio.quality.excludedFeeRows).toBe(1)
  })

  it('returns an empty portfolio for no rows', () => {
    const portfolio = load([cash('Deposit', '2024-01-01 09:00:00', 10)])
    expect(portfolio.positions).toEqual([])
    expect(calculateOverview(portfolio)).toMatchObject({ buyVolume: 0, holdingsCount: 0, closedCount: 0 })
  })
})
