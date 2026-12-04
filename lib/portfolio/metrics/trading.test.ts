import { describe, expect, it } from 'vitest'
import { buildPortfolio } from '@/lib/portfolio'
import type { Trading212Transaction } from '@/types/trading212'
import {
  busiestDay,
  calculateTradingMetrics,
  computeTradingStats,
  datedActivity,
  datedTrades,
  favoriteDay,
  longestStreak,
  monthlyVolumes,
  mostActiveMonth,
  tradesPerActiveDay,
  tradingYears,
  weekdayActivity
} from './trading'

const BASE = 'USD'
const APPLE = { ISIN: 'US0378331005', Ticker: 'AAPL', Name: 'Apple' }
const META_ISIN = 'US30303M1027'

type Overrides = Partial<Trading212Transaction>

/** A raw export row. `time` is written as Trading 212 writes it: `YYYY-MM-DD HH:mm:ss`, UTC. */
function row(action: string, time: string, overrides: Overrides = {}): Trading212Transaction {
  return {
    Action: action,
    Time: time,
    ...APPLE,
    'No. of shares': 1,
    'Price / share': 100,
    'Currency (Price / share)': BASE,
    Total: 100,
    'Currency (Total)': BASE,
    ...overrides
  }
}

const buy = (time: string, overrides?: Overrides) => row('Market buy', time, overrides)

const sell = (time: string, result: number, overrides?: Overrides) =>
  row('Market sell', time, { Result: result, 'Currency (Result)': BASE, ...overrides })

/** Buys at 09:00 on each of the given days. */
const buysOn = (...days: string[]) => days.map((day) => buy(`${day} 09:00:00`))

const portfolioOf = (rows: Trading212Transaction[]) => buildPortfolio(rows, BASE)
const normalize = (rows: Trading212Transaction[]) => portfolioOf(rows).transactions

function metricsOf(rows: Trading212Transaction[]) {
  const { transactions, positions, baseCurrency } = portfolioOf(rows)
  return calculateTradingMetrics(transactions, positions, baseCurrency)
}

describe('datedTrades', () => {
  it('keeps buys and sells of every order type and drops everything else', () => {
    const trades = datedTrades(normalize([
      buy('2025-03-03 09:00:00'),
      row('Limit buy', '2025-03-03 10:00:00'),
      sell('2025-03-04 09:00:00', 5),
      row('Stop sell', '2025-03-04 10:00:00', { Result: 1, 'Currency (Result)': BASE }),
      row('Deposit', '2025-03-01 09:00:00', { ISIN: undefined, Ticker: undefined, Name: undefined }),
      row('Dividend (Dividend)', '2025-03-05 09:00:00'),
      row('Interest on cash', '2025-03-06 09:00:00', { ISIN: undefined, Ticker: undefined, Name: undefined })
    ]))
    expect(trades.map((trade) => trade.Action)).toEqual(['Market buy', 'Limit buy', 'Market sell', 'Stop sell'])
  })

  it('drops trades whose Time is missing or malformed', () => {
    const trades = datedTrades(normalize([buy('2025-03-01 09:00:00'), buy('not-a-date'), buy('')]))
    expect(trades).toHaveLength(1)
  })
})

describe('tradingYears', () => {
  it('lists each year with trades once, most recent first', () => {
    const transactions = normalize(buysOn('2023-06-01', '2025-01-15', '2024-02-02', '2025-11-30', '2023-12-31'))
    expect(tradingYears(transactions)).toEqual([2025, 2024, 2023])
  })

  it('ignores years that only have non-trade or undated rows', () => {
    const transactions = normalize([
      row('Deposit', '2021-01-04 09:00:00'),
      row('Dividend (Dividend)', '2022-05-05 09:00:00'),
      buy('2024-02-02 09:00:00'),
      buy('2026-99-99 09:00:00')
    ])
    expect(tradingYears(transactions)).toEqual([2024])
  })

  it('returns an empty list when there are no trades', () => {
    expect(tradingYears([])).toEqual([])
  })
})

describe('calculateTradingMetrics', () => {
  it('returns zeroes and no most traded stock for no trades', () => {
    expect(metricsOf([])).toEqual({
      totalTransactions: 0,
      buyCount: 0,
      sellCount: 0,
      totalBuyVolume: 0,
      totalSellVolume: 0,
      netCashFlow: 0,
      realizedPnL: 0,
      resultAdjustments: 0,
      buyShare: 0,
      sellShare: 0,
      sellsWithResult: 0,
      profitableTrades: 0,
      losingTrades: 0,
      breakEvenTrades: 0,
      winRate: 0,
      averageTransactionSize: 0,
      averageBuySize: 0,
      averageSellSize: 0,
      mostTradedStock: null,
      baseCurrency: BASE
    })
  })

  it('counts every trade, but averages and win rate only over the rows it can value', () => {
    const euro = { Total: 999, 'Currency (Total)': 'EUR', 'Currency (Result)': 'EUR' }
    const metrics = metricsOf([
      buy('2025-03-03 09:00:00', { Total: 300 }),
      buy('2025-03-04 09:00:00', { Total: 100 }),
      sell('2025-03-05 09:00:00', 12.5, { Total: 112.5 }),
      sell('2025-03-06 09:00:00', 0, { Total: 100 }),
      // In another account currency: counted as trades, left out of every money figure.
      buy('2025-03-07 09:00:00', euro),
      sell('2025-03-08 09:00:00', 4, euro),
      // A sell whose Result the export leaves empty.
      row('Market sell', '2025-03-09 09:00:00', { Total: 50 })
    ])
    expect(metrics).toMatchObject({
      totalTransactions: 7,
      buyCount: 3,
      sellCount: 4,
      totalBuyVolume: 400,
      totalSellVolume: 262.5,
      realizedPnL: 12.5,
      sellsWithResult: 2,
      profitableTrades: 1,
      losingTrades: 0,
      breakEvenTrades: 1,
      winRate: 50,
      averageBuySize: 200,
      averageSellSize: 87.5
    })
    expect(metrics.averageTransactionSize).toBe(132.5)
  })

  it('totals counts, volumes, cash flow and realised profit', () => {
    const metrics = metricsOf([
      buy('2025-03-03 09:00:00', { 'No. of shares': 4, Total: 400 }),
      buy('2025-03-04 09:00:00', { 'No. of shares': 2, Total: 200 }),
      sell('2025-03-05 09:00:00', 30, { 'No. of shares': 3, Total: 330 }),
      sell('2025-03-06 09:00:00', -12.5, { Total: 87.5 }),
      row('Deposit', '2025-03-01 09:00:00', { Total: 5000 }),
      row('Dividend (Dividend)', '2025-03-07 09:00:00', { Total: 3 })
    ])
    expect(metrics.totalTransactions).toBe(4)
    expect(metrics.buyCount).toBe(2)
    expect(metrics.sellCount).toBe(2)
    expect(metrics.totalBuyVolume).toBe(600)
    expect(metrics.totalSellVolume).toBe(417.5)
    expect(metrics.netCashFlow).toBe(182.5)
    expect(metrics.realizedPnL).toBe(17.5)
    expect(metrics.averageTransactionSize).toBeCloseTo(254.375, 10)
  })

  it('states buys and sells as shares of all trades', () => {
    const metrics = metricsOf([
      ...buysOn('2025-03-03', '2025-03-04', '2025-03-05'),
      sell('2025-03-06 09:00:00', 5, { Total: 105 })
    ])
    // 3 buys and 1 sell: 3 ÷ 4 and 1 ÷ 4.
    expect(metrics.buyShare).toBe(75)
    expect(metrics.sellShare).toBe(25)

    const thirds = metricsOf([...buysOn('2025-03-03', '2025-03-04'), sell('2025-03-06 09:00:00', 5, { Total: 105 })])
    expect(thirds.buyShare).toBeCloseTo(200 / 3, 10)
    expect(thirds.sellShare).toBeCloseTo(100 / 3, 10)
    expect(thirds.buyShare + thirds.sellShare).toBeCloseTo(100, 10)

    const buysOnly = metricsOf(buysOn('2025-03-03'))
    expect(buysOnly.buyShare).toBe(100)
    expect(buysOnly.sellShare).toBe(0)
  })

  it('counts trades in another account currency in the shares, as it counts them as trades', () => {
    const metrics = metricsOf([
      buy('2025-03-03 09:00:00'),
      sell('2025-03-08 09:00:00', 4, { Total: 999, 'Currency (Total)': 'EUR', 'Currency (Result)': 'EUR' })
    ])
    expect(metrics.totalTransactions).toBe(2)
    expect(metrics.buyShare).toBe(50)
    expect(metrics.sellShare).toBe(50)
  })

  describe('result adjustments', () => {
    const adjustment = (time: string, total: number, overrides: Overrides = {}) =>
      row('Result adjustment', time, {
        'No. of shares': undefined,
        'Price / share': undefined,
        'Currency (Price / share)': undefined,
        Total: total,
        ...overrides
      })
    const rows = [
      buy('2025-03-03 09:00:00', { 'No. of shares': 2, Total: 200 }),
      sell('2025-03-05 09:00:00', 12.5, { Total: 112.5 }),
      adjustment('2025-03-10 09:00:00', -2.5)
    ]

    it('adds them to realised profit and states them on their own', () => {
      const { transactions, positions } = portfolioOf(rows)
      const metrics = calculateTradingMetrics(datedActivity(transactions), positions, BASE)
      expect(metrics.resultAdjustments).toBe(-2.5)
      expect(metrics.realizedPnL).toBe(10) // 12.50 − 2.50
    })

    it('does not count them as trades, sales or volume', () => {
      const { transactions, positions } = portfolioOf(rows)
      const metrics = calculateTradingMetrics(datedActivity(transactions), positions, BASE)
      expect(metrics).toMatchObject({
        totalTransactions: 2,
        buyCount: 1,
        sellCount: 1,
        buyShare: 50,
        sellShare: 50,
        totalBuyVolume: 200,
        totalSellVolume: 112.5,
        sellsWithResult: 1,
        profitableTrades: 1,
        losingTrades: 0,
        winRate: 100,
        averageTransactionSize: 156.25
      })
      expect(metrics.mostTradedStock).toMatchObject({ ticker: 'AAPL', count: 2 })
    })

    it('are in datedActivity and not in datedTrades', () => {
      const transactions = normalize(rows)
      expect(datedTrades(transactions).map((transaction) => transaction.Action)).toEqual(['Market buy', 'Market sell'])
      expect(datedActivity(transactions).map((transaction) => transaction.Action)).toEqual([
        'Market buy',
        'Market sell',
        'Result adjustment'
      ])
      // Left out of the activity figures, which count trades.
      expect(weekdayActivity(transactions).reduce((sum, day) => sum + day.count, 0)).toBe(2)
      expect(monthlyVolumes(transactions)).toEqual([{ monthKey: '2025-03', buys: 200, sells: 112.5, total: 312.5 }])
      expect(busiestDay(transactions)?.count).toBe(1)
    })

    it('leaves out an adjustment in another account currency, and one without a date', () => {
      const otherCurrency = adjustment('2025-03-11 09:00:00', -40, { 'Currency (Total)': 'EUR' })
      const transactions = normalize([...rows, otherCurrency, adjustment('not-a-date', -7)])
      const activity = datedActivity(transactions)
      expect(activity.filter((transaction) => transaction.kind === 'adjustment')).toHaveLength(1)
      const { positions } = portfolioOf(rows)
      expect(calculateTradingMetrics(activity, positions, BASE).resultAdjustments).toBe(-2.5)
      // Handed the rows unfiltered, the other-currency one is still left out of the money.
      const unfiltered = calculateTradingMetrics(normalize([...rows, otherCurrency]), positions, BASE)
      expect(unfiltered.resultAdjustments).toBe(-2.5)
      expect(unfiltered.realizedPnL).toBe(10)
    })

    it('belongs to the year it is dated in', () => {
      const { transactions, positions } = portfolioOf([
        buy('2024-11-04 09:00:00', { 'No. of shares': 2, Total: 200 }),
        sell('2024-12-02 09:00:00', 12.5, { Total: 112.5 }),
        adjustment('2025-01-10 09:00:00', -2.5),
        buy('2025-02-03 09:00:00')
      ])
      const activityOf = (year: number) => datedActivity(transactions).filter((entry) => entry.when?.year === year)
      expect(calculateTradingMetrics(activityOf(2024), positions, BASE)).toMatchObject({ realizedPnL: 12.5, resultAdjustments: 0 })
      expect(calculateTradingMetrics(activityOf(2025), positions, BASE)).toMatchObject({
        realizedPnL: -2.5,
        resultAdjustments: -2.5,
        totalTransactions: 1,
        sellCount: 0,
        winRate: 0
      })
    })
  })

  it('has a win rate of 0 when nothing was sold', () => {
    const metrics = metricsOf(buysOn('2025-03-03', '2025-03-04'))
    expect(metrics.sellCount).toBe(0)
    expect(metrics.winRate).toBe(0)
    expect(metrics.profitableTrades).toBe(0)
    expect(metrics.losingTrades).toBe(0)
  })

  it('takes the win rate over all sells, break-even ones included', () => {
    const metrics = metricsOf([
      buy('2025-03-03 09:00:00', { 'No. of shares': 4, Total: 400 }),
      sell('2025-03-04 09:00:00', 10),
      sell('2025-03-05 09:00:00', 0.01),
      sell('2025-03-06 09:00:00', -4),
      sell('2025-03-07 09:00:00', 0)
    ])
    expect(metrics.profitableTrades).toBe(2)
    expect(metrics.losingTrades).toBe(1)
    expect(metrics.winRate).toBe(50)
  })

  it('counts a trade in another account currency but leaves its money out', () => {
    const { transactions, positions } = portfolioOf([
      buy('2025-03-03 09:00:00', { 'No. of shares': 2, Total: 200 }),
      buy('2025-03-04 09:00:00', { Total: 90, 'Currency (Total)': 'EUR' }),
      sell('2025-03-05 09:00:00', 25, { Total: 95, 'Currency (Total)': 'EUR', 'Currency (Result)': 'EUR' })
    ])
    expect(transactions.map((transaction) => transaction.inBaseCurrency)).toEqual([true, false, false])

    const metrics = calculateTradingMetrics(transactions, positions, BASE)
    expect(metrics.totalTransactions).toBe(3)
    expect(metrics.totalBuyVolume).toBe(200)
    expect(metrics.totalSellVolume).toBe(0)
    expect(metrics.realizedPnL).toBe(0)
    expect(metrics.profitableTrades).toBe(0)
  })

  it('only covers the trades it is given, so a year filter applies to every figure', () => {
    const { transactions, positions } = portfolioOf([
      buy('2024-12-31 23:30:00', { 'No. of shares': 2, Total: 200 }),
      buy('2025-01-01 00:15:00', { Total: 110 }),
      sell('2025-06-02 09:00:00', 7, { Total: 120 })
    ])
    const tradesOf = (year: number) => datedTrades(transactions).filter((trade) => trade.when?.year === year)

    const in2024 = calculateTradingMetrics(tradesOf(2024), positions, BASE)
    expect(in2024.totalTransactions).toBe(1)
    expect(in2024.totalBuyVolume).toBe(200)
    expect(in2024.realizedPnL).toBe(0)

    const in2025 = calculateTradingMetrics(tradesOf(2025), positions, BASE)
    expect(in2025.totalTransactions).toBe(2)
    expect(in2025.totalBuyVolume).toBe(110)
    expect(in2025.totalSellVolume).toBe(120)
    expect(in2025.realizedPnL).toBe(7)
    expect(in2025.mostTradedStock).toEqual({ positionId: APPLE.ISIN, ticker: 'AAPL', name: 'Apple', count: 2 })
  })

  describe('most traded stock', () => {
    const facebook = { ISIN: META_ISIN, Ticker: 'FB', Name: 'Facebook' }
    const meta = { ISIN: META_ISIN, Ticker: 'META', Name: 'Meta Platforms' }

    it('counts per company when one ISIN trades under two tickers', () => {
      // By ticker AAPL would win with 3; the company behind FB and META has 4.
      const metrics = metricsOf([
        buy('2022-01-03 09:00:00', facebook),
        buy('2022-02-01 09:00:00', facebook),
        buy('2022-03-01 09:00:00'),
        buy('2022-04-01 09:00:00'),
        buy('2022-05-02 09:00:00'),
        buy('2022-07-01 09:00:00', meta),
        sell('2022-08-01 09:00:00', 12, meta)
      ])
      expect(metrics.mostTradedStock).toEqual({
        positionId: META_ISIN,
        ticker: 'META',
        name: 'Meta Platforms',
        count: 4
      })
    })

    it('breaks a tie with the ticker that sorts first', () => {
      const tesla = { ISIN: 'US88160R1014', Ticker: 'TSLA', Name: 'Tesla' }
      const metrics = metricsOf([
        buy('2025-03-03 09:00:00', tesla),
        buy('2025-03-04 09:00:00', tesla),
        buy('2025-03-05 09:00:00'),
        buy('2025-03-06 09:00:00')
      ])
      expect(metrics.mostTradedStock).toMatchObject({ ticker: 'AAPL', count: 2 })
    })

    it('falls back to the ticker for rows without an ISIN', () => {
      const metrics = metricsOf([buy('2025-03-03 09:00:00', { ISIN: undefined, Ticker: 'VUSA', Name: 'Vanguard S&P 500' })])
      expect(metrics.mostTradedStock).toEqual({
        positionId: 'ticker:VUSA',
        ticker: 'VUSA',
        name: 'Vanguard S&P 500',
        count: 1
      })
    })
  })
})

describe('weekdayActivity', () => {
  it('returns all seven weekdays, Sunday first, with zeroes for quiet days', () => {
    const days = weekdayActivity([])
    expect(days.map((day) => day.name)).toEqual([
      'Sunday',
      'Monday',
      'Tuesday',
      'Wednesday',
      'Thursday',
      'Friday',
      'Saturday'
    ])
    expect(days.map((day) => day.weekday)).toEqual([0, 1, 2, 3, 4, 5, 6])
    expect(days.every((day) => day.count === 0 && day.volume === 0 && day.share === 0)).toBe(true)
  })

  it('splits each weekday into buys, sells and volume', () => {
    // 2025-03-04 and 2025-03-11 are Tuesdays, 2025-03-05 is a Wednesday.
    const days = weekdayActivity(normalize([
      buy('2025-03-04 09:00:00', { 'No. of shares': 3, Total: 300 }),
      sell('2025-03-11 09:00:00', 5, { Total: 105 }),
      buy('2025-03-05 09:00:00', { Total: 50 })
    ]))
    // Two of the three trades fall on a Tuesday, one on a Wednesday.
    expect(days[2]).toEqual({ weekday: 2, name: 'Tuesday', count: 2, buys: 1, sells: 1, volume: 405, share: expect.closeTo(200 / 3, 10) })
    expect(days[3]).toEqual({ weekday: 3, name: 'Wednesday', count: 1, buys: 1, sells: 0, volume: 50, share: expect.closeTo(100 / 3, 10) })
    expect(days[0].share).toBe(0)
  })

  it('gives each weekday its share of all trades, adding up to 100', () => {
    // Monday 3 March 2025 once, Thursday 6 March three times.
    const days = weekdayActivity(normalize([...buysOn('2025-03-03', '2025-03-06'), buy('2025-03-06 10:00:00'), buy('2025-03-06 11:00:00')]))
    expect(days.map((day) => day.share)).toEqual([0, 25, 0, 0, 75, 0, 0])
    expect(days.reduce((sum, day) => sum + day.share, 0)).toBe(100)
  })

  it('counts a trade in another account currency in the share, with no volume', () => {
    const days = weekdayActivity(normalize([
      buy('2025-03-04 09:00:00'),
      buy('2025-03-05 09:00:00', { Total: 90, 'Currency (Total)': 'EUR' })
    ]))
    expect(days[2]).toMatchObject({ count: 1, volume: 100, share: 50 })
    expect(days[3]).toMatchObject({ count: 1, volume: 0, share: 50 })
  })
})

describe('monthlyVolumes', () => {
  it('returns nothing for no trades', () => {
    expect(monthlyVolumes([])).toEqual([])
  })

  it('sums buy and sell volume per month', () => {
    const months = monthlyVolumes(normalize([
      buy('2025-03-03 09:00:00', { 'No. of shares': 3, Total: 300 }),
      buy('2025-03-20 09:00:00', { Total: 50 }),
      sell('2025-03-28 09:00:00', 4, { Total: 104 })
    ]))
    expect(months).toEqual([{ monthKey: '2025-03', buys: 350, sells: 104, total: 454 }])
  })

  it('fills the quiet months between the first and the last trade', () => {
    const months = monthlyVolumes(normalize([
      buy('2024-11-15 09:00:00', { 'No. of shares': 2, Total: 200 }),
      sell('2025-02-10 09:00:00', 10, { Total: 110 })
    ]))
    expect(months).toEqual([
      { monthKey: '2024-11', buys: 200, sells: 0, total: 200 },
      { monthKey: '2024-12', buys: 0, sells: 0, total: 0 },
      { monthKey: '2025-01', buys: 0, sells: 0, total: 0 },
      { monthKey: '2025-02', buys: 0, sells: 110, total: 110 }
    ])
  })
})

describe('longestStreak', () => {
  it('returns null for empty input', () => {
    expect(longestStreak([])).toBeNull()
  })

  it('returns 1 day for a single trade', () => {
    expect(longestStreak(normalize(buysOn('2025-03-03')))).toEqual({
      days: 1,
      startDay: '2025-03-03',
      endDay: '2025-03-03'
    })
  })

  it('finds the longest run of consecutive days', () => {
    const transactions = normalize(buysOn('2025-03-10', '2025-03-11', '2025-03-01', '2025-03-02', '2025-03-03'))
    expect(longestStreak(transactions)).toEqual({ days: 3, startDay: '2025-03-01', endDay: '2025-03-03' })
  })

  it('keeps the earlier of two equally long runs', () => {
    const transactions = normalize(buysOn('2025-03-01', '2025-03-02', '2025-03-10', '2025-03-11'))
    expect(longestStreak(transactions)).toEqual({ days: 2, startDay: '2025-03-01', endDay: '2025-03-02' })
  })

  it('treats several trades on one day as one streak day', () => {
    const transactions = normalize([
      buy('2025-03-01 09:00:00'),
      buy('2025-03-01 15:00:00'),
      buy('2025-03-02 09:00:00')
    ])
    expect(longestStreak(transactions)?.days).toBe(2)
  })

  it('ignores non-trade actions', () => {
    expect(longestStreak(normalize([row('Deposit', '2025-03-01 09:00:00')]))).toBeNull()
  })

  it('runs across a month end and a year end', () => {
    const transactions = normalize(buysOn('2024-12-30', '2024-12-31', '2025-01-01', '2025-01-02'))
    expect(longestStreak(transactions)).toEqual({ days: 4, startDay: '2024-12-30', endDay: '2025-01-02' })
  })

  it('knows the length of February', () => {
    const acrossFebruary = (year: number) => longestStreak(normalize(buysOn(`${year}-02-28`, `${year}-03-01`)))?.days
    expect(acrossFebruary(2025)).toBe(2)
    expect(acrossFebruary(2024)).toBe(1)
  })

  it('is not broken by a daylight-saving change in the viewer timezone', () => {
    // Clocks change on 2025-03-09 in Los Angeles and on 2025-03-30 in Europe.
    const transactions = normalize(buysOn('2025-03-08', '2025-03-09', '2025-03-10', '2025-03-29', '2025-03-30'))
    expect(longestStreak(transactions)).toEqual({ days: 3, startDay: '2025-03-08', endDay: '2025-03-10' })
  })
})

describe('busiestDay', () => {
  it('returns null for empty input', () => {
    expect(busiestDay([])).toBeNull()
  })

  it('returns the day with the most trades', () => {
    const transactions = normalize([
      buy('2025-03-01 09:00:00'),
      buy('2025-03-03 09:00:00'),
      buy('2025-03-03 10:00:00'),
      buy('2025-03-03 11:00:00')
    ])
    expect(busiestDay(transactions)).toEqual({ count: 3, day: '2025-03-03' })
  })

  it('breaks ties by the earliest day, whatever the row order', () => {
    const transactions = normalize(buysOn('2025-03-02', '2025-03-01', '2025-03-05'))
    expect(busiestDay(transactions)).toEqual({ count: 1, day: '2025-03-01' })
  })
})

describe('favoriteDay', () => {
  it('returns null for empty input', () => {
    expect(favoriteDay([])).toBeNull()
  })

  it('returns the weekday that appears most, with its share of trades', () => {
    // 2025-03-04 and 2025-03-11 are Tuesdays, 2025-03-05 is a Wednesday.
    const transactions = normalize(buysOn('2025-03-04', '2025-03-11', '2025-03-05'))
    expect(favoriteDay(transactions)).toEqual({ day: 'Tuesday', percentage: 67 })
  })

  it('breaks ties by the earliest weekday counting from Sunday, not by date', () => {
    // Saturday 1 March, Monday 3 March, then Sunday 9 March: one trade each.
    const transactions = normalize(buysOn('2025-03-01', '2025-03-03', '2025-03-09'))
    expect(favoriteDay(transactions)).toEqual({ day: 'Sunday', percentage: 33 })
  })
})

describe('mostActiveMonth', () => {
  it('returns null for empty input', () => {
    expect(mostActiveMonth([])).toBeNull()
  })

  it('distinguishes the same month in different years', () => {
    const transactions = normalize(buysOn('2024-03-01', '2025-03-01', '2025-03-02'))
    expect(mostActiveMonth(transactions)).toEqual({ monthKey: '2025-03', count: 2 })
  })

  it('breaks ties by the earliest month, whatever the row order', () => {
    const transactions = normalize(buysOn('2025-05-01', '2025-05-02', '2024-11-04', '2024-11-05', '2025-01-06'))
    expect(mostActiveMonth(transactions)).toEqual({ monthKey: '2024-11', count: 2 })
  })
})

describe('tradesPerActiveDay', () => {
  it('returns 0 for empty input', () => {
    expect(tradesPerActiveDay([])).toBe(0)
  })

  it('divides the trades by the days that had any', () => {
    const transactions = normalize([
      buy('2025-03-01 09:00:00'),
      buy('2025-03-01 10:00:00'),
      buy('2025-03-01 11:00:00'),
      buy('2025-03-02 09:00:00')
    ])
    expect(tradesPerActiveDay(transactions)).toBe(2)
  })

  it('rounds to one decimal', () => {
    const threeOnTwoDays = normalize([buy('2025-03-01 09:00:00'), buy('2025-03-01 10:00:00'), buy('2025-03-02 09:00:00')])
    expect(tradesPerActiveDay(threeOnTwoDays)).toBe(1.5)

    const fourOnThreeDays = normalize([...buysOn('2025-03-01', '2025-03-02', '2025-03-03'), buy('2025-03-03 10:00:00')])
    expect(tradesPerActiveDay(fourOnThreeDays)).toBe(1.3)
  })
})

describe('computeTradingStats', () => {
  it('returns null for empty input', () => {
    expect(computeTradingStats([])).toBeNull()
  })

  it('returns null when the file has no trades', () => {
    expect(computeTradingStats(normalize([row('Deposit', '2025-03-01 09:00:00')]))).toBeNull()
  })

  it('fills all five highlights', () => {
    // Tuesday 4 and Wednesday 5 March 2025.
    expect(computeTradingStats(normalize(buysOn('2025-03-04', '2025-03-05')))).toEqual({
      longestStreak: { days: 2, startDay: '2025-03-04', endDay: '2025-03-05' },
      busiestDay: { count: 1, day: '2025-03-04' },
      favoriteDay: { day: 'Tuesday', percentage: 50 },
      mostActiveMonth: { monthKey: '2025-03', count: 2 },
      tradesPerActiveDay: 1
    })
  })

  it('drops trades with a malformed Time', () => {
    const stats = computeTradingStats(normalize([buy('2025-03-01 09:00:00'), buy('not-a-date'), buy('')]))
    expect(stats?.busiestDay?.count).toBe(1)
    expect(stats?.mostActiveMonth?.count).toBe(1)
    expect(stats?.tradesPerActiveDay).toBe(1)
  })
})

describe('UTC calendar days', () => {
  // Late on Tuesday 31 December 2024 and just after midnight on Wednesday 1 January 2025.
  // West of UTC both fall on the 31st in local time; east of UTC+1 both fall on the 1st.
  const lateEvening = buy('2024-12-31 23:30:00', { 'No. of shares': 2, Total: 200 })
  const afterMidnight = sell('2025-01-01 00:15:00', 5, { Total: 105 })
  const transactions = normalize([lateEvening, afterMidnight])

  it('counts a 23:30 trade and a 00:15 trade on their own days', () => {
    expect(busiestDay(transactions)).toEqual({ count: 1, day: '2024-12-31' })
    expect(longestStreak(transactions)).toEqual({ days: 2, startDay: '2024-12-31', endDay: '2025-01-01' })
    expect(tradesPerActiveDay(transactions)).toBe(1)
  })

  it('puts them on their own weekdays', () => {
    const days = weekdayActivity(transactions)
    expect(days[2]).toMatchObject({ name: 'Tuesday', count: 1, buys: 1, sells: 0, volume: 200 })
    expect(days[3]).toMatchObject({ name: 'Wednesday', count: 1, buys: 0, sells: 1, volume: 105 })
    expect(favoriteDay(transactions)).toEqual({ day: 'Tuesday', percentage: 50 })
  })

  it('puts them in their own months and years', () => {
    expect(monthlyVolumes(transactions)).toEqual([
      { monthKey: '2024-12', buys: 200, sells: 0, total: 200 },
      { monthKey: '2025-01', buys: 0, sells: 105, total: 105 }
    ])
    expect(mostActiveMonth(transactions)).toEqual({ monthKey: '2024-12', count: 1 })
    expect(tradingYears(transactions)).toEqual([2025, 2024])
  })

  it('reads a timestamp with an offset as the UTC instant it names', () => {
    const [trade] = normalize([buy('2025-03-03 00:30:00+01:00')])
    expect(busiestDay([trade])).toEqual({ count: 1, day: '2025-03-02' })
    expect(weekdayActivity([trade])[0]).toMatchObject({ name: 'Sunday', count: 1 })
  })
})
