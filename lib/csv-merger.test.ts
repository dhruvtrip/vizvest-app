import { describe, it, expect } from 'vitest'
import { dedupeKey, mergeAndDedupe } from './csv-merger'
import { buildPortfolio } from '@/lib/portfolio'
import { ACME, buy, csv, dividend, sell, splitRow, type Row } from '@/lib/portfolio/__fixtures__/csv'
import { parseTrading212Csv } from '@/lib/portfolio/parse'
import type { Trading212Transaction } from '@/types/trading212'

function makeTx(overrides: Partial<Trading212Transaction> = {}): Trading212Transaction {
  return {
    Action: 'Market buy',
    Time: '2024-01-15 10:00:00',
    Ticker: 'AAPL',
    'No. of shares': 10,
    'Price / share': 150,
    Total: 1500,
    'Currency (Total)': 'USD',
    ...overrides
  }
}

describe('dedupeKey', () => {
  it('uses the T212 ID when present', () => {
    const tx = makeTx({ ID: 'abc-123' })
    expect(dedupeKey(tx)).toBe('id:abc-123')
  })

  it('falls back to a composite key when ID is missing', () => {
    const tx = makeTx()
    expect(dedupeKey(tx)).toBe(
      'composite:2024-01-15T10:00:00|Market buy|AAPL|10|1500|USD'
    )
  })

  it('gives the same key however the export writes the time', () => {
    const plain = makeTx({ Time: '2024-09-08 01:01:57' })
    const withOffset = makeTx({ Time: '2024-09-08 01:01:57+00:00' })
    const normalised = makeTx({ Time: '2024-09-08T01:01:57' })
    expect(dedupeKey(withOffset)).toBe(dedupeKey(plain))
    expect(dedupeKey(normalised)).toBe(dedupeKey(plain))
  })

  it('treats whitespace-only IDs as missing', () => {
    const tx = makeTx({ ID: '   ' })
    expect(dedupeKey(tx).startsWith('composite:')).toBe(true)
  })

  it('ignores spaces around an ID', () => {
    expect(dedupeKey(makeTx({ ID: ' abc-123 ' }))).toBe('id:abc-123')
  })

  it('identifies an ID-less dividend by its kind, not by its label', () => {
    const payment = { Time: '2024-03-01 09:00:00', 'No. of shares': 10, 'Price / share': 0.85, Total: 8.5 }
    const ordinary = makeTx({ ...payment, Action: 'Dividend (Ordinary)' })
    const plain = makeTx({ ...payment, Action: 'Dividend (Dividend)' })
    expect(dedupeKey(ordinary)).toBe('composite:2024-03-01T09:00:00|dividend|AAPL|10|8.5|USD')
    expect(dedupeKey(plain)).toBe(dedupeKey(ordinary))
    expect(dedupeKey(makeTx({ ...payment, Action: 'Dividend (Dividends paid by us corporations)' }))).toBe(dedupeKey(ordinary))
  })

  it('still tells two dividend payments apart by time, stock, shares and amount', () => {
    const payment = makeTx({ Action: 'Dividend (Dividend)', Time: '2024-03-01 09:00:00', Total: 8.5 })
    const keys = [
      payment,
      makeTx({ ...payment, Time: '2024-03-01 09:00:01' }),
      makeTx({ ...payment, Ticker: 'MSFT' }),
      makeTx({ ...payment, 'No. of shares': 11 }),
      makeTx({ ...payment, Total: 8.51 }),
      makeTx({ ...payment, 'Currency (Total)': 'EUR' })
    ].map(dedupeKey)
    expect(new Set(keys).size).toBe(6)
  })

  it('does not confuse a dividend with another kind of row that has the same figures', () => {
    const shared = { Time: '2024-03-01 09:00:00', Total: 8.5 }
    expect(dedupeKey(makeTx({ ...shared, Action: 'Interest on cash' }))).not.toBe(
      dedupeKey(makeTx({ ...shared, Action: 'Dividend (Dividend)' }))
    )
    // Other kinds keep the label as written.
    expect(dedupeKey(makeTx({ ...shared, Action: 'Limit buy' }))).not.toBe(dedupeKey(makeTx({ ...shared, Action: 'Market buy' })))
  })

  it('uses the ID of a dividend that has one', () => {
    expect(dedupeKey(makeTx({ Action: 'Dividend (Ordinary)', ID: 'div-1' }))).toBe('id:div-1')
  })

  it('keeps the two halves of a stock split apart when they share an ID', () => {
    const close = makeTx({ Action: 'Stock split close', ID: 'split-1' })
    const open = makeTx({ Action: 'Stock split open', ID: 'split-1' })
    expect(dedupeKey(close)).toBe('id:split-1|split-close')
    expect(dedupeKey(open)).toBe('id:split-1|split-open')
  })

  it('keeps the two halves of a stock split apart without an ID too', () => {
    const half = { Time: '2024-06-10 07:00:00', 'No. of shares': 2, Total: undefined }
    expect(dedupeKey(makeTx({ ...half, Action: 'Stock split close' }))).not.toBe(dedupeKey(makeTx({ ...half, Action: 'Stock split open' })))
  })
})

describe('mergeAndDedupe', () => {
  it('removes rows that share a T212 ID across files', () => {
    const shared = makeTx({ ID: 'same-id' })
    const result = mergeAndDedupe([
      { fileName: 'a.csv', data: [shared, makeTx({ ID: 'a1' })] },
      { fileName: 'b.csv', data: [shared, makeTx({ ID: 'b1' })] }
    ])
    expect(result.merged.length).toBe(3)
    expect(result.duplicatesRemoved).toBe(1)
    expect(result.totalRowsBeforeDedupe).toBe(4)
  })

  it('dedupes via composite key when IDs are absent', () => {
    const a = makeTx()
    const b = makeTx()
    const different = makeTx({ 'No. of shares': 12 })
    const result = mergeAndDedupe([
      { fileName: 'a.csv', data: [a] },
      { fileName: 'b.csv', data: [b, different] }
    ])
    expect(result.merged.length).toBe(2)
    expect(result.duplicatesRemoved).toBe(1)
  })

  it('keeps identical ID-less rows inside one file: they are separate transactions', () => {
    const result = mergeAndDedupe([{ fileName: 'a.csv', data: [makeTx(), makeTx()] }])
    expect(result.merged).toHaveLength(2)
    expect(result.duplicatesRemoved).toBe(0)
  })

  it('keeps as many identical ID-less rows as the file that has the most', () => {
    const result = mergeAndDedupe([
      { fileName: 'a.csv', data: [makeTx(), makeTx()] },
      { fileName: 'b.csv', data: [makeTx(), makeTx(), makeTx()] },
      { fileName: 'c.csv', data: [makeTx()] }
    ])
    expect(result.merged).toHaveLength(3)
    expect(result.duplicatesRemoved).toBe(3)
    expect(result.totalRowsBeforeDedupe).toBe(6)
  })

  it('keeps a row with an ID once even when one file repeats it', () => {
    const row = makeTx({ ID: 'dup' })
    const result = mergeAndDedupe([{ fileName: 'a.csv', data: [row, row] }])
    expect(result.merged).toEqual([row])
    expect(result.duplicatesRemoved).toBe(1)
  })

  it('keeps one dividend payment once when two exports label it differently', () => {
    const payment = { Time: '2024-03-01 09:00:00', 'No. of shares': 10, 'Price / share': 0.85, Total: 8.5 }
    const ordinary = makeTx({ ...payment, Action: 'Dividend (Ordinary)' })
    const plain = makeTx({ ...payment, Action: 'Dividend (Dividend)', Time: '2024-03-01 09:00:00+00:00' })
    const result = mergeAndDedupe([
      { fileName: 'a.csv', data: [ordinary] },
      { fileName: 'b.csv', data: [plain] }
    ])
    expect(result.merged).toEqual([ordinary])
    expect(result.duplicatesRemoved).toBe(1)
  })

  it('keeps two different dividend payments, whatever their labels', () => {
    const march = makeTx({ Action: 'Dividend (Ordinary)', Time: '2024-03-01 09:00:00', Total: 8.5 })
    const june = makeTx({ Action: 'Dividend (Dividend)', Time: '2024-06-01 09:00:00', Total: 8.5 })
    const larger = makeTx({ Action: 'Dividend (Dividend)', Time: '2024-03-01 09:00:00', Total: 9 })
    const result = mergeAndDedupe([
      { fileName: 'a.csv', data: [march] },
      { fileName: 'b.csv', data: [june, larger] }
    ])
    expect(result.merged).toEqual([march, june, larger])
    expect(result.duplicatesRemoved).toBe(0)
  })

  it('keeps two equal ID-less dividends of one file even when another file labels them differently', () => {
    const payment = { Time: '2024-03-01 09:00:00', Total: 8.5 }
    const ordinary = makeTx({ ...payment, Action: 'Dividend (Ordinary)' })
    const plain = makeTx({ ...payment, Action: 'Dividend (Dividend)' })
    const result = mergeAndDedupe([
      { fileName: 'a.csv', data: [ordinary, ordinary] },
      { fileName: 'b.csv', data: [plain, plain] }
    ])
    expect(result.merged).toHaveLength(2)
    expect(result.duplicatesRemoved).toBe(2)
  })

  it('keeps both halves of a stock split that share an ID, each once across files', () => {
    const close = makeTx({ Action: 'Stock split close', Time: '2024-06-10 07:00:00', ID: 'split-1', 'No. of shares': 2, Total: undefined })
    const open = makeTx({ Action: 'Stock split open', Time: '2024-06-10 07:00:00', ID: 'split-1', 'No. of shares': 6, Total: undefined })
    const oneFile = mergeAndDedupe([{ fileName: 'a.csv', data: [close, open] }])
    expect(oneFile.merged).toEqual([close, open])
    expect(oneFile.duplicatesRemoved).toBe(0)

    const twoFiles = mergeAndDedupe([
      { fileName: 'a.csv', data: [close, open] },
      { fileName: 'b.csv', data: [open, close, makeTx({ ID: 'later' })] }
    ])
    expect(twoFiles.merged.map((row) => row.Action)).toEqual(['Stock split close', 'Stock split open', 'Market buy'])
    expect(twoFiles.duplicatesRemoved).toBe(2)
  })

  it('applies a split once when two overlapping exports both hold its rows', () => {
    const parse = (rows: Row[]) => {
      const parsed = parseTrading212Csv(csv(rows))
      expect(parsed.errors).toEqual([])
      return parsed.transactions
    }
    const bought = buy('2024-01-02 10:00:00', ACME, 2, 300)
    const halves = [
      { ...splitRow('Stock split close', '2024-06-10 07:00:00', ACME, 2), ID: 'EOF-SPLIT' },
      { ...splitRow('Stock split open', '2024-06-10 07:00:00', ACME, 6), ID: 'EOF-SPLIT' }
    ]
    const payout = dividend('2024-06-20 09:00:00', ACME, 3, { shares: 6 })
    // 6 shares cost 600 after the 3:1 split: 330 − 3 × 100 = 30.
    const sold = sell('2024-07-01 10:00:00', ACME, 3, 110, 30)

    const { merged, duplicatesRemoved } = mergeAndDedupe([
      { fileName: 'first-half.csv', data: parse([bought, ...halves, payout]) },
      { fileName: 'june-on.csv', data: parse([...halves, { ...payout, Action: 'Dividend (Ordinary)' }, sold]) }
    ])
    expect(duplicatesRemoved).toBe(3)
    expect(merged.map((row) => row.Action)).toEqual([
      'Market buy',
      'Stock split close',
      'Stock split open',
      'Dividend (Dividend)',
      'Market sell'
    ])

    const portfolio = buildPortfolio(merged)
    const [acme] = portfolio.positions
    expect(acme.splits).toEqual([{ dayKey: '2024-06-10', afterDay: null, factor: 3, ratio: '3:1', source: 'export' }])
    expect(acme).toMatchObject({ shares: 3, costBasis: 300, dividendsNet: 3, dividendCount: 1, quality: 'split-adjusted' })
    expect(portfolio.quality.unpairedSplitRows).toBe(0)
  })

  it('keeps rows in file order, first file first', () => {
    const result = mergeAndDedupe([
      { fileName: 'a.csv', data: [makeTx({ ID: '2' }), makeTx({ ID: '1' })] },
      { fileName: 'b.csv', data: [makeTx({ ID: '3' }), makeTx({ ID: '1' })] }
    ])
    expect(result.merged.map((row) => row.ID)).toEqual(['2', '1', '3'])
  })

  it('returns a single-file input untouched', () => {
    const tx1 = makeTx({ ID: '1' })
    const tx2 = makeTx({ ID: '2' })
    const result = mergeAndDedupe([
      { fileName: 'only.csv', data: [tx1, tx2] }
    ])
    expect(result.merged).toEqual([tx1, tx2])
    expect(result.duplicatesRemoved).toBe(0)
    expect(result.fileCount).toBe(1)
  })

  it('flags a base-currency conflict in uniqueBaseCurrencies', () => {
    const result = mergeAndDedupe([
      {
        fileName: 'eur.csv',
        data: [makeTx({ 'Currency (Total)': 'EUR' })]
      },
      {
        fileName: 'usd.csv',
        data: [makeTx({ ID: 'x', 'Currency (Total)': 'USD' })]
      }
    ])
    expect(result.uniqueBaseCurrencies.sort()).toEqual(['EUR', 'USD'])
    expect(result.perFileBaseCurrencies).toHaveLength(2)
  })

  it('reports a single base currency when all files agree', () => {
    const result = mergeAndDedupe([
      { fileName: 'a.csv', data: [makeTx({ ID: '1' })] },
      { fileName: 'b.csv', data: [makeTx({ ID: '2' })] }
    ])
    expect(result.uniqueBaseCurrencies).toEqual(['USD'])
  })
})

describe('mergeAndDedupe: copies that disagree', () => {
  const parse = (rows: Row[]) => parseTrading212Csv(csv(rows)).transactions
  const fee = (amount: number) => ({ extra: { 'Finra fee': amount, 'Currency (Finra fee)': 'EUR' } })

  it('keeps the first copy and reports what the other one changes', () => {
    const kept = { ...buy('2024-01-03 10:00:00', ACME, 10, 10, fee(0.02)), ID: 'B1' }
    const restated = { ...buy('2024-01-03 10:00:00', ACME, 10, 10, fee(0.01)), ID: 'B1' }
    const result = mergeAndDedupe([
      { fileName: 'old.csv', data: parse([kept]) },
      { fileName: 'new.csv', data: parse([restated]) }
    ])
    expect(result.merged).toHaveLength(1)
    expect(result.merged[0].Total).toBe(100.02)
    expect(result.duplicatesRemoved).toBe(1)
    expect(result.conflictingDuplicates).toEqual([{ id: 'B1', fileNames: ['old.csv', 'new.csv'], fields: ['total', 'fees'] }])
  })

  it.each([
    ['action', { Action: 'Limit buy' }, ['action']],
    ['time', { Time: '2024-01-03 10:00:01' }, ['time']],
    ['shares', { 'No. of shares': 11 }, ['shares']],
    ['price', { 'Price / share': 10.5 }, ['price']],
    ['result', { Result: 1, 'Currency (Result)': 'EUR' }, ['result', 'currency']],
    ['currency', { 'Currency (Total)': 'GBP' }, ['currency']],
    ['withholding tax', { 'Withholding tax': 0.5, 'Currency (Withholding tax)': 'EUR' }, ['currency', 'withholding tax']]
  ])('notices a different %s', (_field, change, fields) => {
    const result = mergeAndDedupe([
      { fileName: 'a.csv', data: [makeTx({ ID: 'X' })] },
      { fileName: 'b.csv', data: [makeTx({ ID: 'X', ...change })] }
    ])
    expect(result.conflictingDuplicates.map((conflict) => conflict.fields)).toEqual([fields])
  })

  it('reports nothing for copies that agree, however the export writes them', () => {
    const result = mergeAndDedupe([
      { fileName: 'a.csv', data: [makeTx({ ID: 'X', Time: '2024-01-15 10:00:00' })] },
      { fileName: 'b.csv', data: [makeTx({ ID: 'X', Time: '2024-01-15T10:00:00+00:00', Action: 'market buy' })] }
    ])
    expect(result.conflictingDuplicates).toEqual([])
  })

  it('compares a dividend by how it counts, not by its label', () => {
    const relabelled = mergeAndDedupe([
      { fileName: 'a.csv', data: parse([{ ...dividend('2024-03-01 09:00:00', ACME, 4, { action: 'Dividend (Ordinary)' }), ID: 'V' }]) },
      { fileName: 'b.csv', data: parse([{ ...dividend('2024-03-01 09:00:00', ACME, 4, { action: 'Dividend (Dividend)' }), ID: 'V' }]) }
    ])
    expect(relabelled.conflictingDuplicates).toEqual([])
    const capital = mergeAndDedupe([
      { fileName: 'a.csv', data: parse([{ ...dividend('2024-03-01 09:00:00', ACME, 4), ID: 'V' }]) },
      { fileName: 'b.csv', data: parse([{ ...dividend('2024-03-01 09:00:00', ACME, 4, { action: 'Dividend (Return of capital)' }), ID: 'V' }]) }
    ])
    expect(capital.conflictingDuplicates).toEqual([{ id: 'V', fileNames: ['a.csv', 'b.csv'], fields: ['action'] }])
  })

  it('never compares the two halves of a stock split that share an ID', () => {
    const halves = [
      { ...splitRow('Stock split close', '2024-06-10 07:00:00', ACME, 2), ID: 'S' },
      { ...splitRow('Stock split open', '2024-06-10 07:00:01', ACME, 20), ID: 'S' }
    ]
    const result = mergeAndDedupe([
      { fileName: 'a.csv', data: parse(halves) },
      { fileName: 'b.csv', data: parse(halves) }
    ])
    expect(result.merged).toHaveLength(2)
    expect(result.conflictingDuplicates).toEqual([])
  })

  it('names every file holding a copy, the kept one first', () => {
    const result = mergeAndDedupe([
      { fileName: 'a.csv', data: [makeTx({ ID: 'X' })] },
      { fileName: 'b.csv', data: [makeTx({ ID: 'X' })] },
      { fileName: 'c.csv', data: [makeTx({ ID: 'X', Total: 1501 })] }
    ])
    expect(result.conflictingDuplicates).toEqual([{ id: 'X', fileNames: ['a.csv', 'b.csv', 'c.csv'], fields: ['total'] }])
  })
})
