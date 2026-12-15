import { describe, expect, it } from 'vitest'
import { classifyAction, dividendLabel, isCapitalReturn } from './transaction-utils'

describe('classifyAction', () => {
  it.each([
    ['Market buy', 'buy'],
    ['Stop limit sell', 'sell'],
    ['Dividend (Ordinary)', 'dividend'],
    ['Dividend adjustment', 'dividend'],
    ['Lending interest', 'interest'],
    ['Stock split open', 'split-open'],
    ['Stock Split', 'split-single'],
    ['Stock distribution', 'shares-in'],
    ['Custom stock distribution', 'shares-in'],
    ['Spin off', 'shares-in'],
    ['Transfer in', 'shares-in'],
    ['Transfer out', 'shares-out'],
    ['Currency conversion', 'conversion'],
    ['Card debit', 'other'],
    ['Stock distribution of rights', 'other'],
    ['', 'other']
  ])('%s is %s', (action, kind) => {
    expect(classifyAction(action)).toBe(kind)
  })
})

describe('dividend labels', () => {
  it('reads the label in brackets', () => {
    expect(dividendLabel('Dividend (Return of capital)')).toBe('return of capital')
    expect(dividendLabel('Dividend adjustment')).toBe('')
  })

  it.each([
    ['Dividend (Return of capital)', true],
    ['Dividend (Return of capital non us)', true],
    ['Dividend (Return of capital manufactured payment)', true],
    ['Dividend (Demerger)', true],
    ['Dividend (Interim liquidation)', true],
    ['Dividend (RETURN_OF_CAPITAL_NON_US_MANUFACTURED_PAYMENT)', true],
    ['Dividend (Ordinary)', false],
    ['Dividend (Tax exempted)', false],
    ['Dividend (Capital gains distribution)', false],
    ['Market sell', false]
  ])('%s returns capital: %s', (action, expected) => {
    expect(isCapitalReturn(action)).toBe(expected)
  })
})
