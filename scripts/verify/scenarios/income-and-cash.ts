import { ACME, CONVERSION_HEADER, GLOBEX, buy, conversion, deposit, dividend, sell, splitRows } from '@/lib/portfolio/__fixtures__/csv'
import type { Scenario } from './base'

/** Income and cash: capital returned as dividends, dividend reversals, currency conversions, exports missing a data category. */
export const INCOME_AND_CASH_SCENARIOS: Scenario[] = [
  {
    name: 'capital returned as a dividend is cash, not income',
    files: [{
      rows: [
        deposit('2023-01-02 09:00:00', 1000),
        buy('2023-01-03 10:00:00', ACME, 10, 100),
        dividend('2023-03-01 08:00:00', ACME, 5, { action: 'Dividend (Ordinary)' }),
        dividend('2023-04-01 08:00:00', ACME, 20, { action: 'Dividend (Return of capital)', tax: 2 }),
        dividend('2023-04-02 08:00:00', ACME, 4, { action: 'Dividend (Demerger non us)', perShare: 0.4, currency: 'USD', tax: 1, taxCurrency: 'USD' }),
        // The capital returned pays for this: without it the cash would fall below zero.
        buy('2023-04-03 10:00:00', ACME, 1, 25),
        // Paid on shares the file never shows bought: still proof of earlier history.
        dividend('2023-05-01 08:00:00', GLOBEX, 3, { action: 'Dividend (Interim liquidation)', shares: 30 })
      ]
    }]
  },
  {
    name: 'tax exempted dividends count as income',
    files: [{
      rows: [
        deposit('2023-01-02 09:00:00', 1000),
        buy('2023-01-03 10:00:00', ACME, 10, 100),
        dividend('2023-03-01 08:00:00', ACME, 6, { action: 'Dividend (Tax exempted)' }),
        dividend('2023-06-01 08:00:00', ACME, 6, { action: 'Dividend (Tax exempted manufactured payment)' })
      ]
    }]
  },
  {
    name: 'dividend reversals reduce income but are not payments',
    files: [{
      rows: [
        deposit('2023-01-02 09:00:00', 1000),
        buy('2023-01-03 10:00:00', ACME, 10, 100),
        dividend('2023-03-01 08:00:00', ACME, 8.5, { tax: 1.5 }),
        // Taken back in full, tax included, on more shares than held: a reversal proves no holding.
        dividend('2023-03-05 08:00:00', ACME, -8.5, { tax: 1.5, shares: 50, perShare: 0.17 }),
        dividend('2023-03-06 08:00:00', ACME, 8, { tax: 1.4, perShare: 0.8 }),
        dividend('2023-04-02 08:00:00', ACME, 0.25, { action: 'Dividend adjustment', shares: 40, perShare: 0.00625 }),
        dividend('2023-05-02 08:00:00', ACME, -1, { action: 'Dividend adjustment', perShare: 0.85, currency: 'USD', tax: 0.2, taxCurrency: 'USD' }),
        // A stock whose only row is a reversal: income, but no payment.
        dividend('2023-06-01 08:00:00', GLOBEX, -2, { action: 'Dividend (Ordinary)', perShare: 0 })
      ]
    }]
  },
  {
    name: 'currency conversions whose Total is the fee',
    files: [{
      header: CONVERSION_HEADER,
      rows: [
        deposit('2023-01-02 09:00:00', 1000),
        // Fee in the currency converted to: USD, not the account's, so not in the fee total.
        conversion('2023-01-03 09:00:00', [100, 'EUR'], [108, 'USD'], 0.16),
        conversion('2023-01-04 09:00:00', [50, 'USD'], [46.2, 'EUR'], 0.07),
        // At the bound: 1% of the amount received.
        conversion('2023-01-05 09:00:00', [1.1, 'USD'], [1, 'EUR'], 0.01),
        conversion('2023-01-06 09:00:00', [10, 'USD'], [9.2, 'EUR'], 0),
        // Fee columns filled: read from them, not from Total as well.
        conversion('2023-01-07 09:00:00', [20, 'USD'], [18.4, 'EUR'], 0.03, {
          'Currency conversion fee': 0.03,
          'Currency (Currency conversion fee)': 'EUR'
        }),
        buy('2023-01-08 10:00:00', ACME, 10, 50),
        sell('2023-02-08 10:00:00', ACME, 5, 60, 50)
      ]
    }]
  },
  {
    name: 'currency conversions that do not prove their fee are reported',
    files: [{
      header: CONVERSION_HEADER,
      rows: [
        deposit('2023-01-02 09:00:00', 1000),
        // Total in the currency converted from.
        conversion('2023-01-03 09:00:00', [100, 'EUR'], [108, 'USD'], 0.15, { 'Currency (Total)': 'EUR' }),
        // More than 1% of the amount received: not a fee.
        conversion('2023-01-04 09:00:00', [100, 'USD'], [92, 'EUR'], 92),
        conversion('2023-01-05 09:00:00', [100, 'USD'], [92, 'EUR'], 0.93),
        // An amount missing.
        conversion('2023-01-06 09:00:00', [100, 'USD'], [92, 'EUR'], 0.14, { 'Currency conversion from amount': '' }),
        conversion('2023-01-07 09:00:00', [100, 'USD'], [92, 'EUR'], 0.14, { 'Currency (Currency conversion to amount)': '' }),
        // Spends more than was paid in, but conversions moved cash the file cannot value: no conclusion.
        buy('2023-01-08 10:00:00', ACME, 30, 50)
      ]
    }]
  },
  {
    name: 'currency conversion in an export without the amount columns',
    files: [{
      rows: [
        deposit('2023-01-02 09:00:00', 1000),
        { Action: 'Currency conversion', Time: '2023-01-03 09:00:00', ID: 'C1', Total: 0.15, 'Currency (Total)': 'EUR' },
        buy('2023-01-08 10:00:00', GLOBEX, 30, 50)
      ]
    }]
  },
  {
    name: 'overlapping exports that disagree on a row',
    files: [
      {
        rows: [
          deposit('2024-11-01 09:00:00', 5000, { ID: 'D1' }),
          { ...buy('2024-11-02 10:00:00', ACME, 4, 200, { extra: { 'Finra fee': 0.02, 'Currency (Finra fee)': 'EUR' } }), ID: 'B1' },
          { ...dividend('2024-11-20 08:00:00', ACME, 4, { shares: 4, action: 'Dividend (Ordinary)' }), ID: 'V1' },
          { ...dividend('2024-11-25 08:00:00', ACME, 2, { shares: 4 }), ID: 'V2' },
          // Both halves of the split under one ID: never compared with each other.
          ...splitRows('2024-12-02 06:00:00', ACME, 4, 40).map((row) => ({ ...row, ID: 'S1' }))
        ]
      },
      {
        rows: [
          deposit('2024-11-01 09:00:00', 5000, { ID: 'D1' }),
          // Restated: the fee was corrected, so Total changed with it.
          { ...buy('2024-11-02 10:00:00', ACME, 4, 200, { extra: { 'Finra fee': 0.01, 'Currency (Finra fee)': 'EUR' } }), ID: 'B1' },
          // Relabelled, but still income: no conflict.
          { ...dividend('2024-11-20 08:00:00', ACME, 4, { shares: 4, action: 'Dividend (Dividend)' }), ID: 'V1' },
          // Relabelled as capital paid back: counted differently.
          { ...dividend('2024-11-25 08:00:00', ACME, 2, { shares: 4, action: 'Dividend (Return of capital)' }), ID: 'V2' },
          ...splitRows('2024-12-02 06:00:00', ACME, 4, 40).map((row) => ({ ...row, ID: 'S1' })),
          sell('2024-12-10 10:00:00', ACME, 10, 25, 50)
        ]
      },
      {
        rows: [{ ...buy('2024-11-02 10:00:00', ACME, 4, 200, { extra: { 'Finra fee': 0.02, 'Currency (Finra fee)': 'EUR' } }), ID: 'B1' }]
      }
    ]
  },
  {
    name: 'export without deposits',
    files: [{
      rows: [
        buy('2023-01-03 10:00:00', ACME, 10, 100),
        sell('2023-05-03 10:00:00', ACME, 4, 120, 80),
        buy('2023-06-03 10:00:00', GLOBEX, 3, 40),
        dividend('2023-07-01 08:00:00', GLOBEX, 1.2, { shares: 3 })
      ]
    }]
  },
  {
    name: 'long holding without dividends or interest',
    files: [{
      rows: [
        deposit('2022-01-02 09:00:00', 5000),
        buy('2022-01-03 10:00:00', ACME, 10, 100),
        buy('2022-02-03 10:00:00', GLOBEX, 10, 10),
        sell('2023-04-03 10:00:00', GLOBEX, 10, 12, 20),
        sell('2023-04-04 10:00:00', ACME, 2, 110, 20),
        // Still held, but a sell of a stock whose shares the file never shows bought: unknown, not measured.
        sell('2023-05-04 10:00:00', { isin: 'XX0000000003', ticker: 'INIT', name: 'Initech' }, 2, 10, 4)
      ]
    }]
  }
]
