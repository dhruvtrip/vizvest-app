import { describe, expect, it } from 'vitest'
import { formatCurrency, formatDay, formatMonth, formatShares, formatSignedCurrency } from './format'

describe('formatCurrency', () => {
  it('puts the symbol first and keeps two decimals', () => {
    expect(formatCurrency(1234.5, 'EUR')).toBe('€1,234.50')
    expect(formatCurrency(-12, 'USD')).toBe('-$12.00')
  })

  it('falls back to the code for a currency without a symbol', () => {
    expect(formatCurrency(5, 'SEK')).toBe('SEK5.00')
  })

  it('writes pence after the number', () => {
    expect(formatCurrency(581.6, 'GBX')).toBe('581.60p')
  })

  it('never prints a negative zero', () => {
    expect(formatCurrency(-0.004, 'EUR')).toBe('€0.00')
    expect(formatCurrency(-0, 'EUR')).toBe('€0.00')
  })
})

describe('formatSignedCurrency', () => {
  it('marks gains and losses, and leaves zero bare', () => {
    expect(formatSignedCurrency(75, 'EUR')).toBe('+€75.00')
    expect(formatSignedCurrency(-75, 'EUR')).toBe('-€75.00')
    expect(formatSignedCurrency(0, 'EUR')).toBe('€0.00')
    expect(formatSignedCurrency(0.004, 'EUR')).toBe('€0.00')
  })
})

describe('formatShares', () => {
  it('keeps up to four decimals', () => {
    expect(formatShares(57)).toBe('57')
    expect(formatShares(8.504816)).toBe('8.5048')
    expect(formatShares(1068)).toBe('1,068')
  })
})

describe('dates', () => {
  it('formats the calendar day of the export, whatever the timezone', () => {
    expect(formatDay('2020-11-29')).toBe('Nov 29, 2020')
    expect(formatDay('2026-04-18', 'short')).toBe('Apr 18')
    expect(formatDay('2021-02-23', 'weekday')).toBe('Tue, Feb 23, 2021')
    expect(formatDay('')).toBe('—')
  })

  it('formats a month key', () => {
    expect(formatMonth('2021-02')).toBe('Feb 2021')
    expect(formatMonth('2021-02', 'long')).toBe('February 2021')
  })
})
