import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { headingId, nodeText } from './heading-id'

describe('headingId', () => {
  it('makes a lowercase, hyphenated anchor', () => {
    expect(headingId('How much is the Trading 212 FX fee?')).toBe('how-much-is-the-trading-212-fx-fee')
    expect(headingId("What other costs aren't Trading 212 fees?")).toBe('what-other-costs-aren-t-trading-212-fees')
  })
})

describe('nodeText', () => {
  it('matches the id the table of contents builds from Markdown', () => {
    const rendered = ['How much is the ', createElement('strong', null, 'FX fee'), '?']
    expect(headingId(nodeText(rendered))).toBe(headingId('How much is the FX fee?'))
  })
})
