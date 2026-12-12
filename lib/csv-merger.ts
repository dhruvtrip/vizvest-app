import type { Trading212Transaction } from '@/types/trading212'
import { classifyAction, isCapitalReturn, isDividendAdjustment } from '@/lib/transaction-utils'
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

/**
 * A transaction that two files hold under the same `ID` with different
 * details. The copy in the first file is the one kept.
 */
export interface ConflictingDuplicate {
  id: string
  /** Every file holding a copy, in upload order. The first one's copy is kept. */
  fileNames: string[]
  /** What differs from the copy kept, in `COMPARED_FIELDS` order: `total`, `fees`, … */
  fields: string[]
}

export interface MergeResult {
  merged: Trading212Transaction[]
  duplicatesRemoved: number
  /** Rows kept once although their copies differ. Oldest-uploaded copy kept. */
  conflictingDuplicates: ConflictingDuplicate[]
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

const upper = (value: unknown) => (typeof value === 'string' ? value.trim().toUpperCase() : '')

/**
 * What a row's action means for the figures. Dividend labels differ between
 * exports of the same payment (`Dividend (Ordinary)`, `Dividend (Dividend)`),
 * so for dividends only what changes how the row is counted is compared.
 */
function actionMeaning(transaction: Trading212Transaction): string {
  const action = typeof transaction.Action === 'string' ? transaction.Action.trim().toLowerCase().replace(/\s+/g, ' ') : ''
  if (classifyAction(action) !== 'dividend') return action
  if (isCapitalReturn(action)) return 'dividend:capital'
  return isDividendAdjustment(action) ? 'dividend:adjustment' : 'dividend:income'
}

/** The fields compared between two copies of a row, each with how to read it. */
const COMPARED_FIELDS: [field: string, read: (transaction: Trading212Transaction) => unknown][] = [
  ['action', actionMeaning],
  ['time', (transaction) => parseTimestamp(transaction.Time)?.iso ?? transaction.Time ?? ''],
  ['shares', (transaction) => transaction['No. of shares']],
  ['price', (transaction) => transaction['Price / share']],
  ['result', (transaction) => transaction.Result],
  ['total', (transaction) => transaction.Total],
  [
    'currency',
    (transaction) =>
      ['Currency (Price / share)', 'Currency (Result)', 'Currency (Total)', 'Currency (Withholding tax)']
        .map((column) => upper(transaction[column as keyof Trading212Transaction]))
        .join('|')
  ],
  [
    'fees',
    (transaction) =>
      (transaction.fees ?? [])
        .map((fee) => `${fee.name}|${fee.amount}|${upper(fee.currency)}`)
        .sort()
        .join(';')
  ],
  ['withholding tax', (transaction) => transaction['Withholding tax']]
]

/** Fields in which two copies of a row differ, in `COMPARED_FIELDS` order. */
export function differingFields(kept: Trading212Transaction, other: Trading212Transaction): string[] {
  return COMPARED_FIELDS.filter(([, read]) => read(kept) !== read(other)).map(([field]) => field)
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
 * which one to keep when they disagree, and every row with an `ID` whose
 * copies differ (`conflictingDuplicates`): Trading 212 sometimes restates a
 * transaction, and the first copy is kept whichever is right. The two halves
 * of a stock split may share an `ID`; they are never compared with each other.
 */
export function mergeAndDedupe(files: ParsedFile[]): MergeResult {
  const merged: Trading212Transaction[] = []
  /** ID key → the copy kept, and the conflict found so far. */
  const seenIds = new Map<string, { kept: Trading212Transaction; conflict: ConflictingDuplicate }>()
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
        const seen = seenIds.get(key)
        if (!seen) {
          const conflict = { id: transaction.ID?.trim() ?? '', fileNames: [file.fileName], fields: [] }
          seenIds.set(key, { kept: transaction, conflict })
          merged.push(transaction)
          continue
        }
        const { conflict } = seen
        if (!conflict.fileNames.includes(file.fileName)) conflict.fileNames.push(file.fileName)
        const differing = new Set([...conflict.fields, ...differingFields(seen.kept, transaction)])
        conflict.fields = COMPARED_FIELDS.map(([field]) => field).filter((field) => differing.has(field))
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
    conflictingDuplicates: [...seenIds.values()].flatMap(({ conflict }) => (conflict.fields.length > 0 ? [conflict] : [])),
    perFileBaseCurrencies,
    uniqueBaseCurrencies: [...new Set(perFileBaseCurrencies.map((file) => file.baseCurrency))],
    fileCount: files.length,
    totalRowsBeforeDedupe
  }
}
