import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { mergeAndDedupe } from '@/lib/csv-merger'
import { buildPortfolio, type SplitDecisions } from '@/lib/portfolio'
import { parseTrading212Csv } from '@/lib/portfolio/parse'
import { summarize } from './summary'

/**
 * Runs the engine and the independent Python reference (`reference.py`) on the
 * same export files and lists every field where they disagree.
 */

const TOLERANCE = 1e-6
const REFERENCE = path.resolve(__dirname, 'reference.py')

/** Every path at which the two values disagree. */
export function differences(engine: unknown, reference: unknown, at = ''): string[] {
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

export interface Comparison {
  /** `as uploaded`, `suspected splits confirmed`, … */
  label: string
  /** Fields that disagree. Empty when the engine and the reference agree. */
  found: string[]
}

/** True when `python3` can be run here. */
export function hasPython(): boolean {
  try {
    execFileSync('python3', ['--version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

/**
 * Compares the engine with the reference on files uploaded together: as
 * uploaded, and again with the user's possible answers about stock splits
 * (every suspected split confirmed at the suggested ratio, every one rejected,
 * every split the export does not state switched off).
 */
export function compareWithReference(files: string[]): Comparison[] {
  const parsed = files.map((file) => {
    const result = parseTrading212Csv(readFileSync(file, 'utf8'))
    if (result.errors.length > 0) throw new Error(`parsing ${path.basename(file)}: ${result.errors.join('; ')}`)
    return { fileName: path.basename(file), data: result.transactions }
  })
  const merge = parsed.length > 1 ? mergeAndDedupe(parsed) : null
  const rows = merge ? merge.merged : parsed[0].data
  // Copies of a row that disagree, as the merge reports them: the reference adds the same field.
  const mergeSummary = { conflictingDuplicates: merge?.conflictingDuplicates ?? [] }

  const compare = (label: string, decisions?: SplitDecisions): Comparison => {
    // JSON round trip, so both sides are plain data (undefined dropped, as in the reference's output).
    const engine = JSON.parse(JSON.stringify({ ...summarize(rows, undefined, decisions), merge: mergeSummary }))
    const options = decisions ? ['--decisions', JSON.stringify(decisions)] : []
    const reference = JSON.parse(
      execFileSync('python3', ['-I', '-B', REFERENCE, ...options, ...files], {
        encoding: 'utf8',
        maxBuffer: 256 * 1024 * 1024
      })
    )
    return { label, found: differences(engine, reference) }
  }

  const comparisons = [compare('as uploaded')]
  const { suspectedSplits, appliedSplits } = buildPortfolio(rows).quality
  if (suspectedSplits.length > 0) {
    comparisons.push(
      compare('suspected splits confirmed', {
        answers: suspectedSplits.map((split) => ({ id: split.id, factor: split.suggested.factor })),
        switchedOff: []
      }),
      compare('suspected splits rejected', {
        answers: suspectedSplits.map((split) => ({ id: split.id, factor: null })),
        switchedOff: []
      })
    )
  }
  const switchable = appliedSplits.flatMap(({ positionId, source, factor, afterDay, dayKey }) =>
    source === 'known' || source === 'inferred' ? [{ positionId, factor, afterDay, dayKey }] : []
  )
  if (switchable.length > 0) comparisons.push(compare('applied splits switched off', { answers: [], switchedOff: switchable }))
  return comparisons
}
