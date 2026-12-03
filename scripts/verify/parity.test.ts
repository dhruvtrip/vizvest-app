import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { mergeAndDedupe } from '@/lib/csv-merger'
import { parseTrading212Csv } from '@/lib/portfolio/parse'
import { summarize } from './summary'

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
 */

const TOLERANCE = 1e-6
const REFERENCE = path.resolve(__dirname, 'reference.py')

const datasets = (process.env.VIZVEST_VERIFY_CSVS ?? '')
  .split(';')
  .map((dataset) => dataset.split(',').map((file) => file.trim()).filter(Boolean))
  .filter((files) => files.length > 0)

/** Every path at which the two values disagree. */
function differences(engine: unknown, reference: unknown, at = ''): string[] {
  if (typeof engine === 'number' && typeof reference === 'number') {
    const scale = Math.max(1, Math.abs(engine), Math.abs(reference))
    return Math.abs(engine - reference) <= TOLERANCE * scale ? [] : [`${at}: engine ${engine}, reference ${reference}`]
  }
  if (Array.isArray(engine) && Array.isArray(reference)) {
    const found: string[] = []
    if (engine.length !== reference.length) {
      found.push(`${at}: engine has ${engine.length} items, reference has ${reference.length}`)
    }
    for (let index = 0; index < Math.min(engine.length, reference.length); index++) {
      found.push(...differences(engine[index], reference[index], `${at}[${index}]`))
    }
    return found
  }
  if (engine && reference && typeof engine === 'object' && typeof reference === 'object') {
    const left = engine as Record<string, unknown>
    const right = reference as Record<string, unknown>
    const found: string[] = []
    for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) {
      const next = at ? `${at}.${key}` : key
      if (!(key in left)) found.push(`${next}: missing from engine`)
      else if (!(key in right)) found.push(`${next}: missing from reference`)
      else found.push(...differences(left[key], right[key], next))
    }
    return found
  }
  return engine === reference ? [] : [`${at}: engine ${JSON.stringify(engine)}, reference ${JSON.stringify(reference)}`]
}

describe.skipIf(datasets.length === 0)('engine matches the Python reference', () => {
  it.each(datasets.map((files) => [files.map((file) => path.basename(file)).join(' + '), files] as const))(
    '%s',
    (_label, files) => {
      const parsed = files.map((file) => {
        const result = parseTrading212Csv(readFileSync(file, 'utf8'))
        expect(result.errors, `parsing ${path.basename(file)}`).toEqual([])
        return { fileName: path.basename(file), data: result.transactions }
      })
      const rows = parsed.length > 1 ? mergeAndDedupe(parsed).merged : parsed[0].data

      // JSON round trip, so both sides are plain data (undefined dropped, as in the reference's output).
      const engine = JSON.parse(JSON.stringify(summarize(rows)))
      const reference = JSON.parse(
        execFileSync('python3', ['-I', REFERENCE, ...files], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
      )

      expect(differences(engine, reference)).toEqual([])
    }
  )
})
