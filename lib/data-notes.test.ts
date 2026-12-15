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
  splitRows
} from '@/lib/portfolio/__fixtures__/csv'
import type { StockSplit, SuspectedSplit } from '@/lib/portfolio'
import {
  describeCapitalReturned,
  describeConflictingDuplicates,
  describeRatio,
  describeSplit,
  describeSplitSource,
  describeSuspectedSplit,
  detectPartialData,
  getDataNotes,
  getPartialDataExplanation,
  getPositionPartialExplanation,
  getShareCountBasis,
  getSplitExplanation,
  getSplitNotice
} from './data-notes'

const TESLA = { isin: 'US88160R1014', ticker: 'TL0', name: 'Tesla' } // 3:1 on 2022-08-25
const NVIDIA = { isin: 'US67066G1040', ticker: 'NVD', name: 'Nvidia' } // 4:1 on 2021-07-20, 10:1 on 2024-06-10

/** A stock split worked out from a sale: 20:1 somewhere between the two buys. */
const INFERRED = [
  buy('2022-01-10 10:00:00', ACME, 1, 2000),
  buy('2022-07-11 10:00:00', ACME, 10, 110), // 30 of today's shares cost 3100
  sell('2022-08-01 10:00:00', ACME, 15, 120, 250) // 1800 − 15 × 103.3333
]
/** A stock split from the built-in list. */
const KNOWN = [buy('2022-03-01 15:00:00', TESLA, 1, 900), buy('2022-09-01 09:00:00', TESLA, 3, 300)]
/** A price 15 times higher after 20 days, with shares held and no sale: a suspected 1:15 consolidation. */
const JUMP = [buy('2024-01-02 10:00:00', ACME, 100, 1), buy('2024-01-22 10:00:00', ACME, 10, 15)]

const CLOSING =
  'Shares and cost basis count only the trades in the file, so a stock you only bought in this period may have earlier purchases too. ' +
  'Upload your full history for exact figures.'
const CANNOT = 'Shares held and cost basis cannot be worked out from it.'
const NO_DEPOSITS =
  'It shows money spent but no deposits at all. Either it does not go back to the start of your account, ' +
  'or it was exported without the Transactions category (deposits and withdrawals), which Trading 212 lets you untick. ' +
  'To be sure, export again with every category ticked. '
/** The data note for a file with trades and no deposits, when the cash raises no doubt (or cannot be checked). */
const NO_DEPOSITS_NOTE =
  'The file has trades but no deposits. It may have been exported without the Transactions category (deposits and withdrawals), ' +
  'which Trading 212 lets you untick. To be sure, export again with every category ticked.'
const CAUSE = 'Either some were bought before the file starts, or a stock split is missing from it.'

describe('partial data', () => {
  it('says nothing about a file that raises no doubt', () => {
    const portfolio = load([deposit('2024-01-01 09:00:00', 100), buy('2024-01-02 10:00:00', ACME, 1, 10)])
    const warning = detectPartialData(portfolio)
    expect(warning).toEqual({
      isPartialData: false,
      startsLate: false,
      noDeposits: false,
      affectedPositionIds: [],
      affectedTickers: [],
      reasons: [],
      dateRange: { start: '2024-01-01', end: '2024-01-02' }
    })
    expect(getPartialDataExplanation(warning)).toBe('')
    expect(getPositionPartialExplanation(position(portfolio, ACME.isin))).toBe('')
  })

  it('names the affected stock and the period covered, in the days of the export', () => {
    const portfolio = load([
      sell('2023-12-31 23:30:00', ACME, 5, 10, 5),
      buy('2024-06-30 00:10:00', GLOBEX, 1, 10)
    ])
    const warning = detectPartialData(portfolio)
    // The sale brings in 50 before the buy spends 10, so the cash itself raises no doubt.
    expect(warning).toMatchObject({
      isPartialData: true,
      startsLate: false,
      affectedPositionIds: [ACME.isin],
      affectedTickers: ['ACME'],
      dateRange: { start: '2023-12-31', end: '2024-06-30' }
    })
    expect(warning.reasons).toEqual([`ACME: This file shows 5 more shares sold than it shows you holding. ${CAUSE} ${CANNOT}`])
    expect(getPartialDataExplanation(warning)).toBe(
      'This data covers Dec 31, 2023 to Jun 30, 2024. ' +
        'For 1 stock the file cannot confirm the share count, so shares held and cost basis are not shown for it. ' +
        CLOSING
    )
  })

  it('speaks of several stocks in the plural', () => {
    const portfolio = load([
      sell('2024-01-02 10:00:00', ACME, 5, 10, 5),
      sell('2024-01-03 10:00:00', GLOBEX, 2, 10, 5),
      buy('2024-01-04 10:00:00', TESLA, 1, 10)
    ])
    const warning = detectPartialData(portfolio)
    expect(warning.affectedTickers.sort()).toEqual(['ACME', 'GLBX'])
    expect(warning.reasons).toHaveLength(2)
    expect(getPartialDataExplanation(warning)).toBe(
      'This data covers Jan 2, 2024 to Jan 4, 2024. ' +
        'For 2 stocks the file cannot confirm the share count, so shares held and cost basis are not shown for them. ' +
        CLOSING
    )
  })

  it('says the file starts late when it spends money it never shows coming in', () => {
    const portfolio = load([buy('2024-01-02 10:00:00', ACME, 1, 10)])
    const warning = detectPartialData(portfolio)
    expect(warning).toEqual({
      isPartialData: true,
      startsLate: true,
      noDeposits: true,
      affectedPositionIds: [],
      affectedTickers: [],
      reasons: [],
      dateRange: { start: '2024-01-02', end: '2024-01-02' }
    })
    // The file has no deposits at all, so it may also have been exported without them.
    expect(getPartialDataExplanation(warning)).toBe(
      'This data covers Jan 2, 2024 to Jan 2, 2024. ' +
        NO_DEPOSITS +
        CLOSING
    )
  })

  it('gives both reasons when the cash and a stock each show it', () => {
    const portfolio = load([
      buy('2024-01-02 10:00:00', GLOBEX, 10, 10), // 100 spent, nothing paid in
      sell('2024-01-03 10:00:00', ACME, 5, 10, 5)
    ])
    const warning = detectPartialData(portfolio)
    expect(warning).toMatchObject({ isPartialData: true, startsLate: true, affectedTickers: ['ACME'] })
    expect(getPartialDataExplanation(warning)).toBe(
      'This data covers Jan 2, 2024 to Jan 3, 2024. ' +
        NO_DEPOSITS +
        'For 1 stock the file cannot confirm the share count, so shares held and cost basis are not shown for it. ' +
        CLOSING
    )
  })

  it('leaves a suspected split to the split review: it says nothing about how far back the file goes', () => {
    const portfolio = load([deposit('2024-01-01 09:00:00', 1000), ...JUMP])
    expect(position(portfolio, ACME.isin)).toMatchObject({ quality: 'partial', partialReason: 'jump' })
    const warning = detectPartialData(portfolio)
    expect(warning).toMatchObject({ isPartialData: false, startsLate: false, affectedPositionIds: [], affectedTickers: [], reasons: [] })
    expect(getPartialDataExplanation(warning)).toBe('')
  })
})

describe('why a position is partial', () => {
  const explain = (rows: Parameters<typeof load>[0], id = ACME.isin) => {
    const found = position(load(rows), id)
    return { reason: found.partialReason, text: getPositionPartialExplanation(found) }
  }

  it('more shares sold than held', () => {
    expect(explain([buy('2024-01-02 10:00:00', ACME, 2, 10), sell('2024-01-03 10:00:00', ACME, 2.5, 10, 1)])).toEqual({
      reason: 'shortfall',
      text: `This file shows 0.5 more shares sold than it shows you holding. ${CAUSE} ${CANNOT}`
    })
  })

  it('a sale whose profit does not fit the purchases', () => {
    // 10 bought at 10: selling 5 at 12 makes 10, not 40.
    expect(explain([buy('2024-01-02 10:00:00', ACME, 10, 10), sell('2024-02-01 10:00:00', ACME, 5, 12, 40)])).toEqual({
      reason: 'mismatch',
      text:
        'The profit Trading 212 reported on your sales does not match the purchases in this file. ' +
        `Either earlier purchases are missing from it, or a stock split is. ${CANNOT}`
    })
  })

  it('a dividend paid on more shares than held', () => {
    expect(explain([buy('2024-01-02 10:00:00', ACME, 4, 10), dividend('2024-03-01 09:00:00', ACME, 5, { shares: 10 })])).toEqual({
      reason: 'dividend',
      text: `A dividend was paid on 6 more shares than this file shows you holding at the time. ${CAUSE} ${CANNOT}`
    })
  })

  it('a price change that may be a split, with the days of the two trades', () => {
    expect(explain(JUMP)).toEqual({
      reason: 'jump',
      text:
        'The price of this stock changed several times over between Jan 2, 2024 and Jan 22, 2024. ' +
        'That can be a stock split or consolidation the file does not record, or just a large price move: no sale in the file settles it. ' +
        'Shares held and cost basis are not shown until you confirm which it was.'
    })
  })

  it('a price change that may be a split, when the days are not known', () => {
    const found = { ...position(load(JUMP), ACME.isin), priceJump: null }
    expect(getPositionPartialExplanation(found)).toBe(
      'The price of this stock changed several times over between two of your trades. ' +
        'That can be a stock split or consolidation the file does not record, or just a large price move: no sale in the file settles it. ' +
        'Shares held and cost basis are not shown until you confirm which it was.'
    )
  })

  it('trades in another account currency', () => {
    const rows = [
      buy('2024-01-02 10:00:00', ACME, 1, 10),
      buy('2024-01-03 10:00:00', ACME, 1, 10),
      buy('2024-01-05 10:00:00', GLOBEX, 1, 80, { account: 'GBP' })
    ]
    expect(explain(rows, GLOBEX.isin)).toEqual({
      reason: 'currency',
      text: 'Some trades of this stock are in another account currency and are left out, so its figures are incomplete.'
    })
  })

  it('dividends without any trade', () => {
    expect(explain([dividend('2024-03-01 09:00:00', ACME, 8.5)])).toEqual({
      reason: 'untraded',
      text: 'This file holds dividends for this stock but none of its trades, so the shares were bought before it starts.'
    })
  })
})

describe('describeSplit', () => {
  const split = (overrides: Partial<StockSplit>): StockSplit => ({
    dayKey: '2022-06-06',
    afterDay: null,
    factor: 20,
    ratio: '20:1',
    source: 'known',
    ...overrides
  })

  it('gives the day of a split that has one', () => {
    expect(describeSplit(split({}))).toBe('20:1 on Jun 6, 2022')
    expect(describeSplit(split({ source: 'export', ratio: '3:2', factor: 1.5, dayKey: '2023-02-08' }))).toBe('3:2 on Feb 8, 2023')
  })

  it('gives the two trades a split lies between when only they date it', () => {
    expect(describeSplit(split({ source: 'inferred', afterDay: '2022-01-10', dayKey: '2022-07-11' }))).toBe(
      '20:1 between Jan 10, 2022 and Jul 11, 2022'
    )
    expect(describeSplit(split({ source: 'confirmed', ratio: '1:15', factor: 1 / 15, afterDay: '2021-05-04', dayKey: '2021-05-27' }))).toBe(
      '1:15 between May 4, 2021 and May 27, 2021'
    )
  })

  it('gives one day when both trades are on it', () => {
    expect(describeSplit(split({ source: 'inferred', afterDay: '2022-07-11', dayKey: '2022-07-11' }))).toBe('20:1 on Jul 11, 2022')
  })

  it('describes the splits the engine applies', () => {
    expect(position(load(KNOWN), TESLA.isin).splits.map(describeSplit)).toEqual(['3:1 on Aug 25, 2022'])
    expect(position(load(INFERRED), ACME.isin).splits.map(describeSplit)).toEqual(['20:1 between Jan 10, 2022 and Jul 11, 2022'])
  })
})

describe('describeSplitSource', () => {
  it('labels each source', () => {
    expect(describeSplitSource('export')).toBe('Recorded in your export')
    expect(describeSplitSource('known')).toBe("From Vizvest's list of known splits")
    expect(describeSplitSource('inferred')).toBe('Worked out from the profit Trading 212 reported on your sales')
    expect(describeSplitSource('confirmed')).toBe('Confirmed by you')
  })
})

describe('describeRatio', () => {
  it('says what one share became in a split', () => {
    expect(describeRatio(20, '20:1')).toBe('A 20:1 split: each share became 20.')
    expect(describeRatio(3, '3:1')).toBe('A 3:1 split: each share became 3.')
  })

  it('names both counts when the old one is not 1', () => {
    expect(describeRatio(1.5, '3:2')).toBe('A 3:2 split: every 2 shares became 3.')
  })

  it('calls fewer shares a consolidation', () => {
    expect(describeRatio(1 / 15, '1:15')).toBe('A 1:15 consolidation: every 15 shares became 1.')
    expect(describeRatio(0.125, '1:8')).toBe('A 1:8 consolidation: every 8 shares became 1.')
    expect(describeRatio(2 / 3, '2:3')).toBe('A 2:3 consolidation: every 3 shares became 2.')
  })

  it('describes the ratios the engine suggests', () => {
    const { suggested } = load(JUMP).quality.suspectedSplits[0]
    expect(describeRatio(suggested.factor, suggested.ratio)).toBe('A 1:15 consolidation: every 15 shares became 1.')
  })
})

describe('describeSuspectedSplit', () => {
  const suspected = (overrides: Partial<SuspectedSplit>): SuspectedSplit => ({
    id: 'test',
    positionId: ACME.isin,
    ticker: 'ACME',
    name: 'Acme Corp',
    currency: 'USD',
    afterDay: '2021-05-04',
    dayKey: '2021-05-27',
    priceBefore: 0.51,
    priceAfter: 7.61,
    times: 7.61 / 0.51,
    suggested: { factor: 1 / 15, ratio: '1:15' },
    candidates: [{ factor: 1 / 15, ratio: '1:15' }],
    ...overrides
  })
  const fall = (times: number) => describeSuspectedSplit(suspected({ priceBefore: times, priceAfter: 1, times }))

  it('says how many times as much the price became', () => {
    // 7.61 ÷ 0.51 = 14.9
    expect(describeSuspectedSplit(suspected({}))).toBe(
      'The price went from $0.51 on May 4, 2021 to $7.61 on May 27, 2021, about 15 times as much.'
    )
  })

  it('says what part of it was left after a fall', () => {
    expect(describeSuspectedSplit(suspected({ currency: 'EUR', priceBefore: 150, priceAfter: 10, times: 15 }))).toBe(
      'The price went from €150.00 on May 4, 2021 to €10.00 on May 27, 2021, about a 15th of it.'
    )
  })

  it('writes a half, a third and a quarter in words', () => {
    expect(fall(2)).toBe('The price went from $2.00 on May 4, 2021 to $1.00 on May 27, 2021, about a half of it.')
    expect(fall(3)).toContain('about a third of it.')
    expect(fall(4)).toContain('about a quarter of it.')
    expect(fall(4.3)).toContain('about a quarter of it.')
  })

  it.each([
    [5, '5th'],
    [10, '10th'],
    [11, '11th'],
    [12, '12th'],
    [13, '13th'],
    [20, '20th'],
    [21, '21st'],
    [22, '22nd'],
    [23, '23rd'],
    [24, '24th'],
    [50, '50th'],
    [100, '100th'],
    [101, '101st'],
    [111, '111th'],
    [1000, '1,000th']
  ])('writes a fall to one part in %s as "a %s of it"', (times, ordinal) => {
    expect(fall(times)).toContain(`about a ${ordinal} of it.`)
  })

  it('rounds the change to a whole number', () => {
    expect(describeSuspectedSplit(suspected({ priceBefore: 1, priceAfter: 4.4, times: 4.4 }))).toContain('about 4 times as much.')
    expect(describeSuspectedSplit(suspected({ priceBefore: 1, priceAfter: 1250, times: 1250 }))).toContain('about 1,250 times as much.')
    expect(fall(14.6)).toContain('about a 15th of it.')
  })

  it('describes what the engine suspects, in the currency the stock is priced in', () => {
    const [rise] = load(JUMP).quality.suspectedSplits
    expect(describeSuspectedSplit(rise)).toBe(
      'The price went from €1.00 on Jan 2, 2024 to €15.00 on Jan 22, 2024, about 15 times as much.'
    )
    const usd = { ...ACME, currency: 'USD' }
    const [drop] = load([
      buy('2024-01-02 10:00:00', usd, 10, 16.5, { rate: 1.1 }),
      buy('2024-01-22 10:00:00', usd, 100, 1.1, { rate: 1.1 })
    ]).quality.suspectedSplits
    expect(describeSuspectedSplit(drop)).toBe(
      'The price went from $16.50 on Jan 2, 2024 to $1.10 on Jan 22, 2024, about a 15th of it.'
    )
  })
})

describe('getSplitExplanation', () => {
  const NOT_RECORDED_ONE = ' Your export does not record it: it comes from '
  const NOT_RECORDED_MANY = ' Your export does not record all of them: they come from '

  it('is empty for a position without a split', () => {
    expect(getSplitExplanation(position(load([buy('2024-01-02 10:00:00', ACME, 1, 10)]), ACME.isin))).toBe('')
  })

  it('needs no note for a split the export records', () => {
    const portfolio = load([buy('2025-01-02 10:00:00', ACME, 100, 1), ...splitRows('2025-01-15 07:00:00', ACME, 100, 10)])
    expect(getSplitExplanation(position(portfolio, ACME.isin))).toBe('Shares are restated for a stock split: 1:10 on Jan 15, 2025.')
  })

  it('says a split comes from the built-in list', () => {
    expect(getSplitExplanation(position(load(KNOWN), TESLA.isin))).toBe(
      `Shares are restated for a stock split: 3:1 on Aug 25, 2022.${NOT_RECORDED_ONE}Vizvest's list of known splits.`
    )
  })

  it('says a split was worked out from the sales', () => {
    expect(getSplitExplanation(position(load(INFERRED), ACME.isin))).toBe(
      'Shares are restated for a stock split: 20:1 between Jan 10, 2022 and Jul 11, 2022.' +
        `${NOT_RECORDED_ONE}the profit Trading 212 reported on your sales, which match once applied.`
    )
  })

  it('says a split was confirmed by the user', () => {
    const { id, suggested } = load(JUMP).quality.suspectedSplits[0]
    const confirmed = loadWith(JUMP, { answers: [{ id, factor: suggested.factor }], switchedOff: [] })
    expect(getSplitExplanation(position(confirmed, ACME.isin))).toBe(
      `Shares are restated for a stock split: 1:15 between Jan 2, 2024 and Jan 22, 2024.${NOT_RECORDED_ONE}your own confirmation.`
    )
  })

  it('speaks of several splits in the plural', () => {
    const portfolio = load([buy('2021-01-05 15:00:00', NVIDIA, 1, 400), buy('2024-07-01 15:00:00', NVIDIA, 10, 10)])
    expect(getSplitExplanation(position(portfolio, NVIDIA.isin))).toBe(
      'Shares are restated for stock splits: 4:1 on Jul 20, 2021, 10:1 on Jun 10, 2024.' +
        `${NOT_RECORDED_MANY}Vizvest's list of known splits.`
    )
  })

  it('names every origin once when the splits come from several', () => {
    const base = position(load(KNOWN), TESLA.isin)
    const known: StockSplit = { dayKey: '2020-08-31', afterDay: null, factor: 5, ratio: '5:1', source: 'known' }
    const again: StockSplit = { dayKey: '2022-08-25', afterDay: null, factor: 3, ratio: '3:1', source: 'known' }
    const inferred: StockSplit = { dayKey: '2023-07-11', afterDay: '2023-01-10', factor: 2, ratio: '2:1', source: 'inferred' }
    const confirmed: StockSplit = { dayKey: '2024-01-22', afterDay: '2024-01-02', factor: 0.1, ratio: '1:10', source: 'confirmed' }
    const exported: StockSplit = { dayKey: '2025-01-15', afterDay: null, factor: 4, ratio: '4:1', source: 'export' }

    expect(getSplitExplanation({ ...base, splits: [known, again, inferred, confirmed, exported] })).toBe(
      'Shares are restated for stock splits: 5:1 on Aug 31, 2020, 3:1 on Aug 25, 2022, ' +
        '2:1 between Jan 10, 2023 and Jul 11, 2023, 1:10 between Jan 2, 2024 and Jan 22, 2024, 4:1 on Jan 15, 2025.' +
        `${NOT_RECORDED_MANY}Vizvest's list of known splits, ` +
        'and from the profit Trading 212 reported on your sales, which match once applied, and from your own confirmation.'
    )
    expect(getSplitExplanation({ ...base, splits: [known, exported] })).toBe(
      `Shares are restated for stock splits: 5:1 on Aug 31, 2020, 4:1 on Jan 15, 2025.${NOT_RECORDED_MANY}Vizvest's list of known splits.`
    )
    expect(getSplitExplanation({ ...base, splits: [again, exported].map((split) => ({ ...split, source: 'export' as const })) })).toBe(
      'Shares are restated for stock splits: 3:1 on Aug 25, 2022, 4:1 on Jan 15, 2025.'
    )
  })
})

describe('getShareCountBasis', () => {
  const COUNTED = 'Shares bought minus shares sold in this file'
  const NO_SALE = ' The file holds no sale of this stock to check the count against.'
  const CAVEAT = ' The file does not go back to the start of your account, so you may hold more than this.'
  const bought = buy('2024-01-02 10:00:00', ACME, 10, 10)
  // Each sells 2 at 12 from an average cost of 10: 24 − 20 = 4.
  const matching = (day: string) => sell(`${day} 10:00:00`, ACME, 2, 12, 4)

  it('says when no sale checks the count', () => {
    const acme = position(load([bought]), ACME.isin)
    expect(acme).toMatchObject({ sellsChecked: 0, sellsMatched: 0 })
    expect(getShareCountBasis(acme, false)).toBe(`${COUNTED}.${NO_SALE}`)
  })

  it('says when one sale matches', () => {
    const acme = position(load([bought, matching('2024-02-01')]), ACME.isin)
    expect(getShareCountBasis(acme, false)).toBe(`${COUNTED}. Its one sale matches the profit Trading 212 reported for it.`)
  })

  it('says when all of several sales match', () => {
    const acme = position(load([bought, matching('2024-02-01'), matching('2024-02-02'), matching('2024-02-05')]), ACME.isin)
    expect(acme).toMatchObject({ sellsChecked: 3, sellsMatched: 3 })
    expect(getShareCountBasis(acme, false)).toBe(`${COUNTED}. All 3 of its sales match the profit Trading 212 reported for them.`)
  })

  it('says how many match when not all do', () => {
    const acme = position(
      load([bought, matching('2024-02-01'), matching('2024-02-02'), sell('2024-02-05 10:00:00', ACME, 2, 12, 20)]),
      ACME.isin
    )
    expect(acme).toMatchObject({ sellsChecked: 3, sellsMatched: 2, partialReason: 'mismatch' })
    expect(getShareCountBasis(acme, false)).toBe(`${COUNTED}. 2 of its 3 sales match the profit Trading 212 reported for them.`)
  })

  it('does not count a sale whose Result the export leaves empty', () => {
    const acme = position(load([bought, sell('2024-02-01 10:00:00', ACME, 2, 12, '')]), ACME.isin)
    expect(acme).toMatchObject({ sellCount: 1, sellsChecked: 0 })
    expect(getShareCountBasis(acme, false)).toBe(`${COUNTED}.${NO_SALE}`)
  })

  it('mentions the restatement for stock splits', () => {
    expect(getShareCountBasis(position(load(KNOWN), TESLA.isin), false)).toBe(`${COUNTED}, restated for stock splits.${NO_SALE}`)
    expect(getShareCountBasis(position(load(INFERRED), ACME.isin), false)).toBe(
      `${COUNTED}, restated for stock splits. Its one sale matches the profit Trading 212 reported for it.`
    )
  })

  it('adds that more may be held when the file starts late', () => {
    const acme = position(load([bought, matching('2024-02-01')]), ACME.isin)
    expect(getShareCountBasis(acme, true)).toBe(
      `${COUNTED}. Its one sale matches the profit Trading 212 reported for it.${CAVEAT}`
    )
    expect(getShareCountBasis(position(load([bought]), ACME.isin), true)).toBe(`${COUNTED}.${NO_SALE}${CAVEAT}`)
  })
})

describe('getSplitNotice', () => {
  it('has nothing to say when the export records every split, or there is none', () => {
    expect(getSplitNotice(load([buy('2024-01-02 10:00:00', ACME, 1, 10)]).quality)).toBeNull()
    const exported = load([buy('2025-01-02 10:00:00', ACME, 100, 1), ...splitRows('2025-01-15 07:00:00', ACME, 100, 10)])
    expect(exported.quality.appliedSplits).toHaveLength(1)
    expect(getSplitNotice(exported.quality)).toBeNull()
  })

  it('asks for an answer first', () => {
    // The Tesla split is applied without being in the file too, but the question comes first.
    expect(getSplitNotice(load([...JUMP, ...KNOWN]).quality)).toEqual({
      needsAnswer: true,
      lead: '1 possible stock split needs your confirmation.',
      detail:
        'A large price change can look like a split. Until you say which it was, shares held and cost basis of that stock are not shown.'
    })
  })

  it('asks about several', () => {
    const second = [buy('2024-03-01 10:00:00', GLOBEX, 10, 80), buy('2024-03-11 10:00:00', GLOBEX, 10, 8)]
    expect(getSplitNotice(load([...JUMP, ...second]).quality)).toEqual({
      needsAnswer: true,
      lead: '2 possible stock splits need your confirmation.',
      detail:
        'A large price change can look like a split. Until you say which it was, shares held and cost basis of those stocks are not shown.'
    })
  })

  it('points at splits applied without being in the file', () => {
    expect(getSplitNotice(load(KNOWN).quality)).toEqual({
      needsAnswer: false,
      lead: '1 stock split was applied that your export does not record.',
      detail: 'Check that they are right. You can switch off any that did not happen.'
    })
    expect(getSplitNotice(load([...KNOWN, ...INFERRED]).quality)).toMatchObject({
      needsAnswer: false,
      lead: '2 stock splits were applied that your export does not record.'
    })
  })

  it('has nothing more to say once the user has answered', () => {
    const { id, suggested } = load(JUMP).quality.suspectedSplits[0]
    expect(getSplitNotice(loadWith(JUMP, { answers: [{ id, factor: suggested.factor }], switchedOff: [] }).quality)).toBeNull()
    expect(getSplitNotice(loadWith(JUMP, { answers: [{ id, factor: null }], switchedOff: [] }).quality)).toBeNull()
  })
})

describe('getDataNotes', () => {
  it('has nothing to say about a clean file', () => {
    const clean = load([buy('2024-01-02 10:00:00', ACME, 1, 10)])
    expect(getDataNotes(clean.quality, clean.baseCurrency)).toEqual([])
  })

  it('lists everything left out or worked out', () => {
    const portfolio = load([
      ...INFERRED,
      buy('2022-08-02 10:00:00', GLOBEX, 1, 80, { account: 'GBP' }),
      cash('Card debit', '2022-08-03 10:00:00', -3)
    ])
    expect(getDataNotes(portfolio.quality, portfolio.baseCurrency)).toEqual([
      '1 row is in another account currency (GBP) and left out of every figure. Your export holds no exact rate between EUR and other account currencies.',
      "1 stock split your export does not record is applied, so shares are in today's units: ACME 20:1 between Jan 10, 2022 and Jul 11, 2022.",
      '1 row is of a type the dashboard does not use: Card debit (1).',
      NO_DEPOSITS_NOTE
    ])
  })

  it('lists the splits the export does not record, oldest first, and not the ones it does', () => {
    const portfolio = load([
      ...KNOWN,
      ...INFERRED,
      buy('2025-01-02 10:00:00', GLOBEX, 100, 1),
      ...splitRows('2025-01-15 07:00:00', GLOBEX, 100, 10)
    ])
    expect(portfolio.quality.appliedSplits.map((split) => split.source)).toEqual(['inferred', 'known', 'export'])
    expect(getDataNotes(portfolio.quality, portfolio.baseCurrency)).toEqual([
      "2 stock splits your export does not record are applied, so shares are in today's units: " +
        'ACME 20:1 between Jan 10, 2022 and Jul 11, 2022, TL0 3:1 on Aug 25, 2022.'
    ])
  })

  it('lists a split the user confirmed', () => {
    const { id, suggested } = load(JUMP).quality.suspectedSplits[0]
    const portfolio = loadWith(JUMP, { answers: [{ id, factor: suggested.factor }], switchedOff: [] })
    expect(getDataNotes(portfolio.quality, portfolio.baseCurrency)).toEqual([
      "1 stock split your export does not record is applied, so shares are in today's units: ACME 1:15 between Jan 2, 2024 and Jan 22, 2024."
    ])
  })

  it('counts split rows it could not use', () => {
    const USE = 'could not be used: the matching row is in an export you did not upload, or the row states no ratio. ' +
      'Upload the export for the neighbouring period to include the split.'
    const one = load([buy('2024-01-02 10:00:00', ACME, 2, 300), splitRow('Stock split open', '2024-06-10 07:00:00', ACME, 6)])
    expect(getDataNotes(one.quality, one.baseCurrency)).toEqual([`1 stock split row ${USE}`])

    const two = load([
      buy('2024-01-02 10:00:00', ACME, 2, 300),
      splitRow('Stock split open', '2024-06-10 07:00:00', ACME, 6),
      buy('2024-01-03 10:00:00', GLOBEX, 2, 300),
      splitRow('Stock split close', '2024-08-12 07:00:00', GLOBEX, 2)
    ])
    expect(getDataNotes(two.quality, two.baseCurrency)).toEqual([`2 stock split rows ${USE}`])
  })

  it('says when tax or a fee is in a currency the export cannot convert', () => {
    const portfolio = load([
      buy('2024-01-03 10:00:00', ACME, 10, 10, { extra: { 'Finra fee': 0.02, 'Currency (Finra fee)': 'USD' } }),
      dividend('2024-03-01 09:00:00', ACME, 7.65, { perShare: 0.85, currency: 'USD', tax: 1, taxCurrency: 'GBP' })
    ])
    expect(getDataNotes(portfolio.quality, portfolio.baseCurrency)).toEqual([
      'Withholding tax on 1 dividend is in a currency this export cannot convert, and is not included in the tax total.',
      '1 row has a fee in another currency, which is not included in the fee total.'
    ])
  })

  it('counts rows and names each currency and row type', () => {
    const portfolio = load([
      buy('2024-01-02 10:00:00', ACME, 1, 10),
      buy('2024-01-03 10:00:00', ACME, 1, 10),
      buy('2024-01-04 10:00:00', ACME, 1, 10),
      buy('2024-01-05 10:00:00', GLOBEX, 1, 80, { account: 'GBP' }),
      buy('2024-01-06 10:00:00', GLOBEX, 1, 80, { account: 'GBP' }),
      cash('Card debit', '2024-01-07 10:00:00', -3),
      cash('Card debit', '2024-01-08 10:00:00', -4)
    ])
    expect(getDataNotes(portfolio.quality, portfolio.baseCurrency)).toEqual([
      '2 rows are in another account currency (GBP) and left out of every figure. Your export holds no exact rate between EUR and other account currencies.',
      '2 rows are of a type the dashboard does not use: Card debit (2).',
      NO_DEPOSITS_NOTE
    ])
  })
})

describe('notes on dividend income', () => {
  it('says capital paid back as a dividend is not counted as income', () => {
    const portfolio = load([
      deposit('2024-01-01 09:00:00', 1000),
      buy('2024-01-02 10:00:00', ACME, 10, 10),
      dividend('2024-03-01 09:00:00', ACME, 20, { action: 'Dividend (Return of capital)' }),
      dividend('2024-04-01 09:00:00', ACME, 5, { action: 'Dividend (Demerger)' })
    ])
    expect(getDataNotes(portfolio.quality, portfolio.baseCurrency)).toEqual([
      '2 dividend rows pay back capital (return of capital, demerger or liquidation). ' +
        'They are counted as cash received, not as dividend income.'
    ])
    expect(describeCapitalReturned(25, 'EUR')).toBe(
      '€25.00 paid back as capital (return of capital, demerger or liquidation) is cash received, not income, and is not included.'
    )
    expect(describeCapitalReturned(0, 'EUR')).toBe('')
  })

  it('warns that Tax exempted can be a repayment of capital, only when such rows exist', () => {
    const rows = [deposit('2024-01-01 09:00:00', 1000), buy('2024-01-02 10:00:00', ACME, 10, 10)]
    expect(getDataNotes(load(rows).quality, 'EUR')).toEqual([])
    const portfolio = load([...rows, dividend('2024-03-01 09:00:00', ACME, 6, { action: 'Dividend (Tax exempted)' })])
    expect(getDataNotes(portfolio.quality, portfolio.baseCurrency)).toEqual([
      '1 dividend is labelled Tax exempted and counted as income. Trading 212 uses that label both for ordinary dividends ' +
        'and for repayments of share premium, which pay back capital; the export does not say which.'
    ])
  })
})

describe('describeConflictingDuplicates', () => {
  it('says nothing without conflicts', () => {
    expect(describeConflictingDuplicates([])).toBe('')
  })

  it('names the copy kept, why copies can differ, and what to do', () => {
    expect(describeConflictingDuplicates([{ id: 'B1', fileNames: ['2023.csv', '2024.csv'], fields: ['total', 'fees'] }])).toBe(
      '1 transaction is in more than one file with different details (ID B1: total, fees). ' +
        'The copy from the file uploaded first is kept (2023.csv). ' +
        'Trading 212 sometimes restates a transaction after the fact, for example to correct a fee, so the other copy may be the right one. ' +
        'To be sure, export the period the files share again and upload it in place of the older files.'
    )
  })

  it('lists the first few', () => {
    const conflicts = ['A', 'B', 'C', 'D', 'E'].map((id) => ({ id, fileNames: ['a.csv', 'b.csv'], fields: ['total'] }))
    expect(describeConflictingDuplicates(conflicts)).toContain(
      '5 transactions are in more than one file with different details (ID A: total; ID B: total; ID C: total, and 2 more). ' +
        'The copy from the file uploaded first is kept (a.csv).'
    )
  })
})

describe('exports made without a category', () => {
  it('keeps the plain wording when the file has deposits but too few', () => {
    const warning = detectPartialData(load([deposit('2024-01-01 09:00:00', 5), buy('2024-01-02 10:00:00', ACME, 1, 10)]))
    expect(warning).toMatchObject({ startsLate: true, noDeposits: false })
    expect(getPartialDataExplanation(warning)).toContain(
      'It does not go back to the start of your account: it shows more money spent than paid in.'
    )
  })

  it('says a file with no deposits may have been exported without them, without claiming it starts late', () => {
    const warning = detectPartialData(load([buy('2024-01-02 10:00:00', ACME, 1, 10)]))
    const text = getPartialDataExplanation(warning)
    expect(text).toContain('no deposits at all')
    expect(text).toContain('Either it does not go back to the start of your account, or it was exported without the Transactions category')
    expect(text).not.toContain('It does not go back to the start of your account:')
  })

  it('notes a file with trades and no deposits even when the cash cannot be checked', () => {
    const portfolio = load([buy('2024-01-02 10:00:00', ACME, 1, 10), cash('Card debit', '2024-01-03 10:00:00', -3)])
    expect(portfolio.quality.history.cashChecked).toBe(false)
    expect(getDataNotes(portfolio.quality, portfolio.baseCurrency)).toContain(NO_DEPOSITS_NOTE)
  })

  it('says nothing about deposits in a file without trades', () => {
    const portfolio = load([dividend('2024-03-01 09:00:00', ACME, 1)])
    expect(detectPartialData(portfolio).noDeposits).toBe(false)
    expect(getDataNotes(portfolio.quality, portfolio.baseCurrency).join(' ')).not.toContain('deposits')
  })

  const GENTLE =
    'The file has no dividends and no interest, though it shows shares held for over a year. ' +
    'That can be right, but if you expected some, it may have been exported without those categories. ' +
    'To be sure, export again with every category ticked.'

  it('mentions gently that dividends and interest may have been left out of a long holding', () => {
    const held = [deposit('2022-01-01 09:00:00', 1000), buy('2022-01-10 10:00:00', ACME, 10, 10)]
    const year = load([...held, buy('2023-01-10 10:00:00', GLOBEX, 1, 10)])
    expect(getDataNotes(year.quality, year.baseCurrency)).toEqual([GENTLE])

    const shorter = load([...held, buy('2023-01-08 10:00:00', GLOBEX, 1, 10)])
    expect(getDataNotes(shorter.quality, shorter.baseCurrency)).toEqual([])
    const withInterest = load([...held, cash('Interest on cash', '2023-01-10 10:00:00', 0.1)])
    expect(getDataNotes(withInterest.quality, withInterest.baseCurrency)).toEqual([])
    const withDividend = load([...held, dividend('2023-01-10 10:00:00', ACME, 1)])
    expect(getDataNotes(withDividend.quality, withDividend.baseCurrency)).toEqual([])
  })
})
