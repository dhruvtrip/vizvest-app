import { fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ACME, buy, csv, deposit, type Row } from '@/lib/portfolio/__fixtures__/csv'
import { parseTrading212Csv } from '@/lib/portfolio/parse'
import { isSwitchable, useDashboardStore } from '@/stores/useDashboardStore'
import { SplitReviewDialog } from './split-review-dialog'
import { SplitReviewToast } from './split-review-toast'

vi.mock('posthog-js', () => ({ default: { capture: vi.fn() } }))

const TESLA = { isin: 'US88160R1014', ticker: 'TSLA', name: 'Tesla' }

/**
 * Acme: 100 shares at 1.00, then 10 at 15.00 nineteen days later and no sale.
 * The price is 15 times higher, which is either a 1:15 consolidation or a
 * very good month. Tesla: bought either side of its 3:1 split of 25 Aug 2022.
 */
const ROWS: Row[] = [
  deposit('2021-01-04 09:00:00', 10_000),
  buy('2021-02-01 10:00:00', ACME, 100, 1),
  buy('2021-02-20 10:00:00', ACME, 10, 15),
  buy('2022-08-01 10:00:00', TESLA, 3, 900),
  buy('2022-09-01 10:00:00', TESLA, 1, 300)
]

function upload(rows: Row[] = ROWS) {
  const parsed = parseTrading212Csv(csv(rows))
  expect(parsed.errors).toEqual([])
  useDashboardStore.getState().handleDataParsed(parsed.transactions, { fileName: 'test.csv', rowCount: rows.length })
}

const state = () => useDashboardStore.getState()
const position = (id: string) => state().portfolio!.positions.find((candidate) => candidate.id === id)!
const quality = () => state().portfolio!.quality

beforeEach(() => {
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
  )
  state().resetStore()
})

describe('split decisions in the store', () => {
  it('holds a suspected split back until it is answered', () => {
    upload()
    expect(quality().suspectedSplits).toHaveLength(1)
    const [suspected] = quality().suspectedSplits
    expect(suspected).toMatchObject({ ticker: 'ACME', afterDay: '2021-02-01', dayKey: '2021-02-20', priceBefore: 1, priceAfter: 15 })
    expect(suspected.suggested.ratio).toBe('1:15')
    expect(position(ACME.isin)).toMatchObject({ quality: 'partial', partialReason: 'jump', costBasis: null, splits: [] })
    // Not a doubt about how far back the file goes, so the partial-data banner stays away.
    expect(state().partialDataWarning?.isPartialData).toBe(false)
  })

  it('applies the split the user confirms and can take the answer back', () => {
    upload()
    const [suspected] = quality().suspectedSplits
    state().answerSuspectedSplit(suspected, suspected.suggested.factor)

    expect(quality().suspectedSplits).toEqual([])
    const confirmed = position(ACME.isin)
    // 100 old shares become 100 ÷ 15, plus the 10 bought after.
    expect(confirmed.shares).toBeCloseTo(100 / 15 + 10, 9)
    expect(confirmed.costBasis).toBeCloseTo(250, 9)
    expect(confirmed.quality).toBe('split-adjusted')
    expect(confirmed.splits).toMatchObject([{ ratio: '1:15', source: 'confirmed', afterDay: '2021-02-01', dayKey: '2021-02-20' }])
    expect(state().answeredSplits).toHaveLength(1)

    state().undoSplitAnswer(suspected.id)
    expect(quality().suspectedSplits).toHaveLength(1)
    expect(position(ACME.isin).partialReason).toBe('jump')
    expect(state().answeredSplits).toEqual([])
  })

  it('leaves the shares as traded when the user says it was a price move', () => {
    upload()
    const [suspected] = quality().suspectedSplits
    state().answerSuspectedSplit(suspected, null)

    expect(quality().suspectedSplits).toEqual([])
    expect(position(ACME.isin)).toMatchObject({ shares: 110, costBasis: 250, quality: 'verified', splits: [] })
    expect(state().answeredSplits).toMatchObject([{ factor: null }])
  })

  it('replaces an earlier answer to the same suspected split', () => {
    upload()
    const [suspected] = quality().suspectedSplits
    state().answerSuspectedSplit(suspected, null)
    state().answerSuspectedSplit(suspected, 1 / 10)
    expect(state().answeredSplits).toHaveLength(1)
    expect(position(ACME.isin).shares).toBeCloseTo(100 / 10 + 10, 9)
    expect(position(ACME.isin).splits).toMatchObject([{ ratio: '1:10', source: 'confirmed' }])
  })

  it('switches a listed split off and on again', () => {
    upload()
    expect(position(TESLA.isin).shares).toBeCloseTo(3 * 3 + 1, 9)
    const [split] = quality().appliedSplits.filter(isSwitchable)
    expect(split).toMatchObject({ ticker: 'TSLA', ratio: '3:1', source: 'known', dayKey: '2022-08-25' })

    state().switchOffSplit(split)
    expect(position(TESLA.isin)).toMatchObject({ shares: 4, splits: [] })
    expect(quality().appliedSplits).toEqual([])
    expect(state().switchedOffSplits).toHaveLength(1)

    state().restoreSplit(split)
    expect(position(TESLA.isin).shares).toBeCloseTo(10, 9)
    expect(state().switchedOffSplits).toEqual([])
  })

  it('keeps the base currency and forgets every answer on a new upload', () => {
    upload()
    const [suspected] = quality().suspectedSplits
    state().answerSuspectedSplit(suspected, null)
    expect(state().portfolio!.baseCurrency).toBe('EUR')

    upload()
    expect(state().answeredSplits).toEqual([])
    expect(quality().suspectedSplits).toHaveLength(1)
  })
})

describe('SplitReviewToast', () => {
  it('asks for confirmation of a suspected split and opens the review', () => {
    upload()
    render(<SplitReviewToast />)
    const toast = screen.getByRole('status')
    expect(toast.textContent).toContain('1 possible stock split needs your confirmation.')

    fireEvent.click(within(toast).getByRole('button', { name: 'Review splits' }))
    expect(state().isSplitReviewOpen).toBe(true)
  })

  it('reports splits applied without a row in the file once nothing waits for an answer', () => {
    upload()
    state().answerSuspectedSplit(quality().suspectedSplits[0], null)
    render(<SplitReviewToast />)
    expect(screen.getByRole('status').textContent).toContain('1 stock split was applied that your export does not record.')
  })

  it('stays away when the file needs no split, and after it is dismissed', () => {
    upload([deposit('2021-01-04 09:00:00', 1000), buy('2021-02-01 10:00:00', ACME, 100, 1)])
    const { unmount } = render(<SplitReviewToast />)
    expect(screen.queryByRole('status')).toBeNull()
    unmount()

    upload()
    state().dismissSplitToast()
    render(<SplitReviewToast />)
    expect(screen.queryByRole('status')).toBeNull()
  })
})

describe('SplitReviewDialog', () => {
  it('lists what waits and what was applied, and records the answers', () => {
    upload()
    state().setSplitReviewOpen(true)
    render(<SplitReviewDialog />)
    const dialog = screen.getByRole('dialog', { name: 'Stock splits' })

    expect(dialog.textContent).toContain('The price went from €1.00 on Feb 1, 2021 to €15.00 on Feb 20, 2021, about 15 times as much.')
    expect(dialog.textContent).toContain("From Vizvest's list of known splits")

    fireEvent.click(within(dialog).getByRole('button', { name: 'Yes, a 1:15 split' }))
    expect(position(ACME.isin).splits).toMatchObject([{ ratio: '1:15', source: 'confirmed' }])
    expect(dialog.textContent).toContain('Split confirmed: 1:15')

    fireEvent.click(within(dialog).getByRole('button', { name: 'Change' }))
    fireEvent.click(within(dialog).getByRole('button', { name: 'No, a price move' }))
    expect(position(ACME.isin)).toMatchObject({ shares: 110, quality: 'verified' })
    expect(dialog.textContent).toContain('Not a split')

    fireEvent.click(within(dialog).getByRole('button', { name: /^Not a split: stop applying 3:1 to TSLA/ }))
    expect(position(TESLA.isin).shares).toBe(4)
    fireEvent.click(within(dialog).getByRole('button', { name: 'Apply again' }))
    expect(position(TESLA.isin).shares).toBeCloseTo(10, 9)
  })

  it('applies the ratio the user picks instead of the closest one', () => {
    upload()
    state().setSplitReviewOpen(true)
    render(<SplitReviewDialog />)
    const dialog = screen.getByRole('dialog', { name: 'Stock splits' })

    fireEvent.change(within(dialog).getByLabelText('If it was a split, its ratio'), { target: { value: '1:10' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Yes, a 1:10 split' }))
    expect(position(ACME.isin).splits).toMatchObject([{ ratio: '1:10', source: 'confirmed' }])
  })

  it('keeps the toast away once the review is closed with nothing left to answer', () => {
    upload()
    state().setSplitReviewOpen(true)
    state().setSplitReviewOpen(false)
    // One split still waits: the toast comes back.
    expect(state().isSplitToastDismissed).toBe(false)

    state().answerSuspectedSplit(quality().suspectedSplits[0], null)
    state().setSplitReviewOpen(true)
    state().setSplitReviewOpen(false)
    expect(state().isSplitToastDismissed).toBe(true)
  })
})
