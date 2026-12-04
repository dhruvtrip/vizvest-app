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

describe('the stored form of a timestamp', () => {
  const ZONE_LESS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/
  const inputs = [
    '2024-09-08 01:01:57',
    '2024-09-08 01:01:57+00:00',
    '2024-09-08T01:01:57Z',
    '2024-09-08 01:01:57.123',
    '2024-03-01 00:30:00+02:00',
    '2024-12-31 23:30:00-0500',
    '2024-06-30 23:59:59',
    '2024-07-01 00:00:00',
    '2024-01-15'
  ]

  it.each(inputs)('writes %s as `YYYY-MM-DDTHH:mm:ss`, with no zone and no fraction', (text) => {
    expect(parseTimestamp(text)?.iso).toMatch(ZONE_LESS)
  })

  // A string of this form with no zone is read as local time by `new Date`, in every
  // browser. So code that builds a Date from it and uses the local getters (the trading
  // heatmap does) sees the export's own clock, not the viewer's.
  it.each(inputs)('gives %s the clock of the export when a Date is built from it', (text) => {
    const timestamp = parseTimestamp(text)!
    const local = new Date(timestamp.iso)
    expect([local.getFullYear(), local.getMonth() + 1, local.getDate()]).toEqual([timestamp.year, timestamp.month, timestamp.day])
    expect(local.getDay()).toBe(timestamp.weekday)
    const clock = [local.getHours(), local.getMinutes(), local.getSeconds()].map((part) => String(part).padStart(2, '0')).join(':')
    expect(clock).toBe(timestamp.iso.slice(11))
  })

  it('is read back as the same timestamp', () => {
    for (const text of inputs) {
      const timestamp = parseTimestamp(text)!
      expect(parseTimestamp(timestamp.iso)).toEqual(timestamp)
    }
  })

  it('has the weekday of its UTC day', () => {
    // 30 June 2024 was a Sunday, 1 July a Monday.
    expect(parseTimestamp('2024-06-30 23:59:59')?.weekday).toBe(0)
    expect(parseTimestamp('2024-07-01 00:00:00')?.weekday).toBe(1)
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
