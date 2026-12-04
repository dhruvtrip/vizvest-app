import { describe, expect, it } from 'vitest'
import {
  formatCompactCurrency,
  formatCount,
  formatCurrency,
  formatDay,
  formatMonth,
  formatPercent,
  formatShares,
  formatSignedCurrency
} from './format'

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

  it('writes out a balance too small for four decimals instead of showing 0', () => {
    expect(formatShares(0.0000005)).toBe('0.0000005')
    expect(formatShares(0.00004)).toBe('0.00004')
    expect(formatShares(0.0000000001)).toBe('0.0000000001') // ten decimals, as Trading 212 writes them
  })

  it('still rounds a balance that four decimals can show', () => {
    expect(formatShares(0.00005)).toBe('0.0001')
    expect(formatShares(0.1234567)).toBe('0.1235')
  })

  it('writes no shares as 0', () => {
    expect(formatShares(0)).toBe('0')
  })
})

describe('formatPercent', () => {
  it('keeps at most one decimal', () => {
    expect(formatPercent(12.5)).toBe('12.5%')
    expect(formatPercent(200 / 3)).toBe('66.7%')
    expect(formatPercent(50)).toBe('50%')
    expect(formatPercent(0)).toBe('0%')
    expect(formatPercent(100)).toBe('100%')
  })

  it('keeps the sign and separates thousands', () => {
    expect(formatPercent(-4.2)).toBe('-4.2%')
    expect(formatPercent(1234.56)).toBe('1,234.6%')
  })
})

describe('formatCount', () => {
  it('writes a whole number with thousands separators', () => {
    expect(formatCount(4345)).toBe('4,345')
    expect(formatCount(7)).toBe('7')
    expect(formatCount(0)).toBe('0')
    expect(formatCount(1234567)).toBe('1,234,567')
  })

  it('rounds to the nearest whole number', () => {
    expect(formatCount(14.92)).toBe('15')
    expect(formatCount(14.4)).toBe('14')
  })
})

describe('formatCompactCurrency', () => {
  it('keeps one decimal in the thousands and above', () => {
    expect(formatCompactCurrency(1200, 'EUR')).toBe('€1.2K')
    expect(formatCompactCurrency(1500, 'EUR')).toBe('€1.5K')
    expect(formatCompactCurrency(12400, 'EUR')).toBe('€12.4K')
    expect(formatCompactCurrency(2340000, 'USD')).toBe('$2.3M')
  })

  it('drops a decimal that would be zero', () => {
    expect(formatCompactCurrency(1000, 'EUR')).toBe('€1K')
    expect(formatCompactCurrency(25000, 'EUR')).toBe('€25K')
  })

  it('writes tens and hundreds whole', () => {
    expect(formatCompactCurrency(85, 'EUR')).toBe('€85')
    expect(formatCompactCurrency(85.4, 'EUR')).toBe('€85')
    expect(formatCompactCurrency(640, 'GBP')).toBe('£640')
    expect(formatCompactCurrency(10, 'EUR')).toBe('€10')
  })

  it('keeps one decimal below 10', () => {
    expect(formatCompactCurrency(8.7, 'EUR')).toBe('€8.7')
    expect(formatCompactCurrency(0.5, 'EUR')).toBe('€0.5')
    expect(formatCompactCurrency(3, 'EUR')).toBe('€3')
  })

  it('writes zero bare and puts the minus before the symbol', () => {
    expect(formatCompactCurrency(0, 'EUR')).toBe('€0')
    expect(formatCompactCurrency(-85, 'EUR')).toBe('-€85')
    expect(formatCompactCurrency(-1200, 'EUR')).toBe('-€1.2K')
  })

  it('falls back to the code for a currency without a symbol', () => {
    expect(formatCompactCurrency(1500, 'SEK')).toBe('SEK1.5K')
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
