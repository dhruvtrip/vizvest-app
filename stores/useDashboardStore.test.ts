import { beforeEach, describe, expect, it } from 'vitest'
import type { Trading212Transaction } from '@/types/trading212'
import { useDashboardStore } from './useDashboardStore'

const BUY: Trading212Transaction = {
  Action: 'Market buy',
  Time: '2024-01-01T00:00:00',
  ISIN: 'US0378331005',
  Ticker: 'AAPL',
  'No. of shares': 1,
  'Price / share': 100,
  'Currency (Price / share)': 'USD',
  Total: 100,
  'Currency (Total)': 'USD'
}

/** Money paid in before the buy: without it the file spends cash it never shows coming in. */
const DEPOSIT: Trading212Transaction = {
  Action: 'Deposit',
  Time: '2023-12-29T09:00:00',
  Total: 500,
  'Currency (Total)': 'USD'
}

describe('useDashboardStore', () => {
  beforeEach(() => {
    useDashboardStore.getState().resetStore()
  })

  it('has correct initial state', () => {
    const state = useDashboardStore.getState()
    expect(state.rawTransactions).toEqual([])
    expect(state.normalizedTransactions).toEqual([])
    expect(state.baseCurrency).toBe('USD')
    expect(state.selectedPositionId).toBeNull()
    expect(state.uploadInfo).toBeNull()
    expect(state.showUpload).toBe(true)
    expect(state.isAlertDismissed).toBe(false)
    expect(state.currentView).toBe('portfolio')
    expect(state.showDividendsDashboard).toBe(false)
    expect(state.showTradingActivityDashboard).toBe(false)
  })

  it('updates the selected position', () => {
    useDashboardStore.getState().setSelectedPositionId('US0378331005')
    expect(useDashboardStore.getState().selectedPositionId).toBe('US0378331005')
    useDashboardStore.getState().setSelectedPositionId(null)
    expect(useDashboardStore.getState().selectedPositionId).toBeNull()
  })

  it('dismisses alert', () => {
    useDashboardStore.getState().dismissAlert()
    expect(useDashboardStore.getState().isAlertDismissed).toBe(true)
  })

  it('navigates and updates view state', () => {
    useDashboardStore.getState().navigate('dividends')
    const state = useDashboardStore.getState()
    expect(state.currentView).toBe('dividends')
    expect(state.showDividendsDashboard).toBe(true)
    expect(state.showTradingActivityDashboard).toBe(false)
    expect(state.selectedPositionId).toBeNull()

    useDashboardStore.getState().navigate('activity')
    const state2 = useDashboardStore.getState()
    expect(state2.currentView).toBe('activity')
    expect(state2.showTradingActivityDashboard).toBe(true)
  })

  it('uploadAnother resets data and shows upload', () => {
    useDashboardStore.getState().setSelectedPositionId('US0378331005')
    useDashboardStore.getState().uploadAnother()
    const state = useDashboardStore.getState()
    expect(state.showUpload).toBe(true)
    expect(state.rawTransactions).toEqual([])
    expect(state.normalizedTransactions).toEqual([])
    expect(state.uploadInfo).toBeNull()
    expect(state.selectedPositionId).toBeNull()
    expect(state.isAlertDismissed).toBe(false)
  })

  it('handleDataParsed stores the rows and builds the portfolio', () => {
    useDashboardStore.getState().handleDataParsed([DEPOSIT, BUY], { fileName: 'test.csv', rowCount: 2 })
    const state = useDashboardStore.getState()
    expect(state.rawTransactions).toEqual([DEPOSIT, BUY])
    expect(state.uploadInfo).toEqual({ fileName: 'test.csv', rowCount: 2 })
    expect(state.showUpload).toBe(false)
    expect(state.selectedPositionId).toBeNull()
    expect(state.isAlertDismissed).toBe(false)
    expect(state.isNormalizing).toBe(false)
    expect(state.baseCurrency).toBe('USD')
    expect(state.portfolio?.positions.map((position) => position.id)).toEqual(['US0378331005'])
    expect(state.normalizedTransactions).toBe(state.portfolio?.transactions)
    expect(state.normalizedTransactions.find((transaction) => transaction.kind === 'buy')).toMatchObject({
      totalInBaseCurrency: 100
    })
    expect(state.partialDataWarning).toMatchObject({ isPartialData: false, startsLate: false })
  })

  it('says the file starts late when it buys with money it never shows coming in', () => {
    useDashboardStore.getState().handleDataParsed([BUY], { fileName: 'test.csv', rowCount: 1 })
    const warning = useDashboardStore.getState().partialDataWarning
    expect(warning).toMatchObject({ isPartialData: true, startsLate: true, affectedPositionIds: [] })
  })

  it('flags positions whose history is missing from the file', () => {
    const sell: Trading212Transaction = { ...BUY, Action: 'Market sell', Result: 10, 'Currency (Result)': 'USD' }
    useDashboardStore.getState().handleDataParsed([sell], { fileName: 'test.csv', rowCount: 1 })
    const warning = useDashboardStore.getState().partialDataWarning
    expect(warning?.isPartialData).toBe(true)
    expect(warning?.affectedPositionIds).toEqual(['US0378331005'])
    expect(warning?.affectedTickers).toEqual(['AAPL'])
  })

  it('merges several files, removing rows that appear in both', () => {
    const first = { ...BUY, ID: 'a' }
    const second = { ...BUY, ID: 'b', Time: '2024-02-01T00:00:00' }
    useDashboardStore.getState().handleMultipleFilesParsed([
      { fileName: 'one.csv', data: [first] },
      { fileName: 'two.csv', data: [first, second] }
    ])
    const state = useDashboardStore.getState()
    expect(state.rawTransactions).toHaveLength(2)
    expect(state.mergeBanner).toEqual({ fileCount: 2, duplicatesRemoved: 1, totalRows: 2, conflictingDuplicates: [] })
    expect(state.portfolio?.positions[0].shares).toBe(2)
  })

  it('asks which currency to keep when files disagree, then leaves the other rows out', () => {
    const eur = { ...BUY, ID: 'e', Total: 90, 'Currency (Total)': 'EUR' }
    useDashboardStore.getState().handleMultipleFilesParsed([
      { fileName: 'usd.csv', data: [{ ...BUY, ID: 'u' }] },
      { fileName: 'eur.csv', data: [eur] }
    ])
    const pending = useDashboardStore.getState().pendingMerge
    expect(pending?.uniqueBaseCurrencies).toEqual(['USD', 'EUR'])
    expect(useDashboardStore.getState().portfolio).toBeNull()

    useDashboardStore.getState().commitMerge(pending!, 'EUR')
    const state = useDashboardStore.getState()
    expect(state.baseCurrency).toBe('EUR')
    expect(state.portfolio?.quality.excludedCurrencies).toEqual([{ currency: 'USD', rowCount: 1 }])
    expect(state.portfolio?.positions[0].partialReason).toBe('currency')
  })

  it('setMobileSidebarOpen updates mobile sidebar state', () => {
    useDashboardStore.getState().setMobileSidebarOpen(true)
    expect(useDashboardStore.getState().isMobileSidebarOpen).toBe(true)
    useDashboardStore.getState().setMobileSidebarOpen(false)
    expect(useDashboardStore.getState().isMobileSidebarOpen).toBe(false)
  })

  it('backToOverview resets to portfolio view', () => {
    useDashboardStore.getState().navigate('dividends')
    useDashboardStore.getState().setSelectedPositionId('US0378331005')
    useDashboardStore.getState().backToOverview()
    const state = useDashboardStore.getState()
    expect(state.selectedPositionId).toBeNull()
    expect(state.showDividendsDashboard).toBe(false)
    expect(state.showTradingActivityDashboard).toBe(false)
    expect(state.currentView).toBe('portfolio')
  })

  it('resetStore restores initial state', () => {
    useDashboardStore.getState().setSelectedPositionId('US0378331005')
    useDashboardStore.getState().navigate('dividends')
    useDashboardStore.getState().resetStore()
    const state = useDashboardStore.getState()
    expect(state.selectedPositionId).toBeNull()
    expect(state.currentView).toBe('portfolio')
    expect(state.showDividendsDashboard).toBe(false)
  })
})

describe('useDashboardStore: files that disagree', () => {
  beforeEach(() => {
    useDashboardStore.getState().resetStore()
  })

  it('keeps the first copy and passes the disagreement to the merge banner', () => {
    useDashboardStore.getState().handleMultipleFilesParsed([
      { fileName: 'one.csv', data: [DEPOSIT, { ...BUY, ID: 'a' }] },
      { fileName: 'two.csv', data: [{ ...BUY, ID: 'a', Total: 101 }] }
    ])
    const state = useDashboardStore.getState()
    expect(state.rawTransactions.find((row) => row.ID === 'a')?.Total).toBe(100)
    expect(state.mergeBanner?.conflictingDuplicates).toEqual([{ id: 'a', fileNames: ['one.csv', 'two.csv'], fields: ['total'] }])
  })
})
