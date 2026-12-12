import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { csv } from '@/lib/portfolio/__fixtures__/csv'
import { compareWithReference, hasPython } from './compare'
import { BASE_SCENARIOS, COMBINED_SCENARIOS, type Scenario } from './scenarios/base'
import { INCOME_AND_CASH_SCENARIOS } from './scenarios/income-and-cash'
import { SHARE_MOVEMENT_SCENARIOS } from './scenarios/share-movements'

/**
 * Engine and Python reference on synthetic exports: one scenario per rule,
 * so a rule is cross-checked even where no real export has a row for it.
 * Runs wherever `python3` is installed; skipped otherwise.
 *
 * Add a scenario for every rule added to `lib/portfolio/` and `reference.py`,
 * in the file under `scenarios/` for its area.
 */

const SCENARIOS: Scenario[] = [...BASE_SCENARIOS, ...SHARE_MOVEMENT_SCENARIOS, ...INCOME_AND_CASH_SCENARIOS, ...COMBINED_SCENARIOS]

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
