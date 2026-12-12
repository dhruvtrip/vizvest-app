import Papa from 'papaparse'
import type { FeeEntry, Trading212Transaction } from '@/types/trading212'
import { classifyAction, type TransactionKind } from '@/lib/transaction-utils'
import { parseTimestamp } from './time'

/**
 * Reading a Trading 212 history export.
 *
 * Every cell is read as text and converted here, column by column. Nothing is
 * left to a CSV library's type guessing: a ticker such as `888` or `TRUE` must
 * stay a ticker.
 */

/** PapaParse options for a Trading 212 export. Use these everywhere a file is read. */
export const PAPA_OPTIONS = {
  header: true,
  dynamicTyping: false,
  skipEmptyLines: 'greedy'
} as const

const NUMERIC_COLUMNS = [
  'No. of shares',
  'Price / share',
  'Exchange rate',
  'Result',
  'Total',
  'Withholding tax',
  'Charge amount',
  'Currency conversion from amount',
  'Currency conversion to amount'
] as const

const TEXT_COLUMNS = ['Action', 'ISIN', 'Ticker', 'Name', 'Notes', 'ID'] as const

/** Money columns that are not fees, even though they carry a currency. */
const NOT_A_FEE = new Set([
  'Price / share',
  'Result',
  'Total',
  'Withholding tax',
  'Charge amount',
  'Currency conversion from amount',
  'Currency conversion to amount'
])

/** Fee, commission and transaction-tax columns are recognised by name, so new ones are picked up without a code change. */
const FEE_NAME = /\b(fee|fees|tax|duty|levy|commission)\b/i

const REQUIRED_COLUMNS = ['Action', 'Time', 'Total'] as const

/** Kinds of row whose amount is used, and so must be readable. */
const MONEY_KINDS: ReadonlySet<TransactionKind> = new Set([
  'buy',
  'sell',
  'dividend',
  'deposit',
  'withdrawal',
  'interest',
  'adjustment'
])

const MAX_ERRORS_SHOWN = 10

interface Column {
  /** Header exactly as it appears in the file. */
  source: string
  /** Canonical column name, for example `Total` for `Total (EUR)`. */
  name: string
  /** Currency stated in the header itself, as older exports do: `Total (EUR)`. */
  headerCurrency?: string
}

export interface ParseResult {
  transactions: Trading212Transaction[]
  errors: string[]
}

/**
 * Maps the file's headers onto canonical column names.
 * Handles `Time (UTC)` and the older `Total (EUR)` style where the currency
 * lives in the header instead of a `Currency (Total)` column.
 */
export function readColumns(headers: string[]): Column[] {
  return headers.map((source) => {
    const header = source.replace(/^﻿/, '').trim()
    if (/^time\b/i.test(header)) return { source, name: 'Time' }
    const match = /^(.+?)\s*\(([A-Z]{3})\)$/.exec(header)
    if (match && !/^currency\s*\(/i.test(header)) {
      return { source, name: match[1].trim(), headerCurrency: match[2] }
    }
    return { source, name: header }
  })
}

/** Checks that the file has the columns every calculation depends on. */
export function validateColumns(headers: string[]): string[] {
  if (!headers || headers.length === 0) {
    return ['CSV file has no headers. Please ensure you are uploading a valid Trading 212 export.']
  }
  const columns = readColumns(headers)
  const names = new Set(columns.map((column) => column.name))
  const missing: string[] = REQUIRED_COLUMNS.filter((name) => !names.has(name))
  const totalHasCurrency =
    names.has('Currency (Total)') || columns.some((column) => column.name === 'Total' && column.headerCurrency)
  if (names.has('Total') && !totalHasCurrency) missing.push('Currency (Total)')
  if (missing.length === 0) return []
  return [
    `Missing required columns: ${missing.join(', ')}. ` +
      'Please ensure you are uploading a Trading 212 CSV export.'
  ]
}

/** A plain decimal number, or undefined for an empty or non-numeric cell such as "Not available". */
export function parseNumber(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined
  if (typeof value !== 'string') return undefined
  const text = value.trim()
  if (!/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(text)) return undefined
  const parsed = Number(text)
  return Number.isFinite(parsed) ? parsed : undefined
}

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : value == null ? '' : String(value).trim())

function toTransaction(row: Record<string, unknown>, columns: Column[]): Trading212Transaction {
  const cell = new Map<string, unknown>()
  const headerCurrency = new Map<string, string>()
  for (const column of columns) {
    cell.set(column.name, row[column.source])
    if (column.headerCurrency) headerCurrency.set(column.name, column.headerCurrency)
  }
  const currencyOf = (name: string): string =>
    (text(cell.get(`Currency (${name})`)) || headerCurrency.get(name) || '').toUpperCase()

  const transaction: Record<string, unknown> = {}
  for (const name of TEXT_COLUMNS) {
    const value = text(cell.get(name))
    if (value || name === 'Action') transaction[name] = value
  }

  const when = parseTimestamp(text(cell.get('Time')))
  transaction.Time = when ? when.iso : text(cell.get('Time'))

  for (const name of NUMERIC_COLUMNS) {
    const value = parseNumber(cell.get(name))
    if (value !== undefined) transaction[name] = value
  }
  const withCurrency = [
    'Price / share',
    'Result',
    'Total',
    'Withholding tax',
    'Currency conversion from amount',
    'Currency conversion to amount'
  ] as const
  for (const name of withCurrency) {
    const currency = currencyOf(name)
    if (currency) transaction[`Currency (${name})`] = currency
  }

  const fees: FeeEntry[] = []
  for (const column of columns) {
    const { name } = column
    // `Currency (X)` columns name a currency; `Currency conversion fee` is itself a fee.
    if (NOT_A_FEE.has(name) || !FEE_NAME.test(name) || /^currency\s*\(/i.test(name)) continue
    const amount = parseNumber(cell.get(name))
    if (amount === undefined || amount === 0) continue
    fees.push({ name, amount: Math.abs(amount), currency: currencyOf(name) })
  }
  transaction.fees = fees

  const conversionFee = parseNumber(cell.get('Currency conversion fee'))
  if (conversionFee !== undefined) {
    transaction['Currency conversion fee'] = conversionFee
    const currency = currencyOf('Currency conversion fee')
    if (currency) transaction['Currency (Currency conversion fee)'] = currency
  }

  return transaction as unknown as Trading212Transaction
}

/** Checks one converted row. `rowIndex` is zero-based over the data rows. */
export function validateTransaction(transaction: Partial<Trading212Transaction>, rowIndex: number): string[] {
  const row = `Row ${rowIndex + 1}`
  if (!transaction.Action || typeof transaction.Action !== 'string') {
    return [`${row}: Missing or invalid Action`]
  }

  const kind = classifyAction(transaction.Action)
  if (!MONEY_KINDS.has(kind)) return []

  const errors: string[] = []
  if (!parseTimestamp(transaction.Time)) {
    errors.push(`${row}: Missing or invalid Time`)
  }

  if (kind === 'buy' || kind === 'sell') {
    if (!transaction.Ticker && !transaction.ISIN) {
      errors.push(`${row}: Missing or invalid Ticker`)
    }
    const shares = transaction['No. of shares']
    if (typeof shares !== 'number' || !(shares > 0)) {
      errors.push(`${row}: Invalid number of shares (must be positive number)`)
    }
    if (typeof transaction['Price / share'] !== 'number') {
      errors.push(`${row}: Invalid price per share`)
    }
  }

  if (typeof transaction.Total !== 'number') {
    errors.push(`${row}: Invalid total amount`)
  }
  return errors
}

/** Converts the rows PapaParse returned (all text) into validated transactions. */
export function buildTransactions(rows: Record<string, unknown>[], headers: string[]): ParseResult {
  const columnErrors = validateColumns(headers)
  if (columnErrors.length > 0) return { transactions: [], errors: columnErrors }
  if (rows.length === 0) return { transactions: [], errors: ['CSV file contains no transaction data.'] }

  const columns = readColumns(headers)
  const transactions = rows.map((row) => toTransaction(row, columns))

  const errors: string[] = []
  transactions.forEach((transaction, index) => {
    errors.push(...validateTransaction(transaction, index))
  })
  if (errors.length > MAX_ERRORS_SHOWN) {
    const hidden = errors.length - MAX_ERRORS_SHOWN
    errors.length = MAX_ERRORS_SHOWN
    errors.push(`...and ${hidden} more errors`)
  }

  // Rows whose amount is never used may leave Total empty; keep the type honest.
  for (const transaction of transactions) {
    if (typeof transaction.Total !== 'number') transaction.Total = 0
    if (typeof transaction['Currency (Total)'] !== 'string') transaction['Currency (Total)'] = ''
  }

  return { transactions: errors.length > 0 ? [] : transactions, errors }
}

/** Parses the text of a Trading 212 export. */
export function parseTrading212Csv(csvText: string): ParseResult {
  const parsed = Papa.parse<Record<string, unknown>>(csvText, PAPA_OPTIONS)
  return buildTransactions(parsed.data, parsed.meta.fields ?? [])
}
