import { describe, expect, it } from 'vitest'
import { dayKeyToDate, daysBetween, parseTimestamp } from './time'

describe('parseTimestamp', () => {
  it('reads the bare form as UTC wall-clock time', () => {
    expect(parseTimestamp('2025-12-08 12:48:21')).toMatchObject({
      dayKey: '2025-12-08',
      monthKey: '2025-12',
      year: 2025,
      month: 12,
      day: 8,
      weekday: 1,
      iso: '2025-12-08T12:48:21',
      sortKey: Date.UTC(2025, 11, 8, 12, 48, 21)
    })
  })

  it.each([
    ['2024-09-08 01:01:57+00:00'],
    ['2024-09-08T01:01:57Z'],
    ['2024-09-08T01:01:57'],
    ['2024-09-08 01:01:57.123'],
    ['  2024-09-08 01:01:57  ']
  ])('reads %s as the same instant', (text) => {
    expect(parseTimestamp(text)?.iso).toBe('2024-09-08T01:01:57')
  })

  it('converts an offset to UTC, across midnight', () => {
    expect(parseTimestamp('2024-03-01 00:30:00+02:00')?.iso).toBe('2024-02-29T22:30:00')
    expect(parseTimestamp('2024-12-31 23:30:00-0500')?.iso).toBe('2025-01-01T04:30:00')
  })

  it('accepts a date without a time', () => {
    expect(parseTimestamp('2024-01-15')?.iso).toBe('2024-01-15T00:00:00')
  })

  it.each([[''], ['not a date'], ['2024-02-30 10:00:00'], ['2024-13-01 10:00:00'], ['2024-01-01 24:00:00'], ['08/09/2024']])(
    'rejects %j',
    (text) => {
      expect(parseTimestamp(text)).toBeNull()
    }
  )

  it('rejects values that are not text', () => {
    expect(parseTimestamp(undefined)).toBeNull()
    expect(parseTimestamp(20240101)).toBeNull()
  })

  it('puts a late-evening trade on its own UTC day, wherever the test runs', () => {
    expect(parseTimestamp('2024-06-30 23:59:59')?.dayKey).toBe('2024-06-30')
    expect(parseTimestamp('2024-07-01 00:00:00')?.dayKey).toBe('2024-07-01')
  })
})

describe('day arithmetic', () => {
  it('counts whole days, across a leap day and a year end', () => {
    expect(daysBetween('2024-02-28', '2024-03-01')).toBe(2)
    expect(daysBetween('2023-12-31', '2024-01-01')).toBe(1)
    expect(daysBetween('2024-01-05', '2024-01-05')).toBe(0)
  })

  it('turns a day or month key into a UTC date', () => {
    expect(dayKeyToDate('2024-06-06').toISOString()).toBe('2024-06-06T00:00:00.000Z')
    expect(dayKeyToDate('2024-06').toISOString()).toBe('2024-06-01T00:00:00.000Z')
  })
})
