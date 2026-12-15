import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { compareWithReference } from './compare'

/**
 * Compares the dashboard's calculation engine with the independent Python
 * reference (`reference.py`) on real Trading 212 exports, field by field.
 *
 * Real exports hold personal data and are never committed, so the files are
 * named at run time:
 *
 *   VIZVEST_VERIFY_CSVS="a.csv;b.csv;c.csv,d.csv" npx vitest run scripts/verify
 *
 * `;` separates datasets. `,` joins files that are uploaded together and merged.
 * Without the variable the suite is skipped.
 *
 * Each dataset is compared as uploaded, and again with the user's possible
 * answers about stock splits: every suspected split confirmed at the suggested
 * ratio, every one rejected, and every split the export does not state
 * switched off.
 */

const datasets = (process.env.VIZVEST_VERIFY_CSVS ?? '')
  .split(';')
  .map((dataset) => dataset.split(',').map((file) => file.trim()).filter(Boolean))
  .filter((files) => files.length > 0)

describe.skipIf(datasets.length === 0)('engine matches the Python reference', () => {
  it.each(datasets.map((files) => [files.map((file) => path.basename(file)).join(' + '), files] as const))(
    '%s',
    (_label, files) => {
      for (const { label, found } of compareWithReference(files)) expect(found, label).toEqual([])
    }
  )
})
