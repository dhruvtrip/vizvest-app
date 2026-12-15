import { describe, expect, it } from 'vitest'
import { ACME, FULL_HEADER, buy, csv, type Row } from './__fixtures__/csv'
import { parseNumber, parseTrading212Csv, validateColumns } from './parse'

const SHORT_HEADER = FULL_HEADER.filter(
  (column) => !/Charge amount|Deposit fee|Stamp duty|Finra/.test(column)
)

describe('parseTrading212Csv', () => {
  it('converts a trade row column by column', () => {
    const { transactions, errors } = parseTrading212Csv(
      csv([buy('2024-01-15 10:00:00', { ...ACME, currency: 'USD' }, 2.5, 100, { rate: 1.25 })])
    )
    expect(errors).toEqual([])
    expect(transactions[0]).toMatchObject({
      Action: 'Market buy',
      Time: '2024-01-15T10:00:00',
      ISIN: 'XX0000000001',
      Ticker: 'ACME',
      Name: 'Acme Corp',
      'No. of shares': 2.5,
      'Price / share': 100,
      'Currency (Price / share)': 'USD',
      'Exchange rate': 1.25,
      Total: 200,
      'Currency (Total)': 'EUR',
      fees: []
    })
  })

  it.each([['888'], ['TRUE'], ['1E5'], ['0050']])('keeps the ticker %s as text', (ticker) => {
    const { transactions, errors } = parseTrading212Csv(csv([buy('2024-01-15 10:00:00', { ...ACME, ticker }, 1, 10)]))
    expect(errors).toEqual([])
    expect(transactions[0].Ticker).toBe(ticker)
  })

  it('reads the newer `Time (UTC)` header and offset timestamps', () => {
    const header = SHORT_HEADER.map((column) => (column === 'Time' ? 'Time (UTC)' : column))
    const row = buy('2024-09-08 01:01:57+00:00', ACME, 1, 10)
    const { transactions, errors } = parseTrading212Csv(csv([{ ...row, 'Time (UTC)': row.Time }], header))
    expect(errors).toEqual([])
    expect(transactions[0].Time).toBe('2024-09-08T01:01:57')
  })

  it.each([
    ['2024-09-08 01:01:57', '2024-09-08T01:01:57'],
    ['2024-09-08 01:01:57+00:00', '2024-09-08T01:01:57'],
    ['2024-09-08T01:01:57Z', '2024-09-08T01:01:57'],
    ['2024-09-08 01:01:57.123', '2024-09-08T01:01:57'],
    ['2024-03-01 00:30:00+02:00', '2024-02-29T22:30:00'],
    ['2024-12-31 23:30:00', '2024-12-31T23:30:00']
  ])('stores the Time %s as %s: UTC wall-clock, no zone, no fraction', (written, stored) => {
    const { transactions, errors } = parseTrading212Csv(csv([buy(written, ACME, 1, 10)]))
    expect(errors).toEqual([])
    const { Time } = transactions[0]
    expect(Time).toBe(stored)
    expect(Time).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/)

    // Views that build a Date from Time and read it with the local getters get the
    // export's own day in every timezone, because a zone-less date-time is local time.
    const local = new Date(Time)
    const day = [local.getFullYear(), local.getMonth() + 1, local.getDate()].map((part) => String(part).padStart(2, '0')).join('-')
    expect(day).toBe(stored.slice(0, 10))
    expect(local.getHours()).toBe(Number(stored.slice(11, 13)))
  })

  it('reads the older header style that names the currency in the header', () => {
    const text = [
      'Action,Time,ISIN,Ticker,Name,No. of shares,Price / share,Currency (Price / share),Exchange rate,Result (EUR),Total (EUR),Withholding tax,Currency (Withholding tax),Currency conversion fee (EUR),ID',
      'Market sell,2021-03-01 09:00:00,XX0000000001,ACME,Acme Corp,2,50,USD,1.2,10.5,83.13,,,0.2,X1'
    ].join('\n')
    const { transactions, errors } = parseTrading212Csv(text)
    expect(errors).toEqual([])
    expect(transactions[0]).toMatchObject({
      Result: 10.5,
      'Currency (Result)': 'EUR',
      Total: 83.13,
      'Currency (Total)': 'EUR',
      'Currency conversion fee': 0.2,
      fees: [{ name: 'Currency conversion fee', amount: 0.2, currency: 'EUR' }]
    })
  })

  it('collects every fee and transaction-tax column, and nothing else', () => {
    const row: Row = {
      ...buy('2024-01-15 10:00:00', ACME, 1, 10),
      'Withholding tax': 3,
      'Currency (Withholding tax)': 'USD',
      'Charge amount': 99,
      'Currency (Charge amount)': 'EUR',
      'Deposit fee': 0.5,
      'Currency (Deposit fee)': 'EUR',
      'Stamp duty reserve tax': 0.03,
      'Currency (Stamp duty reserve tax)': 'EUR',
      'Finra fee': 0.01,
      'Currency (Finra fee)': 'EUR',
      'Currency conversion fee': -0.15,
      'Currency (Currency conversion fee)': 'EUR'
    }
    const { transactions } = parseTrading212Csv(csv([row]))
    expect(transactions[0].fees).toEqual([
      { name: 'Deposit fee', amount: 0.5, currency: 'EUR' },
      { name: 'Stamp duty reserve tax', amount: 0.03, currency: 'EUR' },
      { name: 'Finra fee', amount: 0.01, currency: 'EUR' },
      { name: 'Currency conversion fee', amount: 0.15, currency: 'EUR' }
    ])
  })

  it('picks up a fee column it has never seen', () => {
    const header = [...SHORT_HEADER, 'French transaction tax', 'Currency (French transaction tax)']
    const row = { ...buy('2024-01-15 10:00:00', ACME, 1, 10), 'French transaction tax': 0.04, 'Currency (French transaction tax)': 'EUR' }
    const { transactions } = parseTrading212Csv(csv([row], header))
    expect(transactions[0].fees).toEqual([{ name: 'French transaction tax', amount: 0.04, currency: 'EUR' }])
  })

  it('treats empty and non-numeric cells as missing', () => {
    const row = { ...buy('2024-01-15 10:00:00', ACME, 1, 10), 'Exchange rate': 'Not available', Result: '' }
    const { transactions, errors } = parseTrading212Csv(csv([row]))
    expect(errors).toEqual([])
    expect(transactions[0]['Exchange rate']).toBeUndefined()
    expect(transactions[0].Result).toBeUndefined()
  })

  it('strips a byte-order mark from the first header', () => {
    const { errors } = parseTrading212Csv(`﻿${csv([buy('2024-01-15 10:00:00', ACME, 1, 10)])}`)
    expect(errors).toEqual([])
  })

  it('skips blank lines', () => {
    const text = `${csv([buy('2024-01-15 10:00:00', ACME, 1, 10)])}\n\n,,,\n`
    expect(parseTrading212Csv(text).transactions).toHaveLength(1)
  })

  it('accepts rows the dashboard does not use without requiring their amounts', () => {
    const { transactions, errors } = parseTrading212Csv(
      csv([{ Action: 'Stock split open', Time: '2024-01-15 10:00:00', ISIN: ACME.isin, Ticker: 'ACME', 'No. of shares': 6 }])
    )
    expect(errors).toEqual([])
    expect(transactions[0]).toMatchObject({ Total: 0, 'Currency (Total)': '' })
  })
})

describe('validation', () => {
  it('names the missing columns', () => {
    expect(parseTrading212Csv('Action,Time,Ticker\nMarket buy,2024-01-01 10:00:00,ACME').errors).toEqual([
      'Missing required columns: Total. Please ensure you are uploading a Trading 212 CSV export.'
    ])
    expect(validateColumns(['Action', 'Time', 'Total'])[0]).toContain('Currency (Total)')
    expect(validateColumns([])[0]).toContain('no headers')
  })

  it('reports an empty file', () => {
    expect(parseTrading212Csv(FULL_HEADER.join(',')).errors).toEqual(['CSV file contains no transaction data.'])
  })

  it('rejects the file and says which rows are unusable', () => {
    const good = buy('2024-01-15 10:00:00', ACME, 1, 10)
    const { transactions, errors } = parseTrading212Csv(
      csv([
        good,
        { ...good, 'No. of shares': 0 },
        { ...good, Time: '15/01/2024' },
        { ...good, Total: 'abc' },
        { ...good, Ticker: '', ISIN: '' },
        { ...good, Action: '' }
      ])
    )
    expect(transactions).toEqual([])
    expect(errors).toEqual([
      'Row 2: Invalid number of shares (must be positive number)',
      'Row 3: Missing or invalid Time',
      'Row 4: Invalid total amount',
      'Row 5: Missing or invalid Ticker',
      'Row 6: Missing or invalid Action'
    ])
  })

  it('shows at most ten errors', () => {
    const bad = { ...buy('2024-01-15 10:00:00', ACME, 1, 10), Total: '' }
    const { errors } = parseTrading212Csv(csv(Array.from({ length: 14 }, () => bad)))
    expect(errors).toHaveLength(11)
    expect(errors[10]).toBe('...and 4 more errors')
  })
})

describe('parseNumber', () => {
  it('reads plain decimals only', () => {
    expect(parseNumber('12.50')).toBe(12.5)
    expect(parseNumber('-0.01')).toBe(-0.01)
    expect(parseNumber('1e-7')).toBe(1e-7)
    expect(parseNumber(' 7 ')).toBe(7)
    expect(parseNumber('')).toBeUndefined()
    expect(parseNumber('1,234.50')).toBeUndefined()
    expect(parseNumber('Infinity')).toBeUndefined()
    expect(parseNumber('0x10')).toBeUndefined()
    expect(parseNumber(null)).toBeUndefined()
  })
})

describe('commission columns', () => {
  it('are fees', () => {
    const text = 'Action,Time,Ticker,No. of shares,Price / share,Total,Currency (Total),Commission,Currency (Commission)\n' +
      'Market buy,2024-01-02 10:00:00,ACME,1,10,11,EUR,1,EUR'
    const { transactions, errors } = parseTrading212Csv(text)
    expect(errors).toEqual([])
    expect(transactions[0].fees).toEqual([{ name: 'Commission', amount: 1, currency: 'EUR' }])
  })
})
