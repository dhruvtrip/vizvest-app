import { describe, expect, it } from 'vitest'
import {
  ACME,
  GLOBEX,
  buy,
  cash,
  deposit,
  dividend,
  load,
  loadWith,
  position,
  sell,
  splitRow,
  splitRows,
  type Row
} from './__fixtures__/csv'
import {
  CASH_TOLERANCE,
  DIVIDEND_LOOKBACK_DAYS,
  MIN_SPLIT_EVIDENCE,
  PRICE_JUMP_MAX_GAP_DAYS,
  PRICE_JUMP_MIN_RATIO,
  RESULT_TOLERANCE,
  type Portfolio,
  type SplitDecisions,
  type SwitchedOffSplit
} from './index'
import { calculateOverview } from './metrics/overview'
import { calculateTradingMetrics, datedActivity, datedTrades } from './metrics/trading'

// Securities from the built-in split table. Real names and split dates; every price and quantity is invented.
const APPLE = { isin: 'US0378331005', ticker: 'AAPL', name: 'Apple' } // 4:1 on 2020-08-31
const NVIDIA = { isin: 'US67066G1040', ticker: 'NVDA', name: 'Nvidia' } // 4:1 on 2021-07-20, 10:1 on 2024-06-10
const GENERAL_ELECTRIC = { isin: 'US3696043013', ticker: 'GE', name: 'General Electric' } // 1:8 on 2021-08-02
const AMAZON = { isin: 'US0231351067', ticker: 'AMZN', name: 'Amazon' } // 20:1 on 2022-06-06
const TESLA_US = { isin: 'US88160R1014', ticker: 'TSLA', name: 'Tesla', currency: 'USD' } // 3:1 on 2022-08-25
const TESLA_DE = { isin: 'US88160R1014', ticker: 'TL0', name: 'Tesla' }
const GSK = { isin: 'GB00BN7SWP63', ticker: 'GSK', name: 'GSK' } // 4:5 on 2022-07-19
const COMPASS = { isin: 'GB00BD6K4575', ticker: 'CPG', name: 'Compass Group' } // 25:26 on 2017-06-27
const TRACTOR_SUPPLY = { isin: 'US8923561067', ticker: 'TSCO', name: 'Tractor Supply' } // 5:1 on 2024-12-20
const SUPER_MICRO = { isin: 'US86800U3023', ticker: 'SMCI', name: 'Super Micro Computer' } // 10:1 on 2024-10-01
const SUPER_MICRO_OLD_ISIN = { ...SUPER_MICRO, isin: 'US86800U1043' }
const PACCAR = { isin: 'US6937181088', ticker: 'PCAR', name: 'PACCAR' } // 3:2 on 2023-02-08

/** `adjustedShares` of every buy and sell, in row order. */
const adjusted = (portfolio: Portfolio) =>
  portfolio.transactions
    .filter((transaction) => transaction.kind === 'buy' || transaction.kind === 'sell')
    .map((transaction) => transaction.adjustedShares)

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
      splits: [],
      sellsChecked: 1,
      sellsMatched: 1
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

  it('reports what a share cost, and the average price paid and received', () => {
    const fee = (amount: number) => ({
      extra: { 'Currency conversion fee': amount, 'Currency (Currency conversion fee)': 'EUR' }
    })
    const portfolio = load([
      buy('2024-01-02 10:00:00', ACME, 10, 10, fee(1)), // Total 101
      buy('2024-02-02 10:00:00', ACME, 10, 20), // Total 200
      // 20 shares cost 300 before fees, average 15: 150 − 5 × 15 = 75. Total 149.50 after the fee.
      sell('2024-03-02 10:00:00', ACME, 5, 30, 75, fee(0.5))
    ])
    const acme = position(portfolio, ACME.isin)
    // Cost basis is before fees: 15 shares × 15 = 225, so 15 a share.
    expect(acme.costBasis).toBeCloseTo(225, 9)
    expect(acme.costPerShare).toBeCloseTo(15, 9)
    // Average prices are what was paid and received, fees included: 301 ÷ 20 and 149.50 ÷ 5.
    expect(acme.averageBuyPrice).toBeCloseTo(15.05, 9)
    expect(acme.averageSellPrice).toBeCloseTo(29.9, 9)
    expect(acme).toMatchObject({ sellsChecked: 1, sellsMatched: 1 })
  })

  it('has no per-share figures where there is nothing to divide by', () => {
    const closed = load([
      buy('2024-01-02 10:00:00', ACME, 4, 10),
      sell('2024-02-02 10:00:00', ACME, 4, 12, 8) // 48 − 40
    ])
    expect(position(closed, ACME.isin)).toMatchObject({
      status: 'closed',
      costBasis: 0,
      costPerShare: null,
      averageBuyPrice: 10,
      averageSellPrice: 12
    })

    const neverSold = load([buy('2024-01-02 10:00:00', ACME, 4, 10)])
    expect(position(neverSold, ACME.isin)).toMatchObject({
      costPerShare: 10,
      averageSellPrice: null,
      sellsChecked: 0,
      sellsMatched: 0
    })

    const neverBought = load([sell('2024-01-02 10:00:00', ACME, 4, 12, 8)])
    expect(position(neverBought, ACME.isin)).toMatchObject({ costPerShare: null, averageBuyPrice: null, averageSellPrice: 12 })
  })

  it('counts the sales it could check and those that matched', () => {
    const portfolio = load([
      buy('2024-01-02 10:00:00', ACME, 10, 10),
      sell('2024-02-02 10:00:00', ACME, 2, 15, 10), // 30 − 20 = 10: matches
      sell('2024-02-03 10:00:00', ACME, 2, 15, ''), // states no Result: nothing to check
      sell('2024-02-04 10:00:00', ACME, 2, 15, 25) // 30 − 20 = 10, not 25
    ])
    expect(position(portfolio, ACME.isin)).toMatchObject({
      sellsChecked: 2,
      sellsMatched: 1,
      quality: 'partial',
      partialReason: 'mismatch'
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
    expect(RESULT_TOLERANCE).toBe(0.03)
    const rows = (result: number) => [
      buy('2024-01-02 10:00:00', ACME, 3, 10),
      sell('2024-02-02 10:00:00', ACME, 1, 15, result) // 15 − 10 = 5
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

  describe('a buy and a sell in the same second', () => {
    it('applies the buy first when the file lists the sell first and only that order reconciles', () => {
      const portfolio = load([
        buy('2024-01-02 10:00:00', ACME, 5, 10),
        // As listed, 7 shares are sold while 5 are held. Buy first: 7 shares cost 70, 84 − 70 = 14.
        sell('2024-03-02 10:00:00', ACME, 7, 12, 14),
        buy('2024-03-02 10:00:00', ACME, 2, 10)
      ])
      expect(position(portfolio, ACME.isin)).toMatchObject({
        shares: 0,
        status: 'closed',
        quality: 'verified',
        partialReason: null,
        missingShares: 0,
        sellsChecked: 1,
        sellsMatched: 1
      })
    })

    it('applies the sell first when the file lists the buy first and only that order reconciles', () => {
      const portfolio = load([
        buy('2024-01-02 10:00:00', ACME, 5, 10),
        // Sell first: 5 shares at an average of 10, 60 − 50 = 10. The 5 bought at 20 are what is left.
        // As listed, the average would be 150 ÷ 10 = 15 and the profit 60 − 75 = −15.
        buy('2024-03-02 10:00:00', ACME, 5, 20),
        sell('2024-03-02 10:00:00', ACME, 5, 12, 10)
      ])
      expect(position(portfolio, ACME.isin)).toMatchObject({
        shares: 5,
        costBasis: 100,
        quality: 'verified',
        sellsChecked: 1,
        sellsMatched: 1
      })
    })

    it('stays partial when neither order reconciles', () => {
      const portfolio = load([
        buy('2024-01-02 10:00:00', ACME, 5, 10),
        buy('2024-03-02 10:00:00', ACME, 5, 20),
        sell('2024-03-02 10:00:00', ACME, 5, 12, 33) // 10 sell-first, −15 buy-first: never 33
      ])
      expect(position(portfolio, ACME.isin)).toMatchObject({ quality: 'partial', partialReason: 'mismatch', costBasis: null })
    })
  })
})

describe('stock splits worked out from the Result column', () => {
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
    // The split happened after the buy of 10 January and no later than the buy of 11 July.
    const split = { dayKey: '2022-07-11', afterDay: '2022-01-10', factor: 20, ratio: '20:1', source: 'inferred' }
    expect(acme.splits).toEqual([split])
    expect(portfolio.transactions[0].adjustedShares).toBe(20)
    expect(portfolio.quality.appliedSplits).toEqual([
      { ...split, positionId: ACME.isin, ticker: 'ACME', name: 'Acme Corp' }
    ])
  })

  it('recovers a consolidation (reverse split)', () => {
    const portfolio = load([
      buy('2021-01-10 10:00:00', ACME, 100, 1),
      // 1:10 consolidation: 100 shares become 10.
      buy('2021-06-01 10:00:00', ACME, 5, 13), // 15 shares cost 165
      sell('2021-07-01 10:00:00', ACME, 15, 12, 15) // 180 − 165
    ])
    const acme = position(portfolio, ACME.isin)
    expect(acme).toMatchObject({ shares: 0, status: 'closed', quality: 'split-adjusted' })
    expect(acme.splits).toEqual([
      { dayKey: '2021-06-01', afterDay: '2021-01-10', factor: 0.1, ratio: '1:10', source: 'inferred' }
    ])
    expect(acme.buyShares).toBeCloseTo(15, 9)
  })

  it('recovers a 1:60 consolidation', () => {
    const portfolio = load([
      buy('2021-01-10 10:00:00', ACME, 600, 1), // cost 600
      // 1:60: 600 shares become 10 at an average of 60. Selling 4 at 66 makes 264 − 240 = 24.
      // No other ratio fits: 1:n leaves an average of n, and 264 − 4n = 24 only for n = 60.
      sell('2021-06-01 10:00:00', ACME, 4, 66, 24)
    ])
    const acme = position(portfolio, ACME.isin)
    expect(acme).toMatchObject({ status: 'holding', quality: 'split-adjusted', partialReason: null })
    expect(acme.shares).toBeCloseTo(6, 9)
    expect(acme.costBasis).toBeCloseTo(360, 9)
    expect(acme.buyShares).toBeCloseTo(10, 9)
    expect(acme.splits).toHaveLength(1)
    expect(acme.splits[0]).toMatchObject({ dayKey: '2021-06-01', afterDay: '2021-01-10', ratio: '1:60', source: 'inferred' })
    expect(acme.splits[0].factor).toBeCloseTo(1 / 60, 12)
  })

  it('does not work out a 3:2 split from the sales: that ratio is left to the built-in table', () => {
    const portfolio = load([
      buy('2023-01-10 10:00:00', ACME, 10, 150), // cost 1500
      // A 3:2 split would reconcile it: 15 shares at 100, 660 − 600 = 60. As traded the profit is
      // 660 − 6 × 150 = −240, and at 2:1 it is 660 − 450 = 210. Nothing lists a split for this stock.
      sell('2023-06-01 10:00:00', ACME, 6, 110, 60)
    ])
    expect(position(portfolio, ACME.isin)).toMatchObject({
      shares: 4,
      status: 'holding',
      quality: 'partial',
      partialReason: 'mismatch',
      costBasis: null,
      splits: [],
      sellsChecked: 1,
      sellsMatched: 0
    })
    expect(adjusted(portfolio)).toEqual([10, 6])
    expect(portfolio.quality.appliedSplits).toEqual([])
    expect(portfolio.quality.suspectedSplits).toEqual([])
  })

  it('recovers two splits of the same stock', () => {
    const portfolio = load([
      buy('2020-01-10 10:00:00', ACME, 1, 1000),
      sell('2020-09-01 10:00:00', ACME, 2, 260, 20), // after 4:1: 4 shares at 250, 520 − 500
      sell('2022-09-01 10:00:00', ACME, 6, 90, 40) // after 3:1: 6 shares at 83.3333, 540 − 500
    ])
    const acme = position(portfolio, ACME.isin)
    expect(acme.splits).toEqual([
      { dayKey: '2020-09-01', afterDay: '2020-01-10', factor: 4, ratio: '4:1', source: 'inferred' },
      { dayKey: '2022-09-01', afterDay: '2020-09-01', factor: 3, ratio: '3:1', source: 'inferred' }
    ])
    expect(acme).toMatchObject({ status: 'closed', quality: 'split-adjusted' })
    expect(portfolio.transactions[0].adjustedShares).toBe(12)
  })

  it('keeps two splits of the same ratio apart when one trade sits between them', () => {
    const portfolio = load([
      buy('2020-01-10 10:00:00', ACME, 1, 1600),
      sell('2021-03-01 10:00:00', ACME, 1, 800, 0), // after 2:1: 2 shares at 800, 800 − 800
      sell('2022-03-01 10:00:00', ACME, 2, 400, 0) // after another 2:1: 2 shares at 400, 800 − 800
    ])
    const acme = position(portfolio, ACME.isin)
    expect(acme).toMatchObject({ shares: 0, status: 'closed', quality: 'split-adjusted', buyShares: 4, sellShares: 4 })
    expect(adjusted(portfolio)).toEqual([4, 2, 2])
    expect(acme.listings[0].splits).toHaveLength(2)
    // One company, two splits: the position must list both, as its only listing does.
    expect(acme.splits).toEqual([
      { dayKey: '2021-03-01', afterDay: '2020-01-10', factor: 2, ratio: '2:1', source: 'inferred' },
      { dayKey: '2022-03-01', afterDay: '2021-03-01', factor: 2, ratio: '2:1', source: 'inferred' }
    ])
    expect(portfolio.quality.appliedSplits).toHaveLength(2)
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
    expect(portfolio.quality.appliedSplits).toEqual([])
  })

  it('does not treat a price move without a failing sale as a split', () => {
    const portfolio = load([
      buy('2022-01-10 10:00:00', ACME, 1, 2000),
      buy('2022-07-11 10:00:00', ACME, 10, 100),
      sell('2022-08-01 10:00:00', ACME, 11, 100, -1900) // 11 shares cost 3000: a real crash, no split
    ])
    expect(position(portfolio, ACME.isin)).toMatchObject({ quality: 'verified', splits: [], shares: 0 })
  })

  it('does not accept a split whose only proof is a sale that states no Result', () => {
    const portfolio = load([
      buy('2024-01-02 10:00:00', ACME, 10, 100),
      // Twice the shares at half the price looks like a 2:1 split, but no profit figure confirms it.
      sell('2024-06-03 10:00:00', ACME, 20, 50, '')
    ])
    expect(position(portfolio, ACME.isin)).toMatchObject({
      shares: 0,
      status: 'unknown',
      quality: 'partial',
      partialReason: 'shortfall',
      missingShares: 10,
      costBasis: null,
      splits: [],
      sellsChecked: 0
    })
    expect(adjusted(portfolio)).toEqual([10, 20])
    expect(portfolio.quality.appliedSplits).toEqual([])
  })

  it('does not accept a split proven only by a sale of a few cents', () => {
    expect(MIN_SPLIT_EVIDENCE).toBeCloseTo(3, 12)
    const portfolio = load([
      buy('2024-01-02 10:00:00', ACME, 0.01, 100), // cost 1.00
      // At 2:1 there would be 0.02 shares at 50: 0.66 − 0.011 × 50 = 0.11, within tolerance of 0.09.
      // But the shares sold cost 0.55: at that size the tolerance fits almost any ratio.
      sell('2024-06-03 10:00:00', ACME, 0.011, 60, 0.09)
    ])
    const acme = position(portfolio, ACME.isin)
    expect(acme).toMatchObject({ quality: 'partial', partialReason: 'shortfall', costBasis: null, splits: [] })
    expect(acme.missingShares).toBeCloseTo(0.001, 9)
    expect(portfolio.quality.appliedSplits).toEqual([])
  })

  it('does not accept a split when a second ratio explains the same sale', () => {
    const portfolio = load([
      buy('2024-01-02 10:00:00', ACME, 1, 400), // cost 400
      // 100:1 leaves an average of 4.0000: 4.30 − 4.0000 = 0.3000.
      //  99:1 leaves an average of 4.0404: 4.30 − 4.0404 = 0.2596.
      // A Result of 0.28 is within 0.03 of both, so the ratio is not proven. The shares sold cost 4, above the evidence floor.
      sell('2024-06-03 10:00:00', ACME, 1, 4.3, 0.28)
    ])
    expect(position(portfolio, ACME.isin)).toMatchObject({
      quality: 'partial',
      partialReason: 'mismatch',
      costBasis: null,
      splits: []
    })
    expect(adjusted(portfolio)).toEqual([1, 1])
  })

  describe('carried over to the company\'s other listings', () => {
    const eur = { isin: 'XX0000000020', ticker: 'AMZ', name: 'Rainforest' }
    const usd = { isin: 'XX0000000020', ticker: 'AMZN', name: 'Rainforest', currency: 'USD' }
    // The EUR listing proves a 20:1 split between 10 January and 11 July 2022 (see the first test above).
    const eurListing = [
      buy('2022-01-10 10:00:00', eur, 1, 2000),
      buy('2022-07-11 10:00:00', eur, 10, 110), // 30 shares cost 3100
      sell('2022-08-01 10:00:00', eur, 15, 120, 250) // 1800 − 15 × 103.3333 = 250, 15 left costing 1550
    ]

    it('restates a listing that was bought before the split and never sold', () => {
      const portfolio = load([
        buy('2021-12-01 15:00:00', usd, 1, 2200, { rate: 1.1 }), // 2000 EUR
        ...eurListing
      ])
      expect(portfolio.positions).toHaveLength(1)
      const company = portfolio.positions[0]
      // The one USD share became 20, next to the 15 left on the EUR listing.
      expect(company.shares).toBeCloseTo(35, 9)
      expect(company.costBasis).toBeCloseTo(3550, 9) // 2000 + 1550
      expect(company).toMatchObject({ quality: 'split-adjusted', partialReason: null, buyShares: 50, sellShares: 15 })
      expect(adjusted(portfolio)).toEqual([20, 20, 10, 15])
      // One split of the company, not one per listing.
      expect(company.splits).toEqual([
        { dayKey: '2022-07-11', afterDay: '2022-01-10', factor: 20, ratio: '20:1', source: 'inferred' }
      ])
      expect(portfolio.quality.appliedSplits).toHaveLength(1)
      const usdListing = company.listings.find((listing) => listing.currency === 'USD')
      expect(usdListing).toMatchObject({ shares: 20, costBasis: 2000, quality: 'split-adjusted' })
      expect(usdListing?.splits).toEqual([
        { dayKey: '2022-07-11', afterDay: '2022-01-10', factor: 20, ratio: '20:1', source: 'inferred' }
      ])
    })

    it('reads the side of a trade inside the stretch from its price, and narrows the stretch with it', () => {
      const portfolio = load([
        buy('2021-12-01 15:00:00', usd, 1, 2200, { rate: 1.1 }), // 2000 EUR, before the split
        // Inside the stretch, at a twentieth of the earlier price: bought after the split.
        buy('2022-06-20 15:00:00', usd, 5, 121, { rate: 1.1 }), // 550 EUR
        ...eurListing
      ])
      const company = portfolio.positions[0]
      expect(adjusted(portfolio)).toEqual([20, 5, 20, 10, 15])
      expect(company.shares).toBeCloseTo(40, 9) // USD 20 + 5, EUR 15
      expect(company.costBasis).toBeCloseTo(4100, 9) // 2000 + 550 + 1550
      // The USD buy of 20 June was already at the new price, so the split came no later than that day.
      expect(company.splits).toEqual([
        { dayKey: '2022-06-20', afterDay: '2022-01-10', factor: 20, ratio: '20:1', source: 'inferred' }
      ])
    })

    it('leaves alone a listing whose own sale it would contradict', () => {
      const portfolio = load([
        buy('2021-12-01 15:00:00', usd, 1, 2200, { rate: 1.1 }), // 2000 EUR
        ...eurListing,
        // Matches as it stands: 2100 − 2000 = 100. Restated to 20 shares the profit would be 2100 − 100.
        sell('2022-08-10 15:00:00', usd, 1, 2310, 100, { rate: 1.1 })
      ])
      const company = portfolio.positions[0]
      expect(adjusted(portfolio)).toEqual([1, 20, 10, 15, 1])
      expect(company.shares).toBeCloseTo(15, 9)
      expect(company).toMatchObject({ partialReason: null, sellsChecked: 2, sellsMatched: 2 })
      const usdListing = company.listings.find((listing) => listing.currency === 'USD')
      expect(usdListing).toMatchObject({ shares: 0, quality: 'verified', splits: [] })
    })
  })
})

describe('stock splits stated by the export', () => {
  it('applies a close row followed by an open row', () => {
    const portfolio = load([
      buy('2024-01-02 10:00:00', ACME, 2, 300),
      splitRow('Stock split close', '2024-06-10 07:00:00', ACME, 2),
      splitRow('Stock split open', '2024-06-10 07:00:01', ACME, 6),
      sell('2024-07-01 10:00:00', ACME, 3, 110, 30) // 6 shares at 100: 330 − 300
    ])
    const acme = position(portfolio, ACME.isin)
    expect(acme).toMatchObject({ shares: 3, costBasis: 300, quality: 'split-adjusted', buyShares: 6 })
    const split = { dayKey: '2024-06-10', afterDay: null, factor: 3, ratio: '3:1', source: 'export' }
    expect(acme.splits).toEqual([split])
    expect(portfolio.quality.appliedSplits).toEqual([{ ...split, positionId: ACME.isin, ticker: 'ACME', name: 'Acme Corp' }])
    expect(portfolio.quality.unpairedSplitRows).toBe(0)
    expect(portfolio.quality.ignoredActions).toEqual([])
  })

  it('applies an open row followed by a close row', () => {
    const portfolio = load([
      buy('2024-01-02 10:00:00', ACME, 2, 300),
      splitRow('Stock split open', '2024-06-10 07:00:00', ACME, 6),
      splitRow('Stock split close', '2024-06-10 07:00:01', ACME, 2),
      sell('2024-07-01 10:00:00', ACME, 3, 110, 30)
    ])
    const acme = position(portfolio, ACME.isin)
    expect(acme).toMatchObject({ shares: 3, costBasis: 300, quality: 'split-adjusted', buyShares: 6 })
    expect(acme.splits).toEqual([{ dayKey: '2024-06-10', afterDay: null, factor: 3, ratio: '3:1', source: 'export' }])
    expect(portfolio.quality.unpairedSplitRows).toBe(0)
  })

  it('applies a consolidation', () => {
    const portfolio = load([
      buy('2024-01-02 10:00:00', ACME, 100, 1),
      ...splitRows('2024-06-10 07:00:00', ACME, 100, 10),
      sell('2024-07-01 10:00:00', ACME, 4, 12, 8) // 10 shares at 10: 48 − 40
    ])
    const acme = position(portfolio, ACME.isin)
    expect(acme.shares).toBeCloseTo(6, 9)
    expect(acme.costBasis).toBeCloseTo(60, 9)
    expect(acme.splits).toEqual([{ dayKey: '2024-06-10', afterDay: null, factor: 0.1, ratio: '1:10', source: 'export' }])
  })

  it('applies a 3:2 split the export states', () => {
    const portfolio = load([
      buy('2023-01-10 10:00:00', ACME, 10, 150), // cost 1500
      ...splitRows('2023-02-08 07:00:00', ACME, 10, 15),
      sell('2023-06-01 10:00:00', ACME, 6, 110, 60) // 15 shares at 100: 660 − 600
    ])
    const acme = position(portfolio, ACME.isin)
    expect(adjusted(portfolio)).toEqual([15, 6])
    expect(acme).toMatchObject({ shares: 9, costBasis: 900, quality: 'split-adjusted', sellsMatched: 1 })
    expect(acme.splits).toEqual([{ dayKey: '2023-02-08', afterDay: null, factor: 1.5, ratio: '3:2', source: 'export' }])
  })

  it('applies a stated split that comes after the last trade', () => {
    const portfolio = load([
      buy('2024-01-02 10:00:00', ACME, 2, 300),
      { Action: 'Stock split close', Time: '2024-06-10 07:00:00', ISIN: ACME.isin, Ticker: 'ACME', 'No. of shares': 2 },
      { Action: 'Stock split open', Time: '2024-06-10 07:00:00', ISIN: ACME.isin, Ticker: 'ACME', 'No. of shares': 20 }
    ])
    expect(position(portfolio, ACME.isin)).toMatchObject({ shares: 20, costBasis: 600, buyShares: 20 })
  })

  it('applies two splits of one stock, each at its own time', () => {
    const portfolio = load([
      buy('2024-12-02 10:00:00', ACME, 1, 1200),
      ...splitRows('2025-01-10 07:00:00', ACME, 1, 4),
      buy('2025-03-03 10:00:00', ACME, 2, 300), // after the first split only
      ...splitRows('2025-06-10 07:00:00', ACME, 6, 18),
      // 1 × 4 × 3 + 2 × 3 = 18 shares cost 1800, average 100: 660 − 600 = 60.
      sell('2025-07-01 10:00:00', ACME, 6, 110, 60)
    ])
    const acme = position(portfolio, ACME.isin)
    expect(adjusted(portfolio)).toEqual([12, 6, 6])
    expect(acme).toMatchObject({ shares: 12, costBasis: 1200, quality: 'split-adjusted', buyShares: 18 })
    expect(acme.splits).toEqual([
      { dayKey: '2025-01-10', afterDay: null, factor: 4, ratio: '4:1', source: 'export' },
      { dayKey: '2025-06-10', afterDay: null, factor: 3, ratio: '3:1', source: 'export' }
    ])
    expect(portfolio.quality.unpairedSplitRows).toBe(0)
  })

  it('applies one split to both listings when each has its own pair of rows', () => {
    const us = { isin: 'XX0000000009', ticker: 'TSLA', name: 'Tesla', currency: 'USD' }
    const de = { isin: 'XX0000000009', ticker: 'TL0', name: 'Tesla' }
    const portfolio = load([
      buy('2024-01-02 10:00:00', us, 2, 330, { rate: 1.1 }), // 600 EUR
      buy('2024-02-02 10:00:00', de, 5, 280), // 1400 EUR
      splitRow('Stock split close', '2025-03-10 07:00:00', us, 2),
      splitRow('Stock split open', '2025-03-10 07:00:00', us, 6),
      splitRow('Stock split close', '2025-03-10 07:00:00', de, 5),
      splitRow('Stock split open', '2025-03-10 07:00:00', de, 15),
      sell('2025-04-01 10:00:00', us, 3, 121, 30, { rate: 1.1 }) // 6 shares at 100 EUR: 330 − 300
    ])
    const tesla = portfolio.positions[0]
    expect(tesla.splits).toEqual([{ dayKey: '2025-03-10', afterDay: null, factor: 3, ratio: '3:1', source: 'export' }])
    expect(adjusted(portfolio)).toEqual([6, 15, 3])
    expect(tesla.shares).toBeCloseTo(18, 9) // 3 + 15
    expect(tesla.costBasis).toBeCloseTo(1700, 9) // 300 + 1400
    expect(tesla).toMatchObject({ quality: 'split-adjusted', partialReason: null })
    expect(portfolio.quality.unpairedSplitRows).toBe(0)
  })

  it('pairs each listing\'s rows with each other when the two pairs are written in the same second, interleaved', () => {
    const us = { isin: 'XX0000000009', ticker: 'TSLA', name: 'Tesla', currency: 'USD' }
    const de = { isin: 'XX0000000009', ticker: 'TL0', name: 'Tesla' }
    const portfolio = load([
      buy('2024-01-02 10:00:00', us, 2, 330, { rate: 1.1 }), // 600 EUR
      buy('2024-02-02 10:00:00', de, 5, 280), // 1400 EUR
      // 3:1 on both listings. Pairing TSLA's close with TL0's open would read 15 ÷ 2 and 6 ÷ 5.
      splitRow('Stock split close', '2025-03-10 07:00:00', us, 2),
      splitRow('Stock split close', '2025-03-10 07:00:00', de, 5),
      splitRow('Stock split open', '2025-03-10 07:00:00', de, 15),
      splitRow('Stock split open', '2025-03-10 07:00:00', us, 6),
      sell('2025-04-01 10:00:00', us, 3, 121, 30, { rate: 1.1 }) // 6 shares at 100 EUR: 330 − 300
    ])
    const tesla = portfolio.positions[0]
    expect(tesla.splits).toEqual([{ dayKey: '2025-03-10', afterDay: null, factor: 3, ratio: '3:1', source: 'export' }])
    expect(adjusted(portfolio)).toEqual([6, 15, 3])
    expect(tesla.shares).toBeCloseTo(18, 9)
    expect(tesla).toMatchObject({ quality: 'split-adjusted', partialReason: null })
  })

  it.each([
    ['opens before closes, largest first', [3, 0, 1, 2]],
    ['one listing after the other, opens first', [1, 0, 3, 2]],
    ['closes last, in reverse', [3, 1, 2, 0]]
  ])('pairs the rows of a split by their share counts, whatever their order: %s', (_label, order) => {
    const us = { isin: 'XX0000000009', ticker: 'TSLA', name: 'Tesla', currency: 'USD' }
    const de = { isin: 'XX0000000009', ticker: 'TL0', name: 'Tesla' }
    const halves = [
      splitRow('Stock split close', '2025-03-10 07:00:00', us, 2),
      splitRow('Stock split open', '2025-03-10 07:00:00', us, 6),
      splitRow('Stock split close', '2025-03-10 07:00:00', de, 5),
      splitRow('Stock split open', '2025-03-10 07:00:00', de, 15)
    ]
    const portfolio = load([
      buy('2024-01-02 10:00:00', us, 2, 330, { rate: 1.1 }),
      buy('2024-02-02 10:00:00', de, 5, 280),
      ...order.map((index) => halves[index])
    ])
    // The smaller holding before (2) goes with the smaller after (6), the larger (5) with the larger (15).
    expect(portfolio.positions[0].splits).toEqual([{ dayKey: '2025-03-10', afterDay: null, factor: 3, ratio: '3:1', source: 'export' }])
    expect(adjusted(portfolio)).toEqual([6, 15])
    expect(portfolio.quality.unpairedSplitRows).toBe(0)
  })

  it('reads the ratio from the largest holding, where rounding matters least', () => {
    const us = { isin: 'XX0000000009', ticker: 'TSLA', name: 'Tesla', currency: 'USD' }
    const de = { isin: 'XX0000000009', ticker: 'TL0', name: 'Tesla' }
    const portfolio = load([
      buy('2024-01-02 10:00:00', us, 0.3333333, 330, { rate: 1.1 }),
      buy('2024-02-02 10:00:00', de, 15, 280),
      // A third of a share, written to seven decimals, becomes 1: 1 ÷ 0.3333333 is 3.0000003. 45 ÷ 15 is 3.
      splitRow('Stock split close', '2025-03-10 07:00:00', us, 0.3333333),
      splitRow('Stock split open', '2025-03-10 07:00:00', us, 1),
      splitRow('Stock split close', '2025-03-10 07:00:00', de, 15),
      splitRow('Stock split open', '2025-03-10 07:00:00', de, 45)
    ])
    expect(portfolio.positions[0].splits).toEqual([{ dayKey: '2025-03-10', afterDay: null, factor: 3, ratio: '3:1', source: 'export' }])
    expect(adjusted(portfolio)[1]).toBe(45)
    expect(adjusted(portfolio)[0]).toBeCloseTo(1, 6)
    expect(portfolio.quality.unpairedSplitRows).toBe(0)
  })

  it('uses none of the rows when one listing\'s other half is missing: it cannot tell whose it is', () => {
    const us = { isin: 'XX0000000009', ticker: 'TSLA', name: 'Tesla', currency: 'USD' }
    const de = { isin: 'XX0000000009', ticker: 'TL0', name: 'Tesla' }
    const portfolio = load([
      buy('2024-01-02 10:00:00', us, 2, 330, { rate: 1.1 }),
      buy('2024-02-02 10:00:00', de, 5, 280),
      splitRow('Stock split close', '2025-03-10 07:00:00', us, 2),
      splitRow('Stock split close', '2025-03-10 07:00:00', de, 5),
      splitRow('Stock split open', '2025-03-10 07:00:00', de, 15)
    ])
    expect(portfolio.quality.unpairedSplitRows).toBe(3)
    expect(portfolio.quality.appliedSplits).toEqual([])
    expect(adjusted(portfolio)).toEqual([2, 5])
    expect(portfolio.positions[0]).toMatchObject({ shares: 7, splits: [] })
  })

  it('counts a lone close row as it counts a lone open row', () => {
    const portfolio = load([
      buy('2024-01-02 10:00:00', ACME, 2, 300),
      splitRow('Stock split close', '2024-06-10 07:00:00', ACME, 2)
    ])
    expect(portfolio.quality.unpairedSplitRows).toBe(1)
    expect(position(portfolio, ACME.isin)).toMatchObject({ shares: 2, quality: 'verified', splits: [] })
  })

  it('counts a row whose other half is missing, and does not apply it', () => {
    const portfolio = load([
      buy('2024-01-02 10:00:00', ACME, 2, 300),
      splitRow('Stock split open', '2024-06-10 07:00:00', ACME, 6)
    ])
    expect(portfolio.quality.unpairedSplitRows).toBe(1)
    expect(portfolio.quality.appliedSplits).toEqual([])
    expect(position(portfolio, ACME.isin)).toMatchObject({ shares: 2, costBasis: 600, quality: 'verified', splits: [] })
    expect(portfolio.quality.ignoredActions).toEqual([])
  })

  it.each([
    ['no share count', '' as const, 6],
    ['a share count of zero', 0, 6],
    ['the same count on both rows', 6, 6]
  ])('does not apply a pair that states %s', (_label, before, after) => {
    const portfolio = load([
      buy('2024-01-02 10:00:00', ACME, 2, 300),
      splitRow('Stock split close', '2024-06-10 07:00:00', ACME, before),
      splitRow('Stock split open', '2024-06-10 07:00:01', ACME, after)
    ])
    expect(portfolio.quality.unpairedSplitRows).toBe(2)
    expect(position(portfolio, ACME.isin)).toMatchObject({ shares: 2, quality: 'verified', splits: [] })
  })

  it('pairs rows up to 60 seconds apart, and no further', () => {
    const rows = (openTime: string) => [
      buy('2024-01-02 10:00:00', ACME, 2, 300),
      splitRow('Stock split close', '2024-06-10 07:00:00', ACME, 2),
      splitRow('Stock split open', openTime, ACME, 6)
    ]
    const paired = load(rows('2024-06-10 07:01:00'))
    expect(paired.quality.unpairedSplitRows).toBe(0)
    expect(position(paired, ACME.isin)).toMatchObject({ shares: 6, quality: 'split-adjusted' })

    const apart = load(rows('2024-06-10 07:01:01'))
    expect(apart.quality.unpairedSplitRows).toBe(2)
    expect(position(apart, ACME.isin)).toMatchObject({ shares: 2, quality: 'verified', splits: [] })
  })

  it('does not pair rows of different stocks', () => {
    const portfolio = load([
      buy('2024-01-02 10:00:00', ACME, 2, 300),
      buy('2024-01-02 10:00:00', GLOBEX, 6, 10),
      splitRow('Stock split close', '2024-06-10 07:00:00', ACME, 2),
      splitRow('Stock split open', '2024-06-10 07:00:00', GLOBEX, 6)
    ])
    expect(portfolio.quality.unpairedSplitRows).toBe(2)
    expect(portfolio.quality.appliedSplits).toEqual([])
  })
})

describe('stock splits from the built-in table', () => {
  it('restates a position traded on both sides of a listed split', () => {
    const portfolio = load([
      deposit('2020-08-01 09:00:00', 200),
      buy('2020-08-03 15:00:00', APPLE, 1, 200),
      // 4:1 on 2020-08-31: the share becomes 4 at an average of 50. 220 − 4 × 50 = 20.
      sell('2020-09-15 15:00:00', APPLE, 4, 55, 20)
    ])
    const apple = position(portfolio, APPLE.isin)
    expect(apple).toMatchObject({
      shares: 0,
      status: 'closed',
      quality: 'split-adjusted',
      partialReason: null,
      buyShares: 4,
      sellShares: 4,
      netShareFlow: 0,
      // Money is untouched by the split.
      buyVolume: 200,
      sellVolume: 220,
      realizedResult: 20,
      averageBuyPrice: 50,
      averageSellPrice: 55,
      sellsChecked: 1,
      sellsMatched: 1
    })
    const split = { dayKey: '2020-08-31', afterDay: null, factor: 4, ratio: '4:1', source: 'known' }
    expect(apple.splits).toEqual([split])
    expect(portfolio.quality.appliedSplits).toEqual([{ ...split, positionId: APPLE.isin, ticker: 'AAPL', name: 'Apple' }])
    // The buy row keeps what the export says; only `adjustedShares` is restated.
    expect(portfolio.transactions[1]).toMatchObject({
      'No. of shares': 1,
      'Price / share': 200,
      Total: 200,
      totalInBaseCurrency: 200,
      adjustedShares: 4
    })
    expect(portfolio.transactions[2]).toMatchObject({ 'No. of shares': 4, Total: 220, adjustedShares: 4 })
    expect(portfolio.quality.history.incomplete).toBe(false)
  })

  it('compounds two listed splits for the rows before both', () => {
    const portfolio = load([
      buy('2021-06-01 15:00:00', NVIDIA, 1, 800), // before the 4:1 and the 10:1: 40 of today's shares
      buy('2023-01-10 15:00:00', NVIDIA, 2, 500), // before the 10:1 only: 20
      // 60 shares cost 1800, average 30: 1200 − 30 × 30 = 300.
      sell('2024-07-01 15:00:00', NVIDIA, 30, 40, 300)
    ])
    const nvidia = position(portfolio, NVIDIA.isin)
    expect(adjusted(portfolio)).toEqual([40, 20, 30])
    expect(nvidia).toMatchObject({
      shares: 30,
      costBasis: 900,
      costPerShare: 30,
      buyShares: 60,
      sellShares: 30,
      quality: 'split-adjusted',
      sellsMatched: 1
    })
    expect(nvidia.splits).toEqual([
      { dayKey: '2021-07-20', afterDay: null, factor: 4, ratio: '4:1', source: 'known' },
      { dayKey: '2024-06-10', afterDay: null, factor: 10, ratio: '10:1', source: 'known' }
    ])
  })

  it('applies a listed consolidation', () => {
    const portfolio = load([
      buy('2021-05-03 15:00:00', GENERAL_ELECTRIC, 16, 13), // cost 208
      // 1:8 on 2021-08-02: 16 shares become 2 at an average of 104. 110 − 104 = 6.
      sell('2021-09-01 15:00:00', GENERAL_ELECTRIC, 1, 110, 6)
    ])
    const ge = position(portfolio, GENERAL_ELECTRIC.isin)
    expect(adjusted(portfolio)).toEqual([2, 1])
    expect(ge).toMatchObject({ shares: 1, costBasis: 104, buyShares: 2, quality: 'split-adjusted', sellsMatched: 1 })
    expect(ge.splits).toEqual([{ dayKey: '2021-08-02', afterDay: null, factor: 0.125, ratio: '1:8', source: 'known' }])
  })

  it('applies a listed 3:2 split', () => {
    const portfolio = load([
      buy('2023-01-10 15:00:00', PACCAR, 10, 150), // cost 1500
      // 3:2 on 2023-02-08: 10 shares become 15 at an average of 100. 660 − 600 = 60.
      sell('2023-06-01 15:00:00', PACCAR, 6, 110, 60)
    ])
    const paccar = position(portfolio, PACCAR.isin)
    expect(adjusted(portfolio)).toEqual([15, 6])
    expect(paccar).toMatchObject({ shares: 9, costBasis: 900, buyShares: 15, quality: 'split-adjusted', sellsMatched: 1 })
    expect(paccar.splits).toEqual([{ dayKey: '2023-02-08', afterDay: null, factor: 1.5, ratio: '3:2', source: 'known' }])
  })

  it('restates a holding that was not traded after the split', () => {
    const portfolio = load([buy('2022-01-10 15:00:00', AMAZON, 2, 3000)])
    // 20:1 on 2022-06-06: 2 shares are 40 today, and the 6000 paid is 150 a share.
    expect(position(portfolio, AMAZON.isin)).toMatchObject({
      shares: 40,
      status: 'holding',
      costBasis: 6000,
      costPerShare: 150,
      buyShares: 40,
      averageBuyPrice: 150,
      quality: 'split-adjusted',
      splits: [{ dayKey: '2022-06-06', afterDay: null, factor: 20, ratio: '20:1', source: 'known' }]
    })
    expect(adjusted(portfolio)).toEqual([40])
  })

  it('leaves a position closed before the split, and never traded again, as it was traded', () => {
    const portfolio = load([
      buy('2022-01-10 15:00:00', AMAZON, 2, 3000),
      sell('2022-03-01 15:00:00', AMAZON, 2, 3100, 200) // 6200 − 6000
    ])
    expect(position(portfolio, AMAZON.isin)).toMatchObject({
      shares: 0,
      status: 'closed',
      quality: 'verified',
      buyShares: 2,
      sellShares: 2,
      averageBuyPrice: 3000,
      splits: []
    })
    expect(adjusted(portfolio)).toEqual([2, 2])
    expect(portfolio.quality.appliedSplits).toEqual([])
  })

  it('leaves sales made before the split as they were traded when nothing is held or traded after it', () => {
    const portfolio = load([sell('2022-03-01 15:00:00', AMAZON, 1, 3100, 100)])
    expect(position(portfolio, AMAZON.isin)).toMatchObject({
      status: 'unknown',
      partialReason: 'shortfall',
      sellShares: 1,
      missingShares: 1,
      splits: []
    })
    expect(adjusted(portfolio)).toEqual([1])
  })

  it('ignores a listed split that came before the first trade', () => {
    const portfolio = load([
      buy('2022-06-20 15:00:00', AMAZON, 10, 120),
      sell('2022-07-20 15:00:00', AMAZON, 4, 125, 20) // 500 − 480
    ])
    expect(position(portfolio, AMAZON.isin)).toMatchObject({ shares: 6, costBasis: 720, quality: 'verified', splits: [] })
  })

  it('restates both the USD and the EUR listing of one company', () => {
    const portfolio = load([
      buy('2022-03-01 15:00:00', TESLA_US, 1, 900, { rate: 1.2 }), // 750 EUR
      buy('2022-04-01 09:00:00', TESLA_DE, 2, 800), // 1600 EUR
      // 3:1 on 2022-08-25: 3 shares on the USD listing at 250 EUR, 6 on the EUR listing at 266.67.
      sell('2022-09-09 15:00:00', TESLA_US, 3, 336, 90, { rate: 1.2 }), // 840 − 750
      sell('2022-09-12 09:00:00', TESLA_DE, 3, 300, 100) // 900 − 800
    ])
    expect(portfolio.positions).toHaveLength(1)
    const tesla = portfolio.positions[0]
    expect(adjusted(portfolio)).toEqual([3, 6, 3, 3])
    expect(tesla.shares).toBeCloseTo(3, 9)
    expect(tesla.costBasis).toBeCloseTo(800, 9)
    expect(tesla).toMatchObject({ buyShares: 9, sellShares: 6, quality: 'split-adjusted', sellsChecked: 2, sellsMatched: 2 })
    // The 5:1 of 2020 came before the first trade and is not listed; the 3:1 is listed once.
    const split = { dayKey: '2022-08-25', afterDay: null, factor: 3, ratio: '3:1', source: 'known' }
    expect(tesla.splits).toEqual([split])
    expect(tesla.listings).toHaveLength(2)
    for (const listing of tesla.listings) {
      expect(listing).toMatchObject({ quality: 'split-adjusted', splits: [split] })
    }
    expect(portfolio.quality.appliedSplits).toHaveLength(1)
  })

  describe('the 02:00 UTC cut-off on the effective date', () => {
    it('puts a row at 01:30 before the split and a row at 07:00 after it', () => {
      const portfolio = load([
        buy('2020-08-31 01:30:00', APPLE, 1, 400), // US extended hours of the day before: 4 of today's shares
        buy('2020-08-31 07:00:00', APPLE, 4, 100) // a European venue on the day: already split
      ])
      expect(adjusted(portfolio)).toEqual([4, 4])
      expect(position(portfolio, APPLE.isin)).toMatchObject({ shares: 8, costBasis: 800, buyShares: 8, quality: 'split-adjusted' })
    })

    it('does the same for a ratio too small for prices to say anything', () => {
      const portfolio = load([
        buy('2022-07-19 01:59:59', GSK, 5, 17), // 4:5 consolidation: 5 shares become 4
        buy('2022-07-19 02:00:01', GSK, 4, 21)
      ])
      expect(adjusted(portfolio)).toEqual([4, 4])
      expect(position(portfolio, GSK.isin).splits).toEqual([
        { dayKey: '2022-07-19', afterDay: null, factor: 0.8, ratio: '4:5', source: 'known' }
      ])
    })
  })

  describe('trades around the effective date', () => {
    // Amazon, 20:1 at 2022-06-06 02:00. The first buy is months before and the last one weeks after: their sides are certain.
    const before = buy('2022-03-01 15:00:00', AMAZON, 1, 2400)
    const after = buy('2022-06-20 15:00:00', AMAZON, 10, 120)

    it('treats a trade dated a day after the cut-off, still at the old price, as made before the split', () => {
      const portfolio = load([before, buy('2022-06-07 09:00:00', AMAZON, 1, 2450), after])
      // 2450 is 20 times the price of 20 June: a venue that had not switched yet.
      expect(adjusted(portfolio)).toEqual([20, 20, 10])
      expect(position(portfolio, AMAZON.isin)).toMatchObject({ shares: 50, buyShares: 50, costBasis: 6050 })
    })

    it('treats a trade dated a day after the cut-off at the new price as made after the split', () => {
      const portfolio = load([before, buy('2022-06-07 09:00:00', AMAZON, 10, 122), after])
      expect(adjusted(portfolio)).toEqual([20, 10, 10])
      expect(position(portfolio, AMAZON.isin)).toMatchObject({ shares: 40, buyShares: 40, costBasis: 4820 })
    })

    it('treats a trade dated hours before the cut-off at the new price as made after the split', () => {
      const portfolio = load([before, buy('2022-06-05 15:00:00', AMAZON, 10, 122), after])
      expect(adjusted(portfolio)).toEqual([20, 10, 10])
    })

    it('lets the date decide when no trade outside those days gives a price to compare with', () => {
      const portfolio = load([
        buy('2022-06-05 15:00:00', AMAZON, 1, 2400), // before the cut-off
        buy('2022-06-07 09:00:00', AMAZON, 1, 2450) // after it
      ])
      expect(adjusted(portfolio)).toEqual([20, 1])
      // In today's units that is 2400 ÷ 20 = 120 against 2450 two days later, with shares held and no
      // sale to check: the count is not presented as known.
      const amazon = position(portfolio, AMAZON.isin)
      expect(amazon).toMatchObject({
        quality: 'partial',
        partialReason: 'jump',
        priceJump: { afterDay: '2022-06-05', dayKey: '2022-06-07' },
        costBasis: null
      })
      expect(portfolio.quality.suspectedSplits).toHaveLength(1)
      expect(portfolio.quality.suspectedSplits[0]).toMatchObject({ priceBefore: 120, priceAfter: 2450 })
    })

    it('lets the date decide for a consolidation too small to show in the price', () => {
      // Compass Group, 25:26 on 2017-06-27. Read by price, the second buy would look like it was made before the split.
      const portfolio = load([
        buy('2017-03-01 09:00:00', COMPASS, 26, 16), // 26 shares become 25
        buy('2017-06-28 09:00:00', COMPASS, 26, 16), // a day after the cut-off: stays 26
        buy('2017-08-01 09:00:00', COMPASS, 25, 16.5)
      ])
      const shares = adjusted(portfolio)
      expect(shares[0]).toBeCloseTo(25, 9)
      expect(shares.slice(1)).toEqual([26, 25])
      expect(position(portfolio, COMPASS.isin).shares).toBeCloseTo(76, 9)
      expect(position(portfolio, COMPASS.isin).splits).toMatchObject([{ dayKey: '2017-06-27', ratio: '25:26', source: 'known' }])
    })
  })

  it('does not apply a listed split that would stop a matching sale from matching', () => {
    const portfolio = load([
      buy('2020-08-03 15:00:00', APPLE, 4, 100),
      // Matches as it stands: 440 − 400 = 40. With 4:1 applied the 4 shares sold would have cost 100.
      sell('2020-09-15 15:00:00', APPLE, 4, 110, 40)
    ])
    expect(position(portfolio, APPLE.isin)).toMatchObject({
      shares: 0,
      status: 'closed',
      quality: 'verified',
      buyShares: 4,
      sellShares: 4,
      splits: [],
      sellsChecked: 1,
      sellsMatched: 1
    })
    expect(portfolio.quality.appliedSplits).toEqual([])
  })

  it('applies a split once, from the export, when the table lists it too', () => {
    const portfolio = load([
      buy('2024-11-01 15:00:00', TRACTOR_SUPPLY, 2, 250), // cost 500
      // The table has this 5:1 on 2024-12-20; the export books it three days later.
      ...splitRows('2024-12-23 08:15:03', TRACTOR_SUPPLY, 2, 10),
      sell('2025-01-10 15:00:00', TRACTOR_SUPPLY, 5, 55, 25) // 10 shares at 50: 275 − 250
    ])
    const tractor = position(portfolio, TRACTOR_SUPPLY.isin)
    expect(adjusted(portfolio)).toEqual([10, 5])
    expect(tractor).toMatchObject({ shares: 5, costBasis: 250, buyShares: 10, quality: 'split-adjusted', sellsMatched: 1 })
    expect(tractor.splits).toEqual([{ dayKey: '2024-12-23', afterDay: null, factor: 5, ratio: '5:1', source: 'export' }])
    expect(portfolio.quality.appliedSplits).toHaveLength(1)
  })

  it('holds a security whose ISIN changed as one position', () => {
    const portfolio = load([
      buy('2024-05-01 15:00:00', SUPER_MICRO_OLD_ISIN, 1, 800),
      // 10:1 on 2024-10-01: 10 shares at 80. 225 − 5 × 80 = −175.
      sell('2024-11-01 15:00:00', SUPER_MICRO, 5, 45, -175),
      dividend('2024-12-02 09:00:00', SUPER_MICRO_OLD_ISIN, 2, { shares: 5 })
    ])
    expect(portfolio.positions).toHaveLength(1)
    expect(portfolio.positions[0]).toMatchObject({
      id: 'US86800U3023',
      isin: 'US86800U3023',
      ticker: 'SMCI',
      shares: 5,
      costBasis: 400,
      buyCount: 1,
      sellCount: 1,
      dividendCount: 1,
      quality: 'split-adjusted',
      partialReason: null,
      splits: [{ dayKey: '2024-10-01', afterDay: null, factor: 10, ratio: '10:1', source: 'known' }]
    })
    expect(portfolio.transactions.map((transaction) => transaction.positionId)).toEqual([
      'US86800U3023',
      'US86800U3023',
      'US86800U3023'
    ])
  })
})

describe('price changes that may be a split', () => {
  // 100 shares at 1.00, then 10 more twenty days later at 15.00: fifteen times the price.
  const first = buy('2024-01-02 10:00:00', ACME, 100, 1)
  const second = buy('2024-01-22 10:00:00', ACME, 10, 15)
  const jumpDays = { afterDay: '2024-01-02', dayKey: '2024-01-22' }

  it('does not present the share count as known when the price changes 15-fold in 20 days', () => {
    const portfolio = load([first, second])
    const acme = position(portfolio, ACME.isin)
    expect(acme).toMatchObject({
      shares: 110, // counted as traded: nothing is applied on a price change alone
      status: 'holding',
      quality: 'partial',
      partialReason: 'jump',
      priceJump: jumpDays,
      costBasis: null,
      costPerShare: null,
      missingShares: 0,
      splits: []
    })
    expect(acme.listings[0]).toMatchObject({ quality: 'partial', partialReason: 'jump', priceJump: jumpDays, costBasis: null })
    expect(adjusted(portfolio)).toEqual([100, 10])
    expect(calculateOverview(portfolio)).toMatchObject({
      holdingsCount: 1,
      holdingsCostBasis: 0,
      holdingsWithoutCostBasis: 1,
      incompleteCount: 0
    })
  })

  it('hands the change to the user as a suspected split, with the ratios that fit it', () => {
    const portfolio = load([first, second])
    expect(portfolio.quality.suspectedSplits).toHaveLength(1)
    const [suspected] = portfolio.quality.suspectedSplits
    expect(suspected).toMatchObject({
      ...jumpDays,
      positionId: ACME.isin,
      ticker: 'ACME',
      name: 'Acme Corp',
      currency: 'EUR',
      priceBefore: 1,
      priceAfter: 15
    })
    expect(suspected.times).toBeCloseTo(15, 9)
    // The price rose 15-fold, as it does when 15 shares become 1.
    expect(suspected.suggested.ratio).toBe('1:15')
    expect(suspected.suggested.factor).toBeCloseTo(1 / 15, 12)
    expect(suspected.candidates[0]).toEqual(suspected.suggested)

    // Every 1:n within one and a half times the change, nearest first: 16 ÷ 15 is closer than 15 ÷ 14.
    const ratios = suspected.candidates.map((candidate) => candidate.ratio)
    expect(ratios.slice(0, 3)).toEqual(['1:15', '1:16', '1:14'])
    expect(ratios).toEqual(expect.arrayContaining(['1:11', '1:22']))
    expect(ratios).not.toContain('1:9')
    expect(ratios).not.toContain('1:23')
    const distances = suspected.candidates.map((candidate) => Math.abs(Math.log(candidate.factor * 15)))
    expect(distances).toEqual([...distances].sort((a, b) => a - b))
    for (const candidate of suspected.candidates) expect(candidate.factor).toBeCloseTo(1 / Number(candidate.ratio.slice(2)), 12)
  })

  it('lists two ratios equally far from the change smaller first', () => {
    // A fall to a 12th. 9 and 16 are both a third away from 12 (12 ÷ 9 = 16 ÷ 12), as are 8 and 18 (12 ÷ 8 = 18 ÷ 12).
    const fall = load([buy('2024-01-02 10:00:00', ACME, 10, 12), buy('2024-01-22 10:00:00', ACME, 120, 1)])
    expect(fall.quality.suspectedSplits[0].candidates.map((candidate) => candidate.ratio)).toEqual([
      '12:1',
      '13:1', // 13 ÷ 12 = 1.083
      '11:1', // 12 ÷ 11 = 1.091
      '14:1',
      '10:1',
      '15:1',
      '9:1',
      '16:1',
      '17:1',
      '8:1',
      '18:1'
    ])

    // The same change upwards: 1 ÷ 16 is the smaller factor.
    const rise = load([buy('2024-01-02 10:00:00', ACME, 120, 1), buy('2024-01-22 10:00:00', ACME, 10, 12)])
    const ratios = rise.quality.suspectedSplits[0].candidates.map((candidate) => candidate.ratio)
    expect(ratios.slice(0, 3)).toEqual(['1:12', '1:13', '1:11'])
    expect(ratios.indexOf('1:16')).toBe(ratios.indexOf('1:9') - 1)
  })

  it('names a suspected split by its two trades, whatever else is in the file', () => {
    const { id } = load([first, second]).quality.suspectedSplits[0]
    expect(typeof id).toBe('string')
    expect(id.length).toBeGreaterThan(0)
    expect(load([second, first]).quality.suspectedSplits[0].id).toBe(id)
    const withMore = load([deposit('2024-01-01 09:00:00', 1000), first, second, buy('2024-03-01 10:00:00', GLOBEX, 1, 10)])
    expect(withMore.quality.suspectedSplits.map((suspected) => suspected.id)).toEqual([id])
  })

  it('leaves a gap of 60 days alone', () => {
    const portfolio = load([first, buy('2024-03-02 10:00:00', ACME, 10, 15)])
    expect(position(portfolio, ACME.isin)).toMatchObject({
      shares: 110,
      quality: 'verified',
      partialReason: null,
      priceJump: null,
      costBasis: 250 // 100 + 150
    })
    expect(portfolio.quality.suspectedSplits).toEqual([])
  })

  it('counts trades up to 45 days apart', () => {
    expect(PRICE_JUMP_MAX_GAP_DAYS).toBe(45)
    // 2 January + 45 days is 16 February (2024 is a leap year, January has 31 days).
    const after45 = load([first, buy('2024-02-16 10:00:00', ACME, 10, 15)])
    expect(position(after45, ACME.isin)).toMatchObject({
      partialReason: 'jump',
      priceJump: { afterDay: '2024-01-02', dayKey: '2024-02-16' }
    })
    const after46 = load([first, buy('2024-02-17 10:00:00', ACME, 10, 15)])
    expect(position(after46, ACME.isin)).toMatchObject({ quality: 'verified', priceJump: null })
  })

  it('counts a change of 4-fold or more, up or down', () => {
    expect(PRICE_JUMP_MIN_RATIO).toBe(4)
    const fourFold = load([first, buy('2024-01-22 10:00:00', ACME, 10, 4)])
    expect(position(fourFold, ACME.isin).partialReason).toBe('jump')
    expect(fourFold.quality.suspectedSplits[0].suggested.ratio).toBe('1:4')

    const less = load([first, buy('2024-01-22 10:00:00', ACME, 10, 3.9)])
    expect(position(less, ACME.isin)).toMatchObject({ quality: 'verified', priceJump: null, costBasis: 139 })

    // A fall to a 15th, as after a 15:1 split.
    const fall = load([buy('2024-01-02 10:00:00', ACME, 10, 15), buy('2024-01-22 10:00:00', ACME, 100, 1)])
    expect(position(fall, ACME.isin)).toMatchObject({ partialReason: 'jump', priceJump: jumpDays })
    expect(fall.quality.suspectedSplits[0]).toMatchObject({ priceBefore: 15, priceAfter: 1, suggested: { factor: 15, ratio: '15:1' } })
    expect(fall.quality.suspectedSplits[0].times).toBeCloseTo(15, 9)
  })

  it('is ruled out by a later sale that matches as traded and is worth enough', () => {
    const portfolio = load([
      first,
      second,
      // 110 shares cost 250, so 11 cost 25: 176 − 25 = 151. Had 100 shares become 10 (1:10), the 11
      // would have cost 137.50; had they become 100 ÷ 22, 189. No ratio near 15 gives 151.
      sell('2024-02-10 10:00:00', ACME, 11, 16, 151)
    ])
    const acme = position(portfolio, ACME.isin)
    expect(acme).toMatchObject({ shares: 99, quality: 'verified', partialReason: null, priceJump: null, sellsMatched: 1 })
    expect(acme.costBasis).toBeCloseTo(225, 9)
    expect(portfolio.quality.suspectedSplits).toEqual([])
  })

  it('is not ruled out by a sale of a couple of cents', () => {
    const portfolio = load([
      first,
      second,
      // 0.01 share cost 0.0227 as traded: 0.16 − 0.02 = 0.14. A sale this small cannot pin the average cost.
      sell('2024-02-10 10:00:00', ACME, 0.01, 16, 0.14)
    ])
    expect(position(portfolio, ACME.isin)).toMatchObject({
      quality: 'partial',
      partialReason: 'jump',
      priceJump: jumpDays,
      sellsChecked: 1,
      sellsMatched: 1
    })
    expect(portfolio.quality.suspectedSplits).toHaveLength(1)
    expect(portfolio.quality.suspectedSplits[0].suggested.ratio).toBe('1:15')
  })

  it('needs sales that cost 3.00 or more between them to be ruled out', () => {
    // 110 shares cost 250: 2.2727 each. Every ratio near 15 would make them cost 12.50 or more each.
    const withSales = (...sales: Row[]) => load([first, second, ...sales])

    // 1.2 shares cost 2.73: 19.20 − 2.73 = 16.47. Not enough to go on.
    const tooSmall = withSales(sell('2024-02-10 10:00:00', ACME, 1.2, 16, 16.47))
    expect(position(tooSmall, ACME.isin)).toMatchObject({ partialReason: 'jump', sellsMatched: 1 })
    expect(tooSmall.quality.suspectedSplits).toHaveLength(1)

    // 1.5 shares cost 3.41: 24.00 − 3.41 = 20.59.
    const enough = withSales(sell('2024-02-10 10:00:00', ACME, 1.5, 16, 20.59))
    expect(position(enough, ACME.isin)).toMatchObject({ quality: 'verified', partialReason: null, priceJump: null })
    expect(enough.quality.suspectedSplits).toEqual([])

    // Two sales of 0.9 share cost 2.05 each, 4.09 together: 14.40 − 2.05 = 12.35 each.
    const together = withSales(
      sell('2024-02-10 10:00:00', ACME, 0.9, 16, 12.35),
      sell('2024-02-12 10:00:00', ACME, 0.9, 16, 12.35)
    )
    expect(position(together, ACME.isin)).toMatchObject({ quality: 'verified', partialReason: null, sellsMatched: 2 })
    expect(together.quality.suspectedSplits).toEqual([])
  })

  it('is not ruled out by a sale made before the change', () => {
    const portfolio = load([
      first,
      // 50 of the 100 shares, bought at 1.00: 55 − 50 = 5. It says nothing about what happened afterwards.
      sell('2024-01-10 10:00:00', ACME, 50, 1.1, 5),
      second
    ])
    // The change now lies between the sale at 1.10 and the buy at 15.00.
    expect(position(portfolio, ACME.isin)).toMatchObject({
      shares: 60,
      partialReason: 'jump',
      priceJump: { afterDay: '2024-01-10', dayKey: '2024-01-22' },
      sellsMatched: 1
    })
    expect(portfolio.quality.suspectedSplits).toHaveLength(1)
    expect(portfolio.quality.suspectedSplits[0]).toMatchObject({ priceBefore: 1.1, priceAfter: 15 })
  })

  it('is not raised across a split from the built-in table', () => {
    const portfolio = load([
      buy('2022-05-20 15:00:00', AMAZON, 1, 2400),
      buy('2022-06-10 15:00:00', AMAZON, 10, 120) // 20:1 on 2022-06-06: 2400 ÷ 20 = 120
    ])
    expect(adjusted(portfolio)).toEqual([20, 10])
    expect(position(portfolio, AMAZON.isin)).toMatchObject({
      shares: 30,
      costBasis: 3600,
      quality: 'split-adjusted',
      partialReason: null,
      priceJump: null
    })
    expect(portfolio.quality.suspectedSplits).toEqual([])
  })

  it('is not raised across a split worked out from a later sale', () => {
    const portfolio = load([
      buy('2022-06-20 10:00:00', ACME, 1, 2000),
      buy('2022-07-11 10:00:00', ACME, 10, 110), // 30 shares cost 3100
      sell('2022-08-01 10:00:00', ACME, 15, 120, 250) // 1800 − 15 × 103.3333
    ])
    const acme = position(portfolio, ACME.isin)
    expect(acme).toMatchObject({ quality: 'split-adjusted', partialReason: null, priceJump: null })
    expect(acme.splits).toEqual([{ dayKey: '2022-07-11', afterDay: '2022-06-20', factor: 20, ratio: '20:1', source: 'inferred' }])
    expect(portfolio.quality.suspectedSplits).toEqual([])
  })

  it('is not raised across a split the export states', () => {
    const portfolio = load([
      buy('2025-01-02 10:00:00', ACME, 100, 1),
      ...splitRows('2025-01-15 07:00:00', ACME, 100, 10),
      buy('2025-01-22 10:00:00', ACME, 10, 12) // 1.00 ÷ (1 ÷ 10) = 10 in today's units
    ])
    expect(position(portfolio, ACME.isin)).toMatchObject({ quality: 'split-adjusted', partialReason: null, priceJump: null })
    expect(portfolio.quality.suspectedSplits).toEqual([])
  })

  it('is not raised when nothing was held across it', () => {
    const portfolio = load([
      first,
      sell('2024-01-10 10:00:00', ACME, 100, 1.1, 10), // 110 − 100: sold out
      second
    ])
    expect(position(portfolio, ACME.isin)).toMatchObject({
      shares: 10,
      costBasis: 150,
      quality: 'verified',
      partialReason: null,
      priceJump: null
    })
    expect(portfolio.quality.suspectedSplits).toEqual([])
  })

  it('does not by itself make the history incomplete', () => {
    const portfolio = load([deposit('2024-01-01 09:00:00', 1000), first, second])
    expect(position(portfolio, ACME.isin).partialReason).toBe('jump')
    expect(portfolio.quality.history).toEqual({
      incomplete: false,
      cashChecked: true,
      cashShortfall: null,
      positionsMissingHistory: 0
    })
  })

  it('is not looked for where the trades already prove the history partial', () => {
    const portfolio = load([sell('2024-01-01 10:00:00', ACME, 5, 1, 1), first, second])
    expect(position(portfolio, ACME.isin)).toMatchObject({ partialReason: 'shortfall', priceJump: null })
    expect(portfolio.quality.suspectedSplits).toEqual([])
  })

  it('lists every change of a listing, oldest first', () => {
    const third = buy('2024-02-05 10:00:00', ACME, 1, 150) // ten times the price again, 14 days later
    const portfolio = load([first, second, third])
    expect(portfolio.quality.suspectedSplits.map((suspected) => [suspected.afterDay, suspected.dayKey, suspected.suggested.ratio])).toEqual([
      ['2024-01-02', '2024-01-22', '1:15'],
      ['2024-01-22', '2024-02-05', '1:10']
    ])
    expect(portfolio.quality.suspectedSplits[1]).toMatchObject({ priceBefore: 15, priceAfter: 150 })
    const [one, two] = portfolio.quality.suspectedSplits.map((suspected) => suspected.id)
    expect(one).not.toBe(two)
    // The position points at the earliest.
    expect(position(portfolio, ACME.isin).priceJump).toEqual(jumpDays)
  })
})

describe('the user\'s answers about splits', () => {
  const first = buy('2024-01-02 10:00:00', ACME, 100, 1)
  const second = buy('2024-01-22 10:00:00', ACME, 10, 15)
  const rows = [first, second]
  const undecided = load(rows)
  const suspected = undecided.quality.suspectedSplits[0]
  const answer = (factor: number | null, id = suspected.id): SplitDecisions => ({ answers: [{ id, factor }], switchedOff: [] })

  it('applies a confirmed split and shows the figures again', () => {
    const portfolio = loadWith(rows, answer(suspected.suggested.factor))
    const acme = position(portfolio, ACME.isin)
    // 1:15: the 100 shares are 6.6667 of today's, next to the 10 bought after. What was paid is unchanged.
    expect(adjusted(portfolio)[0]).toBeCloseTo(100 / 15, 9)
    expect(adjusted(portfolio)[1]).toBe(10)
    expect(acme.shares).toBeCloseTo(100 / 15 + 10, 9)
    expect(acme.costBasis).toBeCloseTo(250, 9)
    expect(acme.costPerShare).toBeCloseTo(15, 9) // 250 ÷ 16.6667
    expect(acme).toMatchObject({ status: 'holding', quality: 'split-adjusted', partialReason: null, priceJump: null })
    const split = { dayKey: '2024-01-22', afterDay: '2024-01-02', factor: suspected.suggested.factor, ratio: '1:15', source: 'confirmed' }
    expect(acme.splits).toEqual([split])
    expect(portfolio.quality.appliedSplits).toEqual([{ ...split, positionId: ACME.isin, ticker: 'ACME', name: 'Acme Corp' }])
    expect(portfolio.quality.suspectedSplits).toEqual([])
  })

  it('applies the ratio the user gives, not only the suggested one', () => {
    const portfolio = loadWith(rows, answer(0.1))
    const acme = position(portfolio, ACME.isin)
    expect(acme.shares).toBeCloseTo(20, 9) // 100 ÷ 10 + 10
    expect(acme).toMatchObject({ quality: 'split-adjusted', partialReason: null })
    expect(acme.splits).toMatchObject([{ ratio: '1:10', source: 'confirmed', afterDay: '2024-01-02', dayKey: '2024-01-22' }])
    expect(portfolio.quality.suspectedSplits).toEqual([])
  })

  it('takes "not a split" as the last word: shares as traded, verified', () => {
    const portfolio = loadWith(rows, answer(null))
    expect(position(portfolio, ACME.isin)).toMatchObject({
      shares: 110,
      costBasis: 250,
      quality: 'verified',
      partialReason: null,
      priceJump: null,
      splits: []
    })
    expect(adjusted(portfolio)).toEqual([100, 10])
    expect(portfolio.quality.suspectedSplits).toEqual([])
    expect(portfolio.quality.appliedSplits).toEqual([])
  })

  it.each([[1], [0], [-15], [Number.NaN], [Number.POSITIVE_INFINITY]])('treats an answer of %s as "not a split"', (factor) => {
    const portfolio = loadWith(rows, answer(factor))
    expect(position(portfolio, ACME.isin)).toMatchObject({ shares: 110, quality: 'verified', splits: [] })
    expect(portfolio.quality.suspectedSplits).toEqual([])
  })

  it('takes the answers next to a base currency the user chose', () => {
    const portfolio = load(rows, undefined, 'EUR', answer(suspected.suggested.factor))
    expect(portfolio.baseCurrency).toBe('EUR')
    expect(position(portfolio, ACME.isin).splits).toMatchObject([{ ratio: '1:15', source: 'confirmed' }])
    expect(portfolio).toEqual(loadWith(rows, answer(suspected.suggested.factor)))
  })

  it('ignores an answer to a question it never asked', () => {
    expect(loadWith(rows, answer(suspected.suggested.factor, 'no-such-id'))).toEqual(undecided)
    expect(loadWith(rows, answer(null, `${suspected.id}x`))).toEqual(undecided)
  })

  it('gives the same portfolio with no decisions and with empty ones', () => {
    const fixtures: Row[][] = [
      rows,
      [buy('2022-03-01 15:00:00', TESLA_DE, 1, 900), buy('2022-09-01 09:00:00', TESLA_DE, 3, 300)],
      [
        deposit('2022-01-01 09:00:00', 5000),
        buy('2022-01-10 10:00:00', ACME, 1, 2000),
        buy('2022-07-11 10:00:00', ACME, 10, 110),
        sell('2022-08-01 10:00:00', ACME, 15, 120, 250),
        dividend('2022-09-01 09:00:00', ACME, 3, { shares: 15 })
      ]
    ]
    for (const fixture of fixtures) {
      const plain = load(fixture)
      expect(loadWith(fixture, { answers: [], switchedOff: [] })).toEqual(plain)
      expect(load(fixture, undefined, undefined, undefined)).toEqual(plain)
    }
  })

  it('carries a confirmed split to the company\'s other listing', () => {
    const eur = { isin: 'XX0000000030', ticker: 'PNY1', name: 'Penny Corp' }
    const usd = { isin: 'XX0000000030', ticker: 'PNY', name: 'Penny Corp', currency: 'USD' }
    const company = [
      buy('2023-12-01 15:00:00', usd, 30, 1.1, { rate: 1.1 }), // 30 EUR, before the change
      buy('2024-01-02 10:00:00', eur, 100, 1),
      buy('2024-01-22 10:00:00', eur, 10, 15)
    ]
    const before = load(company)
    expect(before.quality.suspectedSplits).toHaveLength(1)
    expect(before.quality.suspectedSplits[0]).toMatchObject({ currency: 'EUR', positionId: 'XX0000000030' })
    expect(before.positions[0]).toMatchObject({ shares: 140, partialReason: 'jump' })

    const { id, suggested } = before.quality.suspectedSplits[0]
    const portfolio = loadWith(company, { answers: [{ id, factor: suggested.factor }], switchedOff: [] })
    const penny = portfolio.positions[0]
    // 1:15 on both listings: 30 ÷ 15 = 2 on the USD listing, 100 ÷ 15 + 10 on the EUR one.
    const shares = adjusted(portfolio)
    expect(shares[0]).toBeCloseTo(2, 9)
    expect(shares[1]).toBeCloseTo(100 / 15, 9)
    expect(shares[2]).toBe(10)
    expect(penny.shares).toBeCloseTo(2 + 100 / 15 + 10, 9)
    expect(penny.costBasis).toBeCloseTo(280, 9) // 30 + 100 + 150
    expect(penny).toMatchObject({ quality: 'split-adjusted', partialReason: null })
    // One split of the company, confirmed once.
    expect(penny.splits).toMatchObject([{ dayKey: '2024-01-22', afterDay: '2024-01-02', ratio: '1:15', source: 'confirmed' }])
    const usdListing = penny.listings.find((listing) => listing.currency === 'USD')
    expect(usdListing?.shares).toBeCloseTo(2, 9)
    expect(usdListing).toMatchObject({ quality: 'split-adjusted' })
    expect(usdListing?.splits).toMatchObject([{ ratio: '1:15', source: 'confirmed' }])
    expect(portfolio.quality.suspectedSplits).toEqual([])
  })

  it('leaves the position partial when a confirmed split stops a sale from matching', () => {
    const withSale = [
      ...rows,
      // Matches as traded (0.16 − 0.01 × 250 ÷ 110 = 0.14), too small to rule the split out.
      // With 1:15 confirmed the average cost is 15: 0.16 − 0.15 = 0.01, not 0.14.
      sell('2024-02-10 10:00:00', ACME, 0.01, 16, 0.14)
    ]
    const before = load(withSale)
    expect(before.quality.suspectedSplits).toHaveLength(1)
    const { id, suggested } = before.quality.suspectedSplits[0]
    const portfolio = loadWith(withSale, { answers: [{ id, factor: suggested.factor }], switchedOff: [] })
    const acme = position(portfolio, ACME.isin)
    expect(acme).toMatchObject({
      quality: 'partial',
      partialReason: 'mismatch',
      costBasis: null,
      priceJump: null,
      sellsChecked: 1,
      sellsMatched: 0
    })
    expect(acme.splits).toMatchObject([{ ratio: '1:15', source: 'confirmed' }])
    expect(portfolio.quality.suspectedSplits).toEqual([])
  })

  describe('with two changes on one listing', () => {
    const three = [...rows, buy('2024-02-05 10:00:00', ACME, 1, 150)]
    const [one, two] = load(three).quality.suspectedSplits

    it('keeps asking about the one not answered yet', () => {
      const confirmed = loadWith(three, { answers: [{ id: one.id, factor: one.suggested.factor }], switchedOff: [] })
      expect(confirmed.quality.suspectedSplits.map((entry) => entry.id)).toEqual([two.id])
      expect(position(confirmed, ACME.isin)).toMatchObject({
        quality: 'partial',
        partialReason: 'jump',
        priceJump: { afterDay: '2024-01-22', dayKey: '2024-02-05' }
      })
      expect(position(confirmed, ACME.isin).splits).toMatchObject([{ ratio: '1:15', source: 'confirmed' }])

      const rejected = loadWith(three, { answers: [{ id: one.id, factor: null }], switchedOff: [] })
      expect(rejected.quality.suspectedSplits.map((entry) => entry.id)).toEqual([two.id])
      expect(position(rejected, ACME.isin).splits).toEqual([])
    })

    it('compounds both once both are confirmed', () => {
      const portfolio = loadWith(three, {
        answers: [
          { id: one.id, factor: one.suggested.factor },
          { id: two.id, factor: two.suggested.factor }
        ],
        switchedOff: []
      })
      const acme = position(portfolio, ACME.isin)
      // 100 ÷ 15 ÷ 10 + 10 ÷ 10 + 1 = 2.6667 shares, for the 100 + 150 + 150 paid.
      expect(acme.shares).toBeCloseTo(100 / 150 + 1 + 1, 9)
      expect(acme.costBasis).toBeCloseTo(400, 9)
      expect(acme).toMatchObject({ quality: 'split-adjusted', partialReason: null, priceJump: null })
      expect(acme.splits.map((split) => [split.ratio, split.source, split.afterDay, split.dayKey])).toEqual([
        ['1:15', 'confirmed', '2024-01-02', '2024-01-22'],
        ['1:10', 'confirmed', '2024-01-22', '2024-02-05']
      ])
      expect(portfolio.quality.suspectedSplits).toEqual([])
    })
  })

  describe('switching a split off', () => {
    const tesla = [buy('2022-03-01 15:00:00', TESLA_DE, 1, 900), buy('2022-09-01 09:00:00', TESLA_DE, 3, 300)]
    const teslaSplit: SwitchedOffSplit = {
      positionId: TESLA_DE.isin,
      factor: 3,
      afterDay: null,
      dayKey: '2022-08-25'
    }
    const off = (...switchedOff: SwitchedOffSplit[]): SplitDecisions => ({ answers: [], switchedOff })

    it('does not apply a listed split the user switched off', () => {
      const applied = load(tesla)
      expect(adjusted(applied)).toEqual([3, 3])
      expect(position(applied, TESLA_DE.isin)).toMatchObject({ shares: 6, costBasis: 1800, quality: 'split-adjusted' })
      // The entry is what the applied split says about itself.
      expect(applied.quality.appliedSplits).toMatchObject([{ ...teslaSplit, source: 'known' }])

      const portfolio = loadWith(tesla, off(teslaSplit))
      expect(adjusted(portfolio)).toEqual([1, 3])
      expect(position(portfolio, TESLA_DE.isin)).toMatchObject({
        shares: 4,
        costBasis: 1800,
        buyShares: 4,
        quality: 'verified',
        partialReason: null,
        splits: []
      })
      expect(portfolio.quality.appliedSplits).toEqual([])
    })

    it('leaves the position partial when a split worked out from the sales is switched off', () => {
      const inferred = [
        buy('2022-01-10 10:00:00', ACME, 1, 2000),
        buy('2022-07-11 10:00:00', ACME, 10, 110), // after 20:1: 30 shares cost 3100
        sell('2022-08-01 10:00:00', ACME, 5, 120, 83.33) // 600 − 5 × 103.3333 = 83.33
      ]
      const applied = load(inferred)
      expect(applied.quality.appliedSplits).toMatchObject([
        { positionId: ACME.isin, source: 'inferred', factor: 20, afterDay: '2022-01-10', dayKey: '2022-07-11' }
      ])
      const { positionId, factor, afterDay, dayKey } = applied.quality.appliedSplits[0]

      const portfolio = loadWith(inferred, off({ positionId, factor, afterDay, dayKey }))
      // As traded: 11 shares cost 3100, so the sale would have lost 600 − 1409.09, not made 83.33.
      expect(position(portfolio, ACME.isin)).toMatchObject({
        shares: 6,
        quality: 'partial',
        partialReason: 'mismatch',
        costBasis: null,
        splits: []
      })
      expect(adjusted(portfolio)).toEqual([1, 10, 5])
      expect(portfolio.quality.appliedSplits).toEqual([])
      expect(portfolio.quality.suspectedSplits).toEqual([])
    })

    describe('a listed split the sales in the file would prove on their own', () => {
      // 2 bought at 900. One sold before the split: 950 − 900 = 50. The share left becomes 3 at 300,
      // 3 more are bought at 300, and 3 are sold: 960 − 3 × 300 = 60.
      const trades = (security: typeof TESLA_DE) => [
        buy('2022-03-01 15:00:00', security, 2, 900),
        sell('2022-04-01 15:00:00', security, 1, 950, 50),
        buy('2022-09-01 09:00:00', security, 3, 300),
        sell('2022-10-03 09:00:00', security, 3, 320, 60)
      ]

      it('is applied from the table', () => {
        const portfolio = load(trades(TESLA_DE))
        expect(adjusted(portfolio)).toEqual([6, 3, 3, 3])
        expect(position(portfolio, TESLA_DE.isin)).toMatchObject({
          shares: 3,
          costBasis: 900,
          quality: 'split-adjusted',
          sellsChecked: 2,
          sellsMatched: 2
        })
        expect(position(portfolio, TESLA_DE.isin).splits).toMatchObject([{ ratio: '3:1', source: 'known', dayKey: '2022-08-25' }])
      })

      it('would be worked out from the sales for a stock the table does not list', () => {
        const portfolio = load(trades(ACME))
        expect(position(portfolio, ACME.isin).splits).toEqual([
          { dayKey: '2022-09-01', afterDay: '2022-04-01', factor: 3, ratio: '3:1', source: 'inferred' }
        ])
        expect(position(portfolio, ACME.isin)).toMatchObject({ shares: 3, costBasis: 900, quality: 'split-adjusted' })
      })

      it('does not come back as a split worked out from the sales once it is switched off', () => {
        const portfolio = loadWith(trades(TESLA_DE), off(teslaSplit))
        // As traded: 1 share at 900 and 3 at 300 average 450, so the last sale would have lost 960 − 1350, not made 60.
        expect(adjusted(portfolio)).toEqual([2, 1, 3, 3])
        expect(position(portfolio, TESLA_DE.isin)).toMatchObject({
          shares: 1,
          quality: 'partial',
          partialReason: 'mismatch',
          costBasis: null,
          splits: [],
          sellsChecked: 2,
          sellsMatched: 1
        })
        expect(portfolio.quality.appliedSplits).toEqual([])
        expect(portfolio.quality.suspectedSplits).toEqual([])
      })

      it('stays off when the entry carries the days of the trades around it', () => {
        // The same split as the user would switch it off had it been worked out from the sales.
        const portfolio = loadWith(
          trades(TESLA_DE),
          off({ positionId: TESLA_DE.isin, factor: 3, afterDay: '2022-04-01', dayKey: '2022-09-01' })
        )
        expect(position(portfolio, TESLA_DE.isin)).toMatchObject({ partialReason: 'mismatch', splits: [] })
        expect(portfolio.quality.appliedSplits).toEqual([])
      })
    })

    it.each([
      ['another stock', { ...teslaSplit, positionId: APPLE.isin }],
      ['another day', { ...teslaSplit, dayKey: '2022-08-26' }],
      ['a stretch that ends before it', { ...teslaSplit, afterDay: '2022-03-01', dayKey: '2022-08-24' }],
      ['another ratio', { ...teslaSplit, factor: 5 }]
    ])('changes nothing for an entry that names %s', (_label, entry) => {
      expect(loadWith(tesla, off(entry))).toEqual(load(tesla))
    })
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
      status: 'holding',
      costBasis: null,
      costPerShare: null,
      quality: 'partial',
      partialReason: 'shortfall',
      missingShares: 5,
      netShareFlow: -2,
      realizedResult: 5
    })
  })

  it('cannot say whether a stock is still held when it only shows sales', () => {
    const portfolio = load([sell('2024-01-02 10:00:00', ACME, 5, 10, 5)])
    expect(position(portfolio, ACME.isin)).toMatchObject({
      shares: 0,
      status: 'unknown',
      quality: 'partial',
      partialReason: 'shortfall',
      missingShares: 5,
      costBasis: null
    })
    expect(calculateOverview(portfolio)).toMatchObject({ holdingsCount: 0, closedCount: 0, incompleteCount: 1, closedResult: 0 })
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

  describe('dividends paid on more shares than the file shows', () => {
    it('flags a dividend paid on 10 shares when only 4 were bought', () => {
      const portfolio = load([
        deposit('2024-01-01 09:00:00', 100),
        buy('2024-01-02 10:00:00', ACME, 4, 10),
        dividend('2024-03-01 09:00:00', ACME, 5, { shares: 10 })
      ])
      expect(position(portfolio, ACME.isin)).toMatchObject({
        shares: 4,
        status: 'holding',
        quality: 'partial',
        partialReason: 'dividend',
        missingShares: 6, // 10 − 4
        costBasis: null,
        costPerShare: null,
        dividendsNet: 5
      })
      expect(portfolio.quality.history).toEqual({
        incomplete: true,
        cashChecked: true,
        cashShortfall: null,
        positionsMissingHistory: 1
      })
    })

    it('accepts a dividend paid on fewer shares than are held', () => {
      const portfolio = load([
        buy('2024-01-02 10:00:00', ACME, 10, 10),
        dividend('2024-03-01 09:00:00', ACME, 2, { shares: 4 })
      ])
      expect(position(portfolio, ACME.isin)).toMatchObject({ quality: 'verified', partialReason: null, missingShares: 0, costBasis: 100 })
    })

    it('accepts a dividend on shares sold within the 120 days before it, and no earlier', () => {
      expect(DIVIDEND_LOOKBACK_DAYS).toBe(120)
      const rows = (paid: string) => [
        buy('2024-01-02 10:00:00', ACME, 10, 10),
        sell('2024-02-01 10:00:00', ACME, 6, 12, 12), // 72 − 60, 4 left
        // Paid on the 10 shares held on the record date, before the sale.
        dividend(paid, ACME, 5, { shares: 10 })
      ]
      // 1 February + 120 days is 31 May.
      expect(position(load(rows('2024-05-30 09:00:00')), ACME.isin)).toMatchObject({
        quality: 'verified',
        partialReason: null,
        missingShares: 0
      })
      expect(position(load(rows('2024-06-01 11:00:00')), ACME.isin)).toMatchObject({
        quality: 'partial',
        partialReason: 'dividend',
        missingShares: 6
      })
    })

    it('compares a dividend paid before a split in the units of its day', () => {
      const rows = (sharesPaid: number) => [
        buy('2024-01-02 10:00:00', ACME, 2, 300),
        dividend('2024-03-01 09:00:00', ACME, 1, { shares: sharesPaid }),
        ...splitRows('2024-06-10 07:00:00', ACME, 2, 6), // 3:1: the 2 shares are 6 today
        dividend('2024-09-02 09:00:00', ACME, 1, { shares: 6 })
      ]
      // 2 shares in March are the 6 of today: covered.
      expect(position(load(rows(2)), ACME.isin)).toMatchObject({ quality: 'split-adjusted', partialReason: null, missingShares: 0 })
      // 6 shares in March are 18 of today, and the file shows 6: 12 are missing.
      expect(position(load(rows(6)), ACME.isin)).toMatchObject({ quality: 'partial', partialReason: 'dividend', missingShares: 12 })
    })

    it('gives a dividend paid soon after a consolidation the benefit of the doubt', () => {
      const rows = (paid: string) => [
        buy('2024-01-02 10:00:00', ACME, 100, 1),
        ...splitRows('2024-06-10 07:00:00', ACME, 100, 10), // 1:10
        // 100 shares: the holding on a record date before the consolidation.
        dividend(paid, ACME, 1, { shares: 100 })
      ]
      expect(position(load(rows('2024-06-20 09:00:00')), ACME.isin)).toMatchObject({ partialReason: null, missingShares: 0 })
      // Half a year later no record date reaches back before the consolidation: 100 shares against the 10 held.
      expect(position(load(rows('2024-12-10 09:00:00')), ACME.isin)).toMatchObject({ partialReason: 'dividend', missingShares: 90 })
    })

    it('does not add a dividend doubt to a position its trades already prove partial', () => {
      const portfolio = load([
        sell('2024-01-02 10:00:00', ACME, 5, 10, 5),
        dividend('2024-03-01 09:00:00', ACME, 5, { shares: 10 })
      ])
      expect(position(portfolio, ACME.isin)).toMatchObject({ partialReason: 'shortfall', missingShares: 5 })
    })
  })
})

describe('history check', () => {
  it('finds nothing wrong with a file that pays in before it spends', () => {
    const portfolio = load([
      deposit('2024-01-01 09:00:00', 1000),
      buy('2024-01-02 10:00:00', ACME, 10, 10),
      sell('2024-02-02 10:00:00', ACME, 4, 12, 8)
    ])
    expect(portfolio.quality.history).toEqual({
      incomplete: false,
      cashChecked: true,
      cashShortfall: null,
      positionsMissingHistory: 0
    })
  })

  it('reports the lowest point of the cash balance when shares are bought with money never paid in', () => {
    const portfolio = load([
      buy('2024-01-02 10:00:00', ACME, 10, 10), // −100
      buy('2024-01-05 10:00:00', GLOBEX, 5, 30), // −250, the lowest point
      deposit('2024-01-10 09:00:00', 200), // −50
      buy('2024-01-12 10:00:00', ACME, 1, 20) // −70
    ])
    expect(portfolio.quality.history).toEqual({
      incomplete: true,
      cashChecked: true,
      cashShortfall: { dayKey: '2024-01-05', amount: 250 },
      positionsMissingHistory: 0
    })
    // The positions themselves raise no doubt.
    expect(portfolio.positions.every((entry) => entry.quality === 'verified')).toBe(true)
  })

  it('follows every kind of cash row', () => {
    const portfolio = load([
      deposit('2024-01-01 09:00:00', 1000), // 1000
      buy('2024-01-02 10:00:00', ACME, 10, 90), // 100
      sell('2024-01-03 10:00:00', ACME, 5, 100, 50), // 600
      dividend('2024-01-04 09:00:00', ACME, 5, { shares: 5 }), // 605
      cash('Interest on cash', '2024-01-05 09:00:00', 0.5), // 605.50
      cash('Withdrawal', '2024-01-06 09:00:00', -600), // 5.50
      cash('Result adjustment', '2024-01-07 09:00:00', -2.5), // 3
      buy('2024-01-08 10:00:00', GLOBEX, 1, 10) // −7
    ])
    expect(portfolio.quality.history).toEqual({
      incomplete: true,
      cashChecked: true,
      cashShortfall: { dayKey: '2024-01-08', amount: 7 },
      positionsMissingHistory: 0
    })
  })

  it('accepts a buy listed before the deposit made in the same second', () => {
    const portfolio = load([
      buy('2024-01-02 10:00:00', ACME, 10, 10),
      deposit('2024-01-02 10:00:00', 100)
    ])
    expect(portfolio.quality.history).toMatchObject({ incomplete: false, cashChecked: true, cashShortfall: null })
  })

  it('allows for rounding: a balance up to 1 below zero proves nothing', () => {
    expect(CASH_TOLERANCE).toBe(1)
    const rows = (price: number) => [deposit('2024-01-01 09:00:00', 100), buy('2024-01-02 10:00:00', ACME, 1, price)]
    expect(load(rows(100.5)).quality.history.cashShortfall).toBeNull()
    expect(load(rows(101.5)).quality.history).toMatchObject({
      incomplete: true,
      cashShortfall: { dayKey: '2024-01-02', amount: 1.5 }
    })
  })

  it('skips the cash check when a row is in another account currency', () => {
    const portfolio = load([
      buy('2024-01-02 10:00:00', ACME, 10, 10),
      buy('2024-01-03 10:00:00', ACME, 10, 10),
      buy('2024-01-05 10:00:00', GLOBEX, 1, 80, { account: 'GBP' })
    ])
    expect(portfolio.quality.history).toEqual({
      incomplete: false,
      cashChecked: false,
      cashShortfall: null,
      positionsMissingHistory: 0
    })
  })

  it('skips the cash check when a row is of a type the dashboard does not use', () => {
    const portfolio = load([
      buy('2024-01-02 10:00:00', ACME, 10, 10),
      cash('Card debit', '2024-01-06 09:00:00', -3)
    ])
    expect(portfolio.quality.history).toMatchObject({ incomplete: false, cashChecked: false, cashShortfall: null })
  })

  it('counts the positions whose own rows prove missing history', () => {
    const portfolio = load([
      deposit('2024-01-01 09:00:00', 1000),
      sell('2024-01-02 10:00:00', ACME, 5, 10, 5), // shortfall
      buy('2024-01-03 10:00:00', GLOBEX, 10, 50),
      sell('2024-02-02 10:00:00', GLOBEX, 4, 60, 140), // mismatch
      dividend('2024-03-01 09:00:00', { isin: 'XX0000000003', ticker: 'OLD', name: 'Old Holding' }, 3), // untraded
      buy('2024-03-04 10:00:00', { isin: 'XX0000000004', ticker: 'FINE', name: 'Fine' }, 1, 10)
    ])
    expect(portfolio.quality.history).toEqual({
      incomplete: true,
      cashChecked: true,
      cashShortfall: null,
      positionsMissingHistory: 3
    })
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

  it('lists holdings first, largest first, then closed positions, then those it cannot place', () => {
    const gone = { isin: 'XX0000000003', ticker: 'GONE', name: 'Gone' }
    const lost = { isin: 'XX0000000004', ticker: 'LOST', name: 'Lost' }
    const portfolio = load([
      sell('2024-01-02 10:00:00', lost, 1, 5000, 100),
      buy('2024-01-02 10:00:00', ACME, 1, 10),
      buy('2024-01-02 10:00:00', GLOBEX, 1, 500),
      buy('2024-01-02 10:00:00', gone, 1, 900),
      sell('2024-01-03 10:00:00', gone, 1, 900, 0)
    ])
    expect(portfolio.positions.map((entry) => [entry.ticker, entry.status])).toEqual([
      ['GLBX', 'holding'],
      ['ACME', 'holding'],
      ['GONE', 'closed'],
      ['LOST', 'unknown']
    ])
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
    // A trade in another currency is not proof of missing history.
    expect(portfolio.quality.history.positionsMissingHistory).toBe(0)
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
      // Total = 10 × 10 + 0.50 stamp duty + 0.01 Finra fee = 100.51.
      buy('2024-01-03 10:00:00', ACME, 10, 10, {
        extra: {
          'Stamp duty reserve tax': 0.5,
          'Currency (Stamp duty reserve tax)': 'EUR',
          'Finra fee': 0.01,
          'Currency (Finra fee)': 'EUR'
        }
      }),
      sell('2024-01-04 10:00:00', ACME, 4, 12, 8), // 48 − 4 × 10
      cash('Result adjustment', '2024-01-05 09:00:00', -1),
      cash('Card debit', '2024-01-06 09:00:00', -3)
    ])
    expect(portfolio.transactions[5].Total).toBe(100.51)

    const overview = calculateOverview(portfolio)
    expect(overview).toMatchObject({
      baseCurrency: 'EUR',
      buyVolume: 100.51,
      sellVolume: 48,
      realizedPnL: 7, // 8 from the sale − 1 adjustment
      resultAdjustments: { total: -1, count: 1 },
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
      closedCount: 0,
      incompleteCount: 0,
      holdingsWithoutCostBasis: 0,
      closedResult: 0
    })
    expect(overview.netInvested).toBeCloseTo(52.51, 9) // 100.51 − 48
    expect(overview.holdingsCostBasis).toBeCloseTo(60, 9)
    expect(Object.keys(overview).sort()).toEqual([
      'baseCurrency',
      'buyVolume',
      'capitalReturns',
      'closedCount',
      'closedResult',
      'deposits',
      'dividendsNet',
      'fees',
      'holdingsCostBasis',
      'holdingsCount',
      'holdingsWithoutCostBasis',
      'incompleteCount',
      'interest',
      'netInvested',
      'realizedPnL',
      'resultAdjustments',
      'sellVolume',
      'withdrawals'
    ])

    // Cost before fees is 100.51 − 0.51 = 100, 10 a share, so the sale matches its Result and 6 shares cost 60.
    const acme = position(portfolio, ACME.isin)
    expect(acme).toMatchObject({
      shares: 6,
      status: 'holding',
      quality: 'verified',
      partialReason: null,
      buyVolume: 100.51,
      sellVolume: 48,
      realizedResult: 8,
      sellsChecked: 1,
      sellsMatched: 1
    })
    expect(acme.costBasis).toBeCloseTo(60, 9)
    expect(acme.costPerShare).toBeCloseTo(10, 9)
    expect(acme.averageBuyPrice).toBeCloseTo(10.051, 9)

    expect(portfolio.quality.ignoredActions).toEqual([{ action: 'Card debit', rowCount: 1 }])
    expect(portfolio.dateRange).toEqual({ start: '2024-01-01', end: '2024-03-01' })
  })

  it('counts holdings, closed positions and those it cannot place, with their cost basis and result', () => {
    const half = { isin: 'XX0000000005', ticker: 'HALF', name: 'Half History' }
    const lost = { isin: 'XX0000000004', ticker: 'LOST', name: 'Lost' }
    const portfolio = load([
      deposit('2024-01-01 09:00:00', 5000),
      buy('2024-01-02 10:00:00', ACME, 10, 10), // held, cost 100
      buy('2024-01-03 10:00:00', GLOBEX, 2, 50),
      sell('2024-01-04 10:00:00', GLOBEX, 2, 60, 20), // closed: 120 − 100
      sell('2024-01-05 10:00:00', lost, 1, 30, 5), // sold but never bought: cannot be placed
      sell('2024-01-08 10:00:00', half, 5, 10, 7),
      buy('2024-01-09 10:00:00', half, 3, 10) // held, but its cost basis is unknown
    ])
    expect(calculateOverview(portfolio)).toMatchObject({
      holdingsCount: 2,
      closedCount: 1,
      incompleteCount: 1,
      holdingsCostBasis: 100,
      holdingsWithoutCostBasis: 1,
      closedResult: 20,
      realizedPnL: 32, // 20 + 5 + 7
      buyVolume: 230,
      sellVolume: 200,
      netInvested: 30
    })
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
    expect(calculateOverview(portfolio)).toMatchObject({
      buyVolume: 0,
      holdingsCount: 0,
      closedCount: 0,
      incompleteCount: 0,
      holdingsCostBasis: 0,
      holdingsWithoutCostBasis: 0,
      closedResult: 0,
      resultAdjustments: { total: 0, count: 0 }
    })
    expect(portfolio.quality).toMatchObject({
      appliedSplits: [],
      unpairedSplitRows: 0,
      history: { incomplete: false, cashChecked: true, cashShortfall: null, positionsMissingHistory: 0 }
    })
  })
})

describe('result adjustments', () => {
  const portfolio = load([
    deposit('2024-01-01 09:00:00', 1000),
    buy('2024-01-03 10:00:00', ACME, 10, 10),
    sell('2024-01-04 10:00:00', ACME, 4, 12, 8), // 48 − 40
    cash('Result adjustment', '2024-01-05 09:00:00', -1),
    cash('Result adjustment', '2025-02-03 09:00:00', 0.4)
  ])

  it('are a kind of their own, not an unused row', () => {
    expect(portfolio.transactions.map((transaction) => transaction.kind)).toEqual(['deposit', 'buy', 'sell', 'adjustment', 'adjustment'])
    expect(portfolio.quality.ignoredActions).toEqual([])
    expect(portfolio.quality.history.cashChecked).toBe(true)
  })

  it('count towards realised profit in the overview', () => {
    const overview = calculateOverview(portfolio)
    expect(overview.realizedPnL).toBeCloseTo(7.4, 9) // 8 − 1 + 0.4
    expect(overview.resultAdjustments.total).toBeCloseTo(-0.6, 9)
    expect(overview.resultAdjustments.count).toBe(2)
    // They move no shares and are not a purchase or a sale.
    expect(overview).toMatchObject({ buyVolume: 100, sellVolume: 48 })
  })

  it('belong to no position', () => {
    expect(portfolio.positions).toHaveLength(1)
    expect(portfolio.transactions[3].positionId).toBeNull()
    expect(position(portfolio, ACME.isin)).toMatchObject({ realizedResult: 8, shares: 6, costBasis: 60, quality: 'verified' })
  })

  it('are not trades, but count in the realised profit of their period', () => {
    expect(datedTrades(portfolio.transactions).map((transaction) => transaction.kind)).toEqual(['buy', 'sell'])
    const activity = datedActivity(portfolio.transactions)
    expect(activity.map((transaction) => transaction.kind)).toEqual(['buy', 'sell', 'adjustment', 'adjustment'])

    const metricsOf = (year: number) =>
      calculateTradingMetrics(
        activity.filter((transaction) => transaction.when?.year === year),
        portfolio.positions,
        portfolio.baseCurrency
      )
    expect(metricsOf(2024)).toMatchObject({
      totalTransactions: 2,
      buyCount: 1,
      sellCount: 1,
      sellsWithResult: 1,
      profitableTrades: 1,
      winRate: 100,
      realizedPnL: 7, // 8 − 1
      resultAdjustments: -1,
      totalBuyVolume: 100,
      totalSellVolume: 48,
      averageTransactionSize: 74 // 148 ÷ 2: the adjustment is not a trade
    })
    expect(metricsOf(2025)).toMatchObject({
      totalTransactions: 0,
      sellsWithResult: 0,
      realizedPnL: 0.4,
      resultAdjustments: 0.4,
      mostTradedStock: null
    })
  })

  it('are left out, and reported, when stated in another account currency', () => {
    const mixed = load([
      deposit('2024-01-01 09:00:00', 1000),
      buy('2024-01-03 10:00:00', ACME, 10, 10),
      cash('Result adjustment', '2024-01-05 09:00:00', -1, { 'Currency (Total)': 'GBP' })
    ])
    expect(calculateOverview(mixed)).toMatchObject({ realizedPnL: 0, resultAdjustments: { total: 0, count: 0 } })
    expect(mixed.quality.excludedCurrencies).toEqual([{ currency: 'GBP', rowCount: 1 }])
    expect(datedActivity(mixed.transactions).map((transaction) => transaction.kind)).toEqual(['buy'])
  })
})
