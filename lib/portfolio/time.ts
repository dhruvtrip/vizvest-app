/**
 * Trading 212 timestamps, read as written.
 *
 * Exports give UTC wall-clock times, either bare (`2025-12-08 12:48:21`) or
 * with an offset (`2024-09-08 01:01:57+00:00`). Nothing here goes through the
 * browser's local timezone, so every figure built on these values is the same
 * wherever the dashboard is opened.
 */

export interface Timestamp {
  /** `YYYY-MM-DD` */
  dayKey: string
  /** `YYYY-MM` */
  monthKey: string
  year: number
  /** 1 to 12 */
  month: number
  day: number
  /** 0 = Sunday … 6 = Saturday */
  weekday: number
  /** Milliseconds since the epoch (UTC). Used for ordering and day arithmetic only. */
  sortKey: number
  /** `YYYY-MM-DDTHH:mm:ss`, a form every browser parses the same way. */
  iso: string
}

const PATTERN =
  /^\s*(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?\s*(Z|[+-]\d{2}:?\d{2})?\s*$/

const MS_PER_DAY = 86_400_000

const pad = (value: number, width = 2) => String(value).padStart(width, '0')

function fromUtcMillis(ms: number): Timestamp {
  const date = new Date(ms)
  const year = date.getUTCFullYear()
  const month = date.getUTCMonth() + 1
  const day = date.getUTCDate()
  const dayKey = `${pad(year, 4)}-${pad(month)}-${pad(day)}`
  return {
    dayKey,
    monthKey: dayKey.slice(0, 7),
    year,
    month,
    day,
    weekday: date.getUTCDay(),
    sortKey: ms,
    iso: `${dayKey}T${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}`
  }
}

/** Parses a Trading 212 timestamp. Returns null when the value is not a valid date. */
export function parseTimestamp(value: unknown): Timestamp | null {
  if (typeof value !== 'string') return null
  const match = PATTERN.exec(value)
  if (!match) return null

  const [, y, mo, d, h = '00', mi = '00', s = '00', zone] = match
  const year = Number(y)
  const month = Number(mo)
  const day = Number(d)
  const hours = Number(h)
  const minutes = Number(mi)
  const seconds = Number(s)

  let ms = Date.UTC(year, month - 1, day, hours, minutes, seconds)
  const check = new Date(ms)
  const isRealDate =
    check.getUTCFullYear() === year &&
    check.getUTCMonth() === month - 1 &&
    check.getUTCDate() === day &&
    hours < 24 &&
    minutes < 60 &&
    seconds < 60
  if (!isRealDate) return null

  if (zone && zone !== 'Z') {
    const sign = zone[0] === '-' ? -1 : 1
    const digits = zone.slice(1).replace(':', '')
    const offsetMinutes = Number(digits.slice(0, 2)) * 60 + Number(digits.slice(2, 4))
    ms -= sign * offsetMinutes * 60_000
  }

  return fromUtcMillis(ms)
}

/** Whole days from one `YYYY-MM-DD` key to another. */
export function daysBetween(fromDayKey: string, toDayKey: string): number {
  return Math.round((dayKeyToMillis(toDayKey) - dayKeyToMillis(fromDayKey)) / MS_PER_DAY)
}

function dayKeyToMillis(dayKey: string): number {
  const [year, month, day] = dayKey.split('-').map(Number)
  return Date.UTC(year, (month || 1) - 1, day || 1)
}

/**
 * A Date that formats to the given calendar day when used with `timeZone: 'UTC'`.
 * Accepts `YYYY-MM-DD` or `YYYY-MM`.
 */
export function dayKeyToDate(key: string): Date {
  return new Date(dayKeyToMillis(key))
}
