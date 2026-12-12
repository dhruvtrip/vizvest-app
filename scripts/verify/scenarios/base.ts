import {
  ACME,
  CONVERSION_HEADER,
  GLOBEX,
  FULL_HEADER,
  buy,
  conversion,
  cash,
  deposit,
  dividend,
  sell,
  shareMovement,
  splitRows,
  takeover,
  type Row
} from '@/lib/portfolio/__fixtures__/csv'

/** One synthetic upload: the engine and `reference.py` must agree on it field by field. */
export interface Scenario {
  name: string
  /** One entry per file uploaded together. */
  files: { rows: Row[]; header?: string[] }[]
}

const NVIDIA = { isin: 'US67066G1040', ticker: 'NVDA', name: 'NVIDIA', currency: 'USD' }

/** The rules that existed before share movements and capital returns. */
export const BASE_SCENARIOS: Scenario[] = [
  {
    name: 'complete history: buys, a sale, a dividend, interest',
    files: [{
      rows: [
        deposit('2023-01-02 09:00:00', 5000),
        buy('2023-01-03 10:00:00', ACME, 10, 100),
        buy('2023-02-03 10:00:00', ACME, 10, 120),
        sell('2023-03-03 10:00:00', ACME, 5, 130, 20),
        dividend('2023-04-01 08:00:00', ACME, 7.5, { shares: 15, tax: 1.5 }),
        cash('Interest on cash', '2023-04-02 08:00:00', 1.23)
      ]
    }]
  },
  {
    name: 'split recorded by the export',
    files: [{
      rows: [
        deposit('2024-11-01 09:00:00', 5000),
        buy('2024-11-02 10:00:00', ACME, 4, 200),
        ...splitRows('2024-12-02 06:00:00', ACME, 4, 40),
        sell('2024-12-10 10:00:00', ACME, 10, 25, 50)
      ]
    }]
  },
  {
    name: 'split in the built-in table',
    files: [{
      rows: [
        deposit('2024-05-01 09:00:00', 5000),
        buy('2024-05-02 15:00:00', NVIDIA, 2, 900, { rate: 1.08 }),
        sell('2024-07-01 15:00:00', NVIDIA, 10, 120, round2((10 * 120 - 10 * 90) / 1.08), { rate: 1.08 })
      ]
    }]
  },
  {
    name: 'commission column counts as a fee',
    files: [{
      header: [...FULL_HEADER, 'Commission', 'Currency (Commission)'],
      rows: [
        deposit('2023-01-02 09:00:00', 5000),
        buy('2023-01-03 10:00:00', GLOBEX, 10, 50, { extra: { Commission: 1.5, 'Currency (Commission)': 'EUR' } }),
        sell('2023-02-03 10:00:00', GLOBEX, 10, 60, 100, { extra: { Commission: 1.5, 'Currency (Commission)': 'EUR' } })
      ]
    }]
  },
  {
    name: 'unrecognised and not-yet-used actions are reported',
    files: [{
      rows: [
        deposit('2023-01-02 09:00:00', 5000),
        buy('2023-01-03 10:00:00', ACME, 10, 100),
        cash('Card debit', '2023-01-04 10:00:00', -12.5),
        cash('Transfer in', '2023-01-05 10:00:00', 100)
      ]
    }]
  },
  {
    name: 'two overlapping exports merged',
    files: [
      { rows: [deposit('2023-01-02 09:00:00', 5000, { ID: 'D1' }), buy('2023-01-03 10:00:00', ACME, 10, 100)] },
      { rows: [deposit('2023-01-02 09:00:00', 5000, { ID: 'D1' }), dividend('2023-03-01 08:00:00', ACME, 4)] }
    ]
  }
]

function round2(value: number): number {
  return Math.round(value * 100) / 100
}

const INITECH = { isin: 'XX0000000003', ticker: 'INTC', name: 'Initech' }

/** Rules of different areas meeting on one file: a demerger, a takeover, a transfer and a conversion. */
export const COMBINED_SCENARIOS: Scenario[] = [
  {
    name: 'demerger with capital returned, takeover, transfer out and a cash conversion',
    files: [{
      header: CONVERSION_HEADER,
      rows: [
        deposit('2023-01-02 09:00:00', 5000),
        buy('2023-01-03 10:00:00', ACME, 10, 100),
        buy('2023-01-04 10:00:00', GLOBEX, 20, 50),
        // Acme demerges Initech: capital paid back as a dividend, and the new shares distributed.
        dividend('2023-03-01 08:00:00', ACME, 30, { action: 'Dividend (Demerger)' }),
        shareMovement('Stock distribution', '2023-03-01 09:00:00', INITECH, 5),
        dividend('2023-04-01 08:00:00', INITECH, 2.5, { shares: 5 }),
        sell('2023-05-01 10:00:00', INITECH, 5, 12, ''),
        // Acme sells as usual after the demerger.
        sell('2023-05-02 10:00:00', ACME, 4, 110, 40),
        dividend('2023-06-01 08:00:00', ACME, 6, { shares: 6 }),
        dividend('2023-06-15 08:00:00', ACME, -6, { shares: 6, action: 'Dividend adjustment' }),
        // Half of Globex is transferred out, the rest given up in a takeover paid in shares.
        shareMovement('Transfer out', '2023-07-01 10:00:00', GLOBEX, 10),
        takeover('2023-08-01 10:00:00', GLOBEX, 10),
        conversion('2023-09-01 10:00:00', [100, 'EUR'], [108, 'USD'], 0.16)
      ]
    }]
  }
]

