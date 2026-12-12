import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import {
  ACME,
  GLOBEX,
  FULL_HEADER,
  buy,
  cash,
  csv,
  deposit,
  dividend,
  sell,
  splitRows,
  type Row
} from '@/lib/portfolio/__fixtures__/csv'
import { compareWithReference, hasPython } from './compare'

/**
 * Engine and Python reference on synthetic exports: one scenario per rule,
 * so a rule is cross-checked even where no real export has a row for it.
 * Runs wherever `python3` is installed; skipped otherwise.
 *
 * Add a scenario for every rule added to `lib/portfolio/` and `reference.py`.
 */

export interface Scenario {
  name: string
  /** One entry per file uploaded together. */
  files: { rows: Row[]; header?: string[] }[]
}

const NVIDIA = { isin: 'US67066G1040', ticker: 'NVDA', name: 'NVIDIA', currency: 'USD' }

export const SCENARIOS: Scenario[] = [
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

const directory = mkdtempSync(path.join(os.tmpdir(), 'vizvest-synthetic-'))
afterAll(() => rmSync(directory, { recursive: true, force: true }))

function writeScenario(scenario: Scenario, index: number): string[] {
  const folder = path.join(directory, String(index))
  mkdirSync(folder, { recursive: true })
  return scenario.files.map((file, fileIndex) => {
    const target = path.join(folder, `export-${fileIndex}.csv`)
    writeFileSync(target, csv(file.rows, file.header))
    return target
  })
}

describe.skipIf(!hasPython())('engine matches the Python reference on synthetic exports', () => {
  it.each(SCENARIOS.map((scenario, index) => [scenario.name, scenario, index] as const))('%s', (_name, scenario, index) => {
    for (const { label, found } of compareWithReference(writeScenario(scenario, index))) expect(found, label).toEqual([])
  })
})
