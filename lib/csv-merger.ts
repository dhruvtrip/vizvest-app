import type { Trading212Transaction } from '@/types/trading212'
import { classifyAction } from '@/lib/transaction-utils'
import { detectBaseCurrency } from '@/lib/portfolio/normalize'
import { parseTimestamp } from '@/lib/portfolio/time'

export interface ParsedFile {
  fileName: string
  data: Trading212Transaction[]
}

export interface PerFileBaseCurrency {
  fileName: string
  baseCurrency: string
  rowCount: number
}

export interface MergeResult {
  merged: Trading212Transaction[]
  duplicatesRemoved: number
  perFileBaseCurrencies: PerFileBaseCurrency[]
  uniqueBaseCurrencies: string[]
  fileCount: number
  totalRowsBeforeDedupe: number
}

/**
 * A key that is the same for the same transaction in two exports.
 *
 * Trading 212 gives most rows a unique `ID`. Rows without one (some dividend
 * rows, older exports) are identified by the fields that describe them. The
 * time is normalised first, because exports write the same instant as
 * `2024-09-08 01:01:57` or `2024-09-08 01:01:57+00:00`. Dividend rows are
 * matched by kind, because the label of the same payment differs between
 * exports (`Dividend (Ordinary)`, `Dividend (Dividend)`).
 *
 * The two rows of a stock split (`Stock split close` and `open`) may share an
 * `ID`, so the action is part of their key.
 */
export function dedupeKey(transaction: Trading212Transaction): string {
  const kind = classifyAction(transaction.Action)
  const id = transaction.ID
  if (typeof id === 'string' && id.trim().length > 0) {
    return kind === 'split-close' || kind === 'split-open' ? `id:${id.trim()}|${kind}` : `id:${id.trim()}`
  }

  const parts = [
    parseTimestamp(transaction.Time)?.iso ?? transaction.Time ?? '',
    kind === 'dividend' ? 'dividend' : (transaction.Action ?? ''),
    transaction.Ticker ?? '',
    transaction['No. of shares'] ?? '',
    transaction.Total ?? '',
    transaction['Currency (Total)'] ?? ''
  ]
  return `composite:${parts.join('|')}`
}

/**
 * Merges several Trading 212 exports into one list without double counting.
 *
 * - A row with an `ID` is kept once, however many times it appears.
 * - A row without an `ID` is a duplicate only of the same row in another
 *   file. Two identical ID-less rows inside one file are two real
 *   transactions (two equal dividend payments in the same second, say), so
 *   the merged list keeps as many as the file that has the most.
 *
 * Also reports each file's base currency, so the caller can ask the user
 * which one to keep when they disagree.
 */
export function mergeAndDedupe(files: ParsedFile[]): MergeResult {
  const merged: Trading212Transaction[] = []
  const seenIds = new Set<string>()
  /** ID-less key → how many of it the merged list already holds. */
  const kept = new Map<string, number>()
  const perFileBaseCurrencies: PerFileBaseCurrency[] = []
  let totalRowsBeforeDedupe = 0

  for (const file of files) {
    perFileBaseCurrencies.push({
      fileName: file.fileName,
      baseCurrency: detectBaseCurrency(file.data),
      rowCount: file.data.length
    })
    totalRowsBeforeDedupe += file.data.length

    const inThisFile = new Map<string, number>()
    for (const transaction of file.data) {
      const key = dedupeKey(transaction)
      if (key.startsWith('id:')) {
        if (seenIds.has(key)) continue
        seenIds.add(key)
        merged.push(transaction)
        continue
      }
      const occurrence = (inThisFile.get(key) ?? 0) + 1
      inThisFile.set(key, occurrence)
      if (occurrence > (kept.get(key) ?? 0)) {
        kept.set(key, occurrence)
        merged.push(transaction)
      }
    }
  }

  return {
    merged,
    duplicatesRemoved: totalRowsBeforeDedupe - merged.length,
    perFileBaseCurrencies,
    uniqueBaseCurrencies: [...new Set(perFileBaseCurrencies.map((file) => file.baseCurrency))],
    fileCount: files.length,
    totalRowsBeforeDedupe
  }
}
