import {
  ACME,
  APPLE,
  GLOBEX,
  NVIDIA,
  buy,
  deposit,
  dividend,
  sell,
  shareMovement,
  singleSplitRow,
  takeover
} from '@/lib/portfolio/__fixtures__/csv'
import type { Scenario } from './base'

const ACME_USD = { ...ACME, currency: 'USD' }
const TESLA = { isin: 'US88160R1014', ticker: 'TSLA', name: 'Tesla', currency: 'USD' }

/** Shares that move without a trade: distributions, transfers, takeovers paid in shares, single split rows, fractions paid out at a split. */
export const SHARE_MOVEMENT_SCENARIOS: Scenario[] = [
  {
    name: 'stock distribution received, a dividend on it, then sold',
    files: [{
      rows: [
        deposit('2023-01-02 09:00:00', 5000),
        buy('2023-01-03 10:00:00', ACME, 10, 100),
        shareMovement('Stock distribution', '2023-02-01 08:00:00', ACME, 2),
        // Paid on 12 shares: more than the buys alone show.
        dividend('2023-03-01 08:00:00', ACME, 6, { shares: 12 }),
        sell('2023-04-03 10:00:00', ACME, 12, 110, 320)
      ]
    }]
  },
  {
    name: 'transfer in, then sold; the cash check still runs',
    files: [{
      rows: [
        deposit('2023-01-02 09:00:00', 1000),
        buy('2023-01-03 10:00:00', GLOBEX, 5, 50),
        shareMovement('Transfer in', '2023-01-20 10:00:00', GLOBEX, 10),
        sell('2023-02-03 10:00:00', GLOBEX, 15, 60, 300),
        shareMovement('Transfer in', '2023-03-01 10:00:00', ACME, 3)
      ]
    }]
  },
  {
    name: 'transfer out at average cost; the next sale still matches',
    files: [{
      rows: [
        deposit('2023-01-02 09:00:00', 5000),
        buy('2023-01-03 10:00:00', ACME, 10, 100),
        buy('2023-01-04 10:00:00', ACME, 10, 120),
        shareMovement('Transfer out', '2023-02-01 10:00:00', ACME, 5),
        sell('2023-03-03 10:00:00', ACME, 10, 130, 200)
      ]
    }]
  },
  {
    name: 'takeover paid in shares: the old shares go at price 0, new ones arrive',
    files: [{
      rows: [
        deposit('2023-01-02 09:00:00', 5000),
        buy('2023-01-03 10:00:00', ACME, 10, 100),
        sell('2023-02-01 10:00:00', ACME, 2, 120, 40),
        takeover('2023-06-01 06:00:00', ACME, 8),
        shareMovement('Custom stock distribution', '2023-06-01 06:00:01', GLOBEX, 4),
        sell('2023-07-03 10:00:00', GLOBEX, 4, 300, 400)
      ]
    }]
  },
  {
    name: 'share movement without a currency goes to the listing that holds the most',
    files: [{
      rows: [
        deposit('2023-01-02 09:00:00', 5000),
        buy('2023-01-03 10:00:00', ACME, 10, 100),
        buy('2023-01-03 15:00:00', ACME_USD, 2, 110, { rate: 1.1 }),
        shareMovement('Transfer out', '2023-02-01 10:00:00', ACME, 5),
        sell('2023-03-03 10:00:00', ACME, 5, 110, 50),
        // Nothing held of Globex yet: the transfer goes to the listing of the next trade.
        shareMovement('Transfer in', '2023-03-04 10:00:00', GLOBEX, 3),
        sell('2023-03-10 15:00:00', { ...GLOBEX, currency: 'USD' }, 3, 50, 100, { rate: 1.1 })
      ]
    }]
  },
  {
    name: 'a price jump across a share movement is put to the user',
    files: [{
      rows: [
        deposit('2023-01-02 09:00:00', 5000),
        buy('2023-01-03 10:00:00', ACME, 10, 100),
        shareMovement('Transfer in', '2023-01-10 10:00:00', ACME, 5),
        buy('2023-01-20 10:00:00', ACME, 5, 10)
      ]
    }]
  },
  {
    name: 'an inferred split next to a transfer out',
    files: [{
      rows: [
        deposit('2023-01-02 09:00:00', 5000),
        buy('2023-01-03 10:00:00', ACME, 10, 100),
        buy('2023-01-10 10:00:00', ACME, 10, 10),
        sell('2023-02-01 10:00:00', ACME, 100, 11, 100),
        shareMovement('Transfer out', '2023-03-01 10:00:00', ACME, 5)
      ]
    }]
  },
  {
    name: 'single split row stating the shares added',
    files: [{
      rows: [
        deposit('2022-01-02 09:00:00', 5000),
        buy('2022-01-03 10:00:00', ACME, 10, 100),
        singleSplitRow('2022-02-01 06:00:00', ACME, 10),
        sell('2022-02-10 10:00:00', ACME, 20, 60, 200)
      ]
    }]
  },
  {
    name: 'single split row of a consolidation',
    files: [{
      rows: [
        deposit('2022-01-02 09:00:00', 5000),
        buy('2022-01-03 10:00:00', ACME, 15, 1),
        singleSplitRow('2022-02-01 06:00:00', ACME, -14),
        sell('2022-02-10 10:00:00', ACME, 1, 20, 5)
      ]
    }]
  },
  {
    name: 'single split row read both ways: the sale settles it',
    files: [{
      rows: [
        deposit('2022-01-02 09:00:00', 5000),
        buy('2022-01-03 10:00:00', ACME, 10, 100),
        // 3:1 if it states the holding after, 4:1 if it states the shares added.
        singleSplitRow('2022-02-01 06:00:00', ACME, 30),
        sell('2022-03-10 10:00:00', ACME, 30, 40, 200)
      ]
    }]
  },
  {
    name: 'single split row read both ways: the prices settle it',
    files: [{
      rows: [
        deposit('2022-01-02 09:00:00', 5000),
        buy('2022-01-31 15:00:00', ACME, 10, 100),
        singleSplitRow('2022-02-01 06:00:00', ACME, 30),
        buy('2022-02-01 15:00:00', ACME, 1, 25)
      ]
    }]
  },
  {
    name: 'single split row read both ways with nothing to settle it is not applied',
    files: [{
      rows: [
        deposit('2022-01-02 09:00:00', 5000),
        buy('2022-01-03 10:00:00', ACME, 10, 100),
        singleSplitRow('2022-02-01 06:00:00', ACME, 30),
        buy('2022-04-01 10:00:00', ACME, 1, 30)
      ]
    }]
  },
  {
    name: 'single split row whose price and sale disagree is not applied',
    files: [{
      rows: [
        deposit('2022-01-02 09:00:00', 5000),
        buy('2022-01-31 15:00:00', ACME, 10, 100),
        singleSplitRow('2022-02-01 06:00:00', ACME, 30),
        sell('2022-02-01 15:00:00', ACME, 30, 25, -250)
      ]
    }]
  },
  {
    name: 'shares received, sold out, then traded again: sales are checked again',
    files: [{
      rows: [
        deposit('2023-01-02 09:00:00', 5000),
        shareMovement('Transfer in', '2023-01-02 10:00:00', ACME, 4),
        sell('2023-01-05 10:00:00', ACME, 4, 100, 80),
        buy('2023-02-01 10:00:00', ACME, 10, 50),
        sell('2023-03-01 10:00:00', ACME, 5, 60, 50),
        shareMovement('Transfer in', '2023-04-01 10:00:00', GLOBEX, 4),
        sell('2023-04-05 10:00:00', GLOBEX, 6, 100, 80)
      ]
    }]
  },
  {
    name: 'single split row of a split in the table',
    files: [{
      rows: [
        deposit('2024-05-01 09:00:00', 5000),
        buy('2024-05-02 15:00:00', NVIDIA, 2, 900, { rate: 1.08 }),
        // 10:1 read as shares added, 9:1 as the holding after: the table lists 10:1.
        singleSplitRow('2024-06-10 07:00:00', NVIDIA, 18),
        sell('2024-07-01 15:00:00', NVIDIA, 20, 120, round2((20 * 120 - 2 * 900) / 1.08), { rate: 1.08 })
      ]
    }]
  },
  {
    name: 'unusable single split row leaves the table to apply',
    files: [{
      rows: [
        deposit('2024-05-01 09:00:00', 5000),
        buy('2024-05-02 15:00:00', NVIDIA, 3, 900, { rate: 1.08 }),
        singleSplitRow('2024-06-10 07:00:00', NVIDIA, 5),
        sell('2024-07-01 15:00:00', NVIDIA, 30, 120, round2((30 * 120 - 3 * 900) / 1.08), { rate: 1.08 })
      ]
    }]
  },
  {
    name: 'single split row of a company with no trades',
    files: [{
      rows: [deposit('2022-01-02 09:00:00', 5000), singleSplitRow('2022-02-01 06:00:00', GLOBEX, 10)]
    }]
  },
  {
    name: 'Apple 2020 with a fraction of a share: count unknown after the split',
    files: [{
      rows: [
        deposit('2020-08-01 09:00:00', 5000),
        buy('2020-08-03 15:00:00', APPLE, 2.5, 400, { rate: 1.2 }),
        sell('2020-09-15 15:00:00', APPLE, 8, 120, round2(8 * 100 - 8 * (2.5 * 400 / 1.2) / 10), { rate: 1.2 })
      ]
    }]
  },
  {
    name: 'Apple 2020 with a fraction of a share, every counted share sold: closed',
    files: [{
      rows: [
        deposit('2020-08-01 09:00:00', 5000),
        buy('2020-08-03 15:00:00', APPLE, 2.5, 400, { rate: 1.2 }),
        sell('2020-09-15 15:00:00', APPLE, 10, 120, round2(10 * 100 - 2.5 * 400 / 1.2), { rate: 1.2 })
      ]
    }]
  },
  {
    name: 'Apple 2020 with whole shares: split applied as usual',
    files: [{
      rows: [
        deposit('2020-08-01 09:00:00', 5000),
        buy('2020-08-03 15:00:00', APPLE, 3, 400, { rate: 1.2 }),
        sell('2020-09-15 15:00:00', APPLE, 12, 120, 200, { rate: 1.2 })
      ]
    }]
  },
  {
    name: 'Tesla 2020 with a fraction held through both of its splits',
    files: [{
      rows: [
        deposit('2020-08-01 09:00:00', 5000),
        buy('2020-08-03 15:00:00', TESLA, 0.4, 1500, { rate: 1.2 })
      ]
    }]
  }
]

function round2(value: number): number {
  return Math.round(value * 100) / 100
}
