import { describe, expect, it } from 'vitest'
import {
  ACME,
  APPLE,
  GLOBEX,
  NVIDIA,
  buy,
  deposit,
  dividend,
  load,
  position,
  sell,
  shareMovement,
  singleSplitRow,
  splitRows,
  takeover,
  type Row
} from './__fixtures__/csv'
import { MIN_SPLIT_EVIDENCE } from './index'
import { calculateOverview } from './metrics/overview'
import { calculateTradingMetrics, datedActivity, datedTrades } from './metrics/trading'
import {
  detectPartialData,
  getDataNotes,
  getPositionPartialExplanation,
  getShareCountBasis
} from '@/lib/data-notes'

const TESLA = { isin: 'US88160R1014', ticker: 'TSLA', name: 'Tesla', currency: 'USD' } // 5:1 on 2020-08-31, 3:1 on 2022-08-25

describe('shares received without a trade', () => {
  it('counts a stock distribution in the holding and leaves its cost unknown', () => {
    const portfolio = load([
      deposit('2023-01-02 09:00:00', 5000),
      buy('2023-01-03 10:00:00', ACME, 10, 100),
      shareMovement('Stock distribution', '2023-02-01 08:00:00', ACME, 2),
      // Paid on 12 shares: the buys alone show 10.
      dividend('2023-03-01 08:00:00', ACME, 6, { shares: 12 }),
      sell('2023-04-03 10:00:00', ACME, 5, 110, 70)
    ])
    const acme = position(portfolio, ACME.isin)
    expect(acme).toMatchObject({
      shares: 7,
      status: 'holding',
      quality: 'partial',
      partialReason: 'corporate-action',
      costBasis: null,
      costPerShare: null,
      sharesReceived: 2,
      sharesGivenUp: 0,
      // The sale's Result rests on a cost the file does not hold: it is not checked.
      sellsChecked: 0,
      sellsMatched: 0,
      missingShares: 0,
      buyShares: 10,
      sellShares: 5
    })
    // The dividend is covered by the distributed shares: no proof of missing history.
    expect(portfolio.quality.history).toEqual({
      incomplete: false,
      cashChecked: true,
      cashShortfall: null,
      positionsMissingHistory: 0
    })
    expect(portfolio.quality.ignoredActions).toEqual([])
    expect(portfolio.quality.shareMovements).toEqual([{ action: 'Stock distribution', kind: 'received', rowCount: 1 }])
  })

  it('is closed once every share, received or bought, is sold', () => {
    const portfolio = load([
      deposit('2023-01-02 09:00:00', 5000),
      buy('2023-01-03 10:00:00', ACME, 10, 100),
      shareMovement('Spin off', '2023-02-01 08:00:00', ACME, 2),
      sell('2023-04-03 10:00:00', ACME, 12, 110, 320)
    ])
    expect(position(portfolio, ACME.isin)).toMatchObject({
      shares: 0,
      status: 'closed',
      partialReason: 'corporate-action',
      realizedResult: 320
    })
    expect(calculateOverview(portfolio)).toMatchObject({ closedCount: 1, incompleteCount: 0, closedResult: 320 })
  })

  it('explains a transfer in: no shortfall, no missing history, the cash check runs', () => {
    const portfolio = load([
      deposit('2023-01-02 09:00:00', 1000),
      buy('2023-01-03 10:00:00', GLOBEX, 5, 50),
      shareMovement('Transfer in', '2023-01-20 10:00:00', GLOBEX, 10),
      sell('2023-02-03 10:00:00', GLOBEX, 15, 60, 300)
    ])
    const globex = position(portfolio, GLOBEX.isin)
    expect(globex).toMatchObject({ shares: 0, status: 'closed', missingShares: 0, partialReason: 'corporate-action' })
    expect(portfolio.quality.history).toMatchObject({ incomplete: false, cashChecked: true, positionsMissingHistory: 0 })
    expect(detectPartialData(portfolio).isPartialData).toBe(false)
  })

  it('without it the same sale is a shortfall that proves missing history', () => {
    const portfolio = load([
      deposit('2023-01-02 09:00:00', 1000),
      buy('2023-01-03 10:00:00', GLOBEX, 5, 50),
      sell('2023-02-03 10:00:00', GLOBEX, 15, 60, 300)
    ])
    expect(position(portfolio, GLOBEX.isin)).toMatchObject({ partialReason: 'shortfall', status: 'unknown' })
    expect(portfolio.quality.history.positionsMissingHistory).toBe(1)
  })

  it('checks sales again once the received shares are sold out', () => {
    const portfolio = load([
      deposit('2023-01-02 09:00:00', 5000),
      shareMovement('Transfer in', '2023-01-02 10:00:00', ACME, 4),
      sell('2023-01-05 10:00:00', ACME, 4, 100, 80),
      buy('2023-02-01 10:00:00', ACME, 10, 50),
      // Average cost 50 again: 5 × 60 − 5 × 50.
      sell('2023-03-01 10:00:00', ACME, 5, 60, 50)
    ])
    expect(position(portfolio, ACME.isin)).toMatchObject({
      shares: 5,
      sellsChecked: 1,
      sellsMatched: 1,
      partialReason: 'corporate-action'
    })
  })

  it('still reports a shortfall beyond the shares received', () => {
    const portfolio = load([
      deposit('2023-01-02 09:00:00', 5000),
      shareMovement('Transfer in', '2023-01-02 10:00:00', ACME, 4),
      sell('2023-01-05 10:00:00', ACME, 6, 100, 80)
    ])
    expect(position(portfolio, ACME.isin)).toMatchObject({ partialReason: 'shortfall', missingShares: 2 })
    expect(portfolio.quality.history.positionsMissingHistory).toBe(1)
  })

  it('makes a position of its own when nothing of the stock was traded', () => {
    const portfolio = load([deposit('2023-01-02 09:00:00', 100), shareMovement('Spin off', '2023-01-05 08:00:00', GLOBEX, 3)])
    expect(position(portfolio, GLOBEX.isin)).toMatchObject({
      shares: 3,
      status: 'holding',
      partialReason: 'corporate-action',
      buyCount: 0,
      sellCount: 0,
      dateRange: { start: '2023-01-05', end: '2023-01-05' }
    })
  })
})

describe('shares transferred out', () => {
  const rows: Row[] = [
    deposit('2023-01-02 09:00:00', 5000),
    buy('2023-01-03 10:00:00', ACME, 10, 100),
    buy('2023-01-04 10:00:00', ACME, 10, 120),
    shareMovement('Transfer out', '2023-02-01 10:00:00', ACME, 5),
    // Average cost stays 110: 10 × 130 − 10 × 110.
    sell('2023-03-03 10:00:00', ACME, 10, 130, 200)
  ]

  it('leave at average cost and realise nothing; later sales still match', () => {
    const portfolio = load(rows)
    expect(position(portfolio, ACME.isin)).toMatchObject({
      shares: 5,
      costBasis: 550,
      costPerShare: 110,
      quality: 'verified',
      partialReason: null,
      sellsChecked: 1,
      sellsMatched: 1,
      sellCount: 1,
      sellShares: 10,
      realizedResult: 200,
      sharesGivenUp: 5
    })
    expect(portfolio.quality.shareMovements).toEqual([{ action: 'Transfer out', kind: 'transferred-out', rowCount: 1 }])
    expect(portfolio.quality.history.cashChecked).toBe(true)
  })

  it('count in the share count the dashboard explains', () => {
    const portfolio = load(rows)
    expect(getShareCountBasis(position(portfolio, ACME.isin), false)).toBe(
      'Shares bought minus shares sold in this file, minus shares that left without a sale. ' +
        'Its one sale matches the profit Trading 212 reported for it.'
    )
  })

  it('beyond the holding are a shortfall', () => {
    const portfolio = load([buy('2023-01-03 10:00:00', ACME, 2, 100), shareMovement('Transfer out', '2023-02-01 10:00:00', ACME, 5)])
    expect(position(portfolio, ACME.isin)).toMatchObject({ partialReason: 'shortfall', missingShares: 3, status: 'unknown' })
  })
})

describe('takeover paid in shares', () => {
  const rows: Row[] = [
    deposit('2023-01-02 09:00:00', 5000),
    buy('2023-01-03 10:00:00', ACME, 10, 100),
    sell('2023-02-01 10:00:00', ACME, 2, 120, 40),
    takeover('2023-06-01 06:00:00', ACME, 8),
    shareMovement('Custom stock distribution', '2023-06-01 06:00:01', GLOBEX, 4)
  ]

  it('books no loss: the zero-price sale is not a sale', () => {
    const portfolio = load(rows)
    expect(position(portfolio, ACME.isin)).toMatchObject({
      shares: 0,
      status: 'closed',
      quality: 'partial',
      partialReason: 'corporate-action',
      sellCount: 1,
      sellShares: 2,
      sellVolume: 240,
      realizedResult: 40,
      sellsChecked: 1,
      sellsMatched: 1,
      sharesGivenUp: 8
    })
    expect(position(portfolio, GLOBEX.isin)).toMatchObject({ shares: 4, status: 'holding', partialReason: 'corporate-action' })
    expect(calculateOverview(portfolio)).toMatchObject({ sellVolume: 240, realizedPnL: 40 })
    expect(portfolio.quality.history.incomplete).toBe(false)
  })

  it('is not in the trading counts', () => {
    const portfolio = load(rows)
    expect(datedTrades(portfolio.transactions)).toHaveLength(2)
    const metrics = calculateTradingMetrics(datedActivity(portfolio.transactions), portfolio.positions, 'EUR')
    expect(metrics).toMatchObject({ totalTransactions: 2, sellCount: 1, totalSellVolume: 240, realizedPnL: 40, losingTrades: 0 })
  })

  it('is named as a takeover in the data notes', () => {
    const portfolio = load(rows)
    expect(portfolio.quality.shareMovements).toEqual([
      { action: 'Market sell', kind: 'takeover', rowCount: 1 },
      { action: 'Custom stock distribution', kind: 'received', rowCount: 1 }
    ])
    const notes = getDataNotes(portfolio.quality, 'EUR')
    expect(notes).toContain(
      '1 row moved shares in without a trade (Custom stock distribution (1)). ' +
        'The cost of shares received is not in your export, so those stocks show no cost basis.'
    )
    expect(notes).toContain(
      '1 sale at a price of 0 is shares given up in a takeover paid in shares (Market sell (1)). They are not counted ' +
        'as sales, profits or losses, and your export does not link them to the shares received in exchange.'
    )
    expect(getPositionPartialExplanation(position(portfolio, ACME.isin))).toContain('given up in a takeover paid in shares')
    expect(getPositionPartialExplanation(position(portfolio, GLOBEX.isin))).toContain('4 shares arrived without a trade')
    // Nothing a longer history would clear up.
    expect(detectPartialData(portfolio)).toMatchObject({ isPartialData: false, affectedPositionIds: [] })
  })
})

describe('share movements and stock splits', () => {
  it('take no part in split inference, which still works elsewhere in the listing', () => {
    const portfolio = load([
      deposit('2023-01-02 09:00:00', 5000),
      buy('2023-01-03 10:00:00', ACME, 10, 100),
      buy('2023-01-10 10:00:00', ACME, 10, 10),
      // 10:1 between the buys: 110 shares at average 10.
      sell('2023-02-01 10:00:00', ACME, 100, 11, 100),
      shareMovement('Transfer out', '2023-03-01 10:00:00', ACME, 5)
    ])
    expect(position(portfolio, ACME.isin)).toMatchObject({
      shares: 5,
      costBasis: 50,
      quality: 'split-adjusted',
      splits: [{ ratio: '10:1', source: 'inferred', afterDay: '2023-01-03', dayKey: '2023-01-10' }]
    })
  })

  it('a price jump across a share movement is still a suspected split', () => {
    const portfolio = load([
      deposit('2023-01-02 09:00:00', 5000),
      buy('2023-01-03 10:00:00', ACME, 10, 100),
      shareMovement('Transfer in', '2023-01-10 10:00:00', ACME, 5),
      buy('2023-01-20 10:00:00', ACME, 5, 10)
    ])
    expect(portfolio.quality.suspectedSplits).toMatchObject([{ afterDay: '2023-01-03', dayKey: '2023-01-20', suggested: { ratio: '10:1' } }])
    expect(position(portfolio, ACME.isin).partialReason).toBe('jump')
  })

  it('count in the holding an export split pairs', () => {
    const portfolio = load([
      deposit('2024-11-01 09:00:00', 5000),
      buy('2024-11-02 10:00:00', ACME, 4, 200),
      shareMovement('Transfer in', '2024-11-03 10:00:00', ACME, 2),
      ...splitRows('2024-12-02 06:00:00', ACME, 6, 60)
    ])
    expect(position(portfolio, ACME.isin)).toMatchObject({ shares: 60, sharesReceived: 20, partialReason: 'corporate-action' })
  })
})

describe('single Stock split rows', () => {
  it('reads the shares added', () => {
    const portfolio = load([
      deposit('2022-01-02 09:00:00', 5000),
      buy('2022-01-03 10:00:00', ACME, 10, 100),
      // 10 held: 2:1 if 10 were added; "10 after" would be no split at all.
      singleSplitRow('2022-02-01 06:00:00', ACME, 10),
      sell('2022-02-10 10:00:00', ACME, 20, 60, 200)
    ])
    expect(position(portfolio, ACME.isin)).toMatchObject({
      shares: 0,
      quality: 'split-adjusted',
      splits: [{ ratio: '2:1', source: 'export', dayKey: '2022-02-01', afterDay: null }]
    })
    expect(portfolio.quality).toMatchObject({ unpairedSplitRows: 0, ignoredActions: [] })
  })

  it('reads a consolidation from a negative number of shares', () => {
    const portfolio = load([buy('2022-01-03 10:00:00', ACME, 15, 1), singleSplitRow('2022-02-01 06:00:00', ACME, -14)])
    expect(position(portfolio, ACME.isin)).toMatchObject({ shares: 1, costBasis: 15, splits: [{ ratio: '1:15' }] })
  })

  it('reads the holding after when only that gives a clean ratio', () => {
    // 15 held, 1 stated: 1:15 if 1 is the holding after; 16:15 if 1 was added is no split.
    const portfolio = load([buy('2022-01-03 10:00:00', ACME, 15, 1), singleSplitRow('2022-02-01 06:00:00', ACME, 1)])
    expect(position(portfolio, ACME.isin)).toMatchObject({ shares: 1, splits: [{ ratio: '1:15', source: 'export' }] })
  })

  it('settles a row that reads both ways by the sales after it', () => {
    const portfolio = load([
      buy('2022-01-03 10:00:00', ACME, 10, 100),
      // 3:1 (30 after) or 4:1 (30 added). Selling 30 at a profit of 200 fits 3:1 only.
      singleSplitRow('2022-02-01 06:00:00', ACME, 30),
      sell('2022-03-10 10:00:00', ACME, 30, 40, 200)
    ])
    expect(position(portfolio, ACME.isin)).toMatchObject({ shares: 0, splits: [{ ratio: '3:1' }], sellsMatched: 1 })
  })

  it('settles a row that reads both ways by the prices around it', () => {
    const portfolio = load([
      buy('2022-01-31 15:00:00', ACME, 10, 100),
      singleSplitRow('2022-02-01 06:00:00', ACME, 30),
      buy('2022-02-01 15:00:00', ACME, 1, 25)
    ])
    expect(position(portfolio, ACME.isin)).toMatchObject({ shares: 41, splits: [{ ratio: '4:1' }] })
  })

  it('settles a row that reads both ways by the table', () => {
    const portfolio = load([
      buy('2024-05-02 15:00:00', NVIDIA, 2, 900, { rate: 1.08 }),
      // 10:1 (18 added) or 9:1 (18 after): the table lists 10:1 on 2024-06-10.
      singleSplitRow('2024-06-10 07:00:00', NVIDIA, 18)
    ])
    expect(position(portfolio, NVIDIA.isin)).toMatchObject({ shares: 20, splits: [{ ratio: '10:1', source: 'export' }] })
  })

  it('leaves a row that reads both ways and nothing settles unapplied, and says so', () => {
    const portfolio = load([
      buy('2022-01-03 10:00:00', ACME, 10, 100),
      singleSplitRow('2022-02-01 06:00:00', ACME, 30),
      buy('2022-04-01 10:00:00', ACME, 1, 30)
    ])
    expect(position(portfolio, ACME.isin)).toMatchObject({ shares: 11, splits: [] })
    expect(portfolio.quality.unpairedSplitRows).toBe(1)
    expect(getDataNotes(portfolio.quality, 'EUR').some((note) => note.startsWith('1 stock split row could not be used'))).toBe(true)
  })

  it('leaves a row whose evidence disagrees unapplied', () => {
    const portfolio = load([
      buy('2022-01-31 15:00:00', ACME, 10, 100),
      singleSplitRow('2022-02-01 06:00:00', ACME, 30),
      // The price says 4:1, the sale's profit says 3:1 (average cost 1000 / 30).
      sell('2022-02-01 15:00:00', ACME, 30, 25, round2(30 * 25 - 1000))
    ])
    expect(portfolio.quality.unpairedSplitRows).toBe(1)
    // The row is not used; inference, which has rules of its own, recovers the split from the sale.
    expect(position(portfolio, ACME.isin).splits).toMatchObject([{ ratio: '3:1', source: 'inferred' }])
  })

  it('needs a holding before the row and a clean ratio', () => {
    const nothingHeld = load([singleSplitRow('2022-02-01 06:00:00', ACME, 10), buy('2022-03-01 10:00:00', ACME, 1, 10)])
    expect(nothingHeld.quality.unpairedSplitRows).toBe(1)
    const unclean = load([buy('2022-01-03 10:00:00', ACME, 3, 100), singleSplitRow('2022-02-01 06:00:00', ACME, 5)])
    expect(unclean.quality.unpairedSplitRows).toBe(1)
    expect(position(unclean, ACME.isin)).toMatchObject({ shares: 3, splits: [] })
  })

  it('does not shadow the table when it cannot be used', () => {
    const portfolio = load([
      buy('2024-05-02 15:00:00', NVIDIA, 3, 900, { rate: 1.08 }),
      singleSplitRow('2024-06-10 07:00:00', NVIDIA, 5)
    ])
    expect(portfolio.quality.unpairedSplitRows).toBe(1)
    expect(position(portfolio, NVIDIA.isin)).toMatchObject({ shares: 30, splits: [{ ratio: '10:1', source: 'known' }] })
  })

  it('needs enough sales to settle by them', () => {
    // A sale of a few cents fits any ratio: it is no evidence.
    const tiny = 0.01
    const portfolio = load([
      buy('2022-01-03 10:00:00', ACME, 10, tiny),
      singleSplitRow('2022-02-01 06:00:00', ACME, 30),
      sell('2022-03-10 10:00:00', ACME, 30, tiny, round2(30 * tiny - 10 * tiny))
    ])
    expect(10 * tiny).toBeLessThan(MIN_SPLIT_EVIDENCE)
    expect(portfolio.quality.unpairedSplitRows).toBe(1)
  })
})

describe('fractions paid out at the 2020 Apple and Tesla splits', () => {
  it('leave the share count unknown when a fraction was held', () => {
    const portfolio = load([
      deposit('2020-08-01 09:00:00', 5000),
      buy('2020-08-03 15:00:00', APPLE, 2.5, 400, { rate: 1.2 }),
      sell('2020-09-15 15:00:00', APPLE, 8, 120, round2(8 * 100 - (8 * (2.5 * 400)) / 1.2 / 10), { rate: 1.2 })
    ])
    const apple = position(portfolio, APPLE.isin)
    expect(apple).toMatchObject({
      shares: 2,
      status: 'holding',
      quality: 'partial',
      partialReason: 'fraction',
      costBasis: null,
      splits: [{ ratio: '4:1', source: 'known' }]
    })
    expect(portfolio.quality.history.incomplete).toBe(false)
    expect(getPositionPartialExplanation(apple)).toContain('paid out fractions of a share in cash')
    expect(detectPartialData(portfolio).isPartialData).toBe(false)
  })

  it('apply as usual to whole shares', () => {
    const portfolio = load([
      deposit('2020-08-01 09:00:00', 5000),
      buy('2020-08-03 15:00:00', APPLE, 3, 400, { rate: 1.2 }),
      // 12 shares cost 1000 after the split: 8 × 100 − 8 × 1000 / 12.
      sell('2020-09-15 15:00:00', APPLE, 8, 120, round2(8 * 100 - (8 * 1000) / 12), { rate: 1.2 })
    ])
    const apple = position(portfolio, APPLE.isin)
    expect(apple).toMatchObject({ shares: 4, quality: 'split-adjusted', partialReason: null, sellsMatched: 1 })
    expect(apple.costBasis).toBeCloseTo(1000 / 3, 6)
  })

  it('are looked at only where the table says so', () => {
    // Tesla's 2022 split has no flag: a fraction held at it is split as usual.
    const portfolio = load([
      buy('2022-08-01 15:00:00', TESLA, 0.5, 900, { rate: 1.2 }),
      sell('2022-09-01 15:00:00', TESLA, 1.5, 300, round2(1.5 * 250 - 0.5 * 750), { rate: 1.2 })
    ])
    expect(position(portfolio, TESLA.isin)).toMatchObject({ shares: 0, quality: 'split-adjusted', partialReason: null })
  })

  it('give way to sales that prove the missing history', () => {
    const portfolio = load([
      buy('2020-08-03 15:00:00', APPLE, 2.5, 400, { rate: 1.2 }),
      sell('2020-09-15 15:00:00', APPLE, 20, 120, 100, { rate: 1.2 })
    ])
    expect(position(portfolio, APPLE.isin).partialReason).toBe('shortfall')
  })
})

describe('files without share movements', () => {
  const rows: Row[] = [
    deposit('2023-01-02 09:00:00', 5000),
    buy('2023-01-03 10:00:00', ACME, 10, 100),
    buy('2023-02-03 10:00:00', ACME, 10, 120),
    sell('2023-03-03 10:00:00', ACME, 5, 130, 100)
  ]

  it('report none', () => {
    const portfolio = load(rows)
    expect(portfolio.quality.shareMovements).toEqual([])
    expect(position(portfolio, ACME.isin)).toMatchObject({ sharesReceived: 0, sharesGivenUp: 0, quality: 'verified' })
  })

  it('keep their figures when another company has share movements', () => {
    const plain = position(load(rows), ACME.isin)
    const withMovements = position(
      load([
        ...rows,
        shareMovement('Transfer in', '2023-01-10 10:00:00', GLOBEX, 3),
        singleSplitRow('2023-01-11 06:00:00', GLOBEX, 3)
      ]),
      ACME.isin
    )
    expect(withMovements).toEqual(plain)
  })
})

function round2(value: number): number {
  return Math.round(value * 100) / 100
}
