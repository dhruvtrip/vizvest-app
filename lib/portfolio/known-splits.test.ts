import { describe, expect, it } from 'vitest'
import { KNOWN_SPLITS, knownSecurityForIsin, type KnownSplit, type KnownSplitSecurity } from './known-splits'

/**
 * The built-in split table is data, and a wrong entry silently restates
 * someone's shares. These tests check what can be checked without the
 * sources: that every ISIN is a real one, that dates are trading days in
 * order, and that every entry names two different sources.
 */

const entries = KNOWN_SPLITS.flatMap((security) => security.splits.map((split) => ({ security, split })))
const label = (security: KnownSplitSecurity, split?: KnownSplit) =>
  split ? `${security.name} ${split.effectiveDate}` : security.name

/**
 * ISO 6166 check digit: letters become 10 to 35, the digits are strung
 * together, and the Luhn sum of the whole string must end in 0.
 * US0378331005 → 30 28 0378331005 → Luhn sum 50.
 */
function hasValidCheckDigit(isin: string): boolean {
  const digits = [...isin].map((character) => String(parseInt(character, 36))).join('')
  let sum = 0
  let double = false
  for (let index = digits.length - 1; index >= 0; index--) {
    let digit = Number(digits[index])
    if (double) {
      digit *= 2
      if (digit > 9) digit -= 9
    }
    sum += digit
    double = !double
  }
  return sum % 10 === 0
}

const host = (url: string) => new URL(url).hostname.toLowerCase().replace(/^www\./, '')

describe('the ISIN check itself', () => {
  it('accepts real ISINs and rejects a changed digit or two swapped characters', () => {
    expect(hasValidCheckDigit('US0378331005')).toBe(true) // Apple
    expect(hasValidCheckDigit('GB0002634946')).toBe(true) // BAE Systems
    expect(hasValidCheckDigit('DE000BAY0017')).toBe(true) // Bayer
    expect(hasValidCheckDigit('US0378331006')).toBe(false)
    expect(hasValidCheckDigit('US0378331050')).toBe(false)
    expect(hasValidCheckDigit('US0387331005')).toBe(false)
  })
})

describe('known splits table', () => {
  it('holds 108 securities and 127 splits', () => {
    // Changing the table changes these on purpose: update them with the entry and its two sources.
    expect(KNOWN_SPLITS).toHaveLength(108)
    expect(entries).toHaveLength(127)
  })

  it('names every security, once', () => {
    const names = KNOWN_SPLITS.map((security) => security.name)
    expect(names.filter((name) => name.trim() === '' || name !== name.trim())).toEqual([])
    expect(names.filter((name, index) => names.indexOf(name) !== index)).toEqual([])
  })

  it('gives every security at least one ISIN and one split', () => {
    expect(KNOWN_SPLITS.filter((security) => security.isins.length === 0).map((security) => label(security))).toEqual([])
    expect(KNOWN_SPLITS.filter((security) => security.splits.length === 0).map((security) => label(security))).toEqual([])
  })

  it('writes every ISIN as two letters, nine letters or digits and a check digit', () => {
    const malformed = KNOWN_SPLITS.flatMap((security) =>
      security.isins.filter((isin) => !/^[A-Z]{2}[A-Z0-9]{9}\d$/.test(isin)).map((isin) => `${security.name} ${isin}`)
    )
    expect(malformed).toEqual([])
  })

  it('holds only ISINs whose check digit is right', () => {
    const wrong = KNOWN_SPLITS.flatMap((security) =>
      security.isins.filter((isin) => !hasValidCheckDigit(isin)).map((isin) => `${security.name} ${isin}`)
    )
    expect(wrong).toEqual([])
  })

  it('lists no ISIN twice, within a security or under two of them', () => {
    const owners = new Map<string, string[]>()
    for (const security of KNOWN_SPLITS) {
      for (const isin of security.isins) owners.set(isin, [...(owners.get(isin) ?? []), security.name])
    }
    expect([...owners].filter(([, names]) => names.length > 1)).toEqual([])
  })

  it('dates every split on a real calendar day', () => {
    const invalid = entries.filter(({ split }) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(split.effectiveDate)) return true
      const [year, month, day] = split.effectiveDate.split('-').map(Number)
      const date = new Date(Date.UTC(year, month - 1, day))
      return date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day
    })
    expect(invalid.map(({ security, split }) => label(security, split))).toEqual([])
  })

  it('dates every split on a weekday: the first trading day at the new price', () => {
    const weekend = entries.filter(({ split }) => {
      const weekday = new Date(`${split.effectiveDate}T00:00:00Z`).getUTCDay()
      return weekday === 0 || weekday === 6
    })
    expect(weekend.map(({ security, split }) => label(security, split))).toEqual([])
  })

  it('dates no split on a day every exchange is closed', () => {
    const closed = entries.filter(({ split }) => /-(01-01|12-25)$/.test(split.effectiveDate))
    expect(closed.map(({ security, split }) => label(security, split))).toEqual([])
  })

  it('dates every split between 2017 and today', () => {
    const today = new Date().toISOString().slice(0, 10) // the UTC day, in every timezone
    const outside = entries.filter(({ split }) => split.effectiveDate < '2017-01-01' || split.effectiveDate > today)
    expect(outside.map(({ security, split }) => label(security, split))).toEqual([])
  })

  it('lists the splits of a security oldest first, no day twice', () => {
    const unordered = KNOWN_SPLITS.filter((security) =>
      security.splits.some((split, index) => index > 0 && split.effectiveDate <= security.splits[index - 1].effectiveDate)
    )
    expect(unordered.map((security) => label(security))).toEqual([])
  })

  it('states every ratio as two different positive whole numbers', () => {
    const invalid = entries.filter(
      ({ split }) =>
        !Number.isInteger(split.newShares) ||
        !Number.isInteger(split.oldShares) ||
        split.newShares <= 0 ||
        split.oldShares <= 0 ||
        split.newShares === split.oldShares
    )
    expect(invalid.map(({ security, split }) => label(security, split))).toEqual([])
  })

  it('names at least two sources for every split, each a web address', () => {
    const thin = entries.filter(({ split }) => split.sources.length < 2)
    expect(thin.map(({ security, split }) => label(security, split))).toEqual([])
    const notUrls = entries.flatMap(({ security, split }) =>
      split.sources.filter((source) => !/^https:\/\/[^\s/]+\.[^\s/]+(\/\S*)?$/.test(source)).map((source) => `${label(security, split)} ${source}`)
    )
    expect(notUrls).toEqual([])
  })

  it('names two different sources: not one address twice, and not two pages of one site', () => {
    const sameAddress = entries.filter(({ split }) => new Set(split.sources).size < 2)
    expect(sameAddress.map(({ security, split }) => label(security, split))).toEqual([])
    const sameSite = entries.filter(({ split }) => new Set(split.sources.map(host)).size < 2)
    expect(sameSite.map(({ security, split }) => `${label(security, split)} ${split.sources.map(host).join(' ')}`)).toEqual([])
  })

  it('agrees with splits documented widely enough to know by heart', () => {
    const listed = (isin: string) =>
      knownSecurityForIsin(isin)?.splits.map((split) => `${split.effectiveDate} ${split.newShares}:${split.oldShares}`)
    expect(listed('US0378331005')).toEqual(['2020-08-31 4:1']) // Apple
    expect(listed('US88160R1014')).toEqual(['2020-08-31 5:1', '2022-08-25 3:1']) // Tesla
    expect(listed('US67066G1040')).toEqual(['2021-07-20 4:1', '2024-06-10 10:1']) // Nvidia
    expect(listed('US0231351067')).toEqual(['2022-06-06 20:1']) // Amazon
    expect(listed('US02079K3059')).toEqual(['2022-07-18 20:1']) // Alphabet A
    expect(listed('US02079K1079')).toEqual(['2022-07-18 20:1']) // Alphabet C
    expect(listed('US11135F1012')).toEqual(['2024-07-15 10:1']) // Broadcom
    expect(listed('US1696561059')).toEqual(['2024-06-26 50:1']) // Chipotle
    expect(listed('US9311421039')).toEqual(['2024-02-26 3:1']) // Walmart
    expect(listed('US3696043013')).toEqual(['2021-08-02 1:8']) // General Electric, a consolidation
  })
})

describe('knownSecurityForIsin', () => {
  it('finds a security by any ISIN it has had', () => {
    for (const security of KNOWN_SPLITS) {
      for (const isin of security.isins) expect(knownSecurityForIsin(isin)).toBe(security)
    }
  })

  it('finds a security that changed its ISIN under the old one and the new one', () => {
    const superMicro = knownSecurityForIsin('US86800U3023')
    expect(superMicro?.name).toBe('Super Micro Computer')
    expect(superMicro?.isins[0]).toBe('US86800U3023') // current one first
    expect(knownSecurityForIsin('US86800U1043')).toBe(superMicro)
  })

  it('ignores spaces around the ISIN and its letter case', () => {
    const apple = knownSecurityForIsin('US0378331005')
    expect(apple?.name).toBe('Apple')
    expect(knownSecurityForIsin('  US0378331005 ')).toBe(apple)
    expect(knownSecurityForIsin('us0378331005')).toBe(apple)
    expect(knownSecurityForIsin('us88160r1014')?.name).toBe('Tesla')
  })

  it('returns nothing for an ISIN that is not listed', () => {
    expect(knownSecurityForIsin('XX0000000001')).toBeUndefined()
    expect(knownSecurityForIsin('US037833100')).toBeUndefined() // one character short
    expect(knownSecurityForIsin('')).toBeUndefined()
  })
})
