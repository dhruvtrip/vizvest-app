import { ACME, GLOBEX, buy, deposit, dividend } from '@/lib/portfolio/__fixtures__/csv'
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
  }
]
