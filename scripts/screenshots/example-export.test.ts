/**
 * A made-up Trading 212 export for the example screenshots in the guides.
 * Every row is invented: real tickers, but no real account, amounts or dates.
 *
 * The test checks the example builds cleanly (no partial positions, every sell
 * matching its Result), so the screenshots never show a data warning.
 * To write the CSV for scripts/screenshots/capture.mjs:
 *   VIZVEST_WRITE_EXAMPLE=1 npx vitest run scripts/screenshots/example-export.test.ts
 */
import fs from 'fs'
import path from 'path'
import { describe, expect, it } from 'vitest'
import { buildPortfolio } from '@/lib/portfolio'
import { parseTrading212Csv } from '@/lib/portfolio/parse'
import { FULL_HEADER, csv, type Row, type Security } from '@/lib/portfolio/__fixtures__/csv'

const ACCOUNT = 'GBP'
const FX_FEE = 0.0015

const VUSA: Security = { isin: 'IE00B3XXRP09', ticker: 'VUSA', name: 'Vanguard S&P 500 UCITS ETF', currency: 'GBP' }
const AAPL: Security = { isin: 'US0378331005', ticker: 'AAPL', name: 'Apple', currency: 'USD' }
const MSFT: Security = { isin: 'US5949181045', ticker: 'MSFT', name: 'Microsoft', currency: 'USD' }
const KO: Security = { isin: 'US1912161007', ticker: 'KO', name: 'Coca-Cola', currency: 'USD' }
const JNJ: Security = { isin: 'US4781601046', ticker: 'JNJ', name: 'Johnson & Johnson', currency: 'USD' }
const AMZN: Security = { isin: 'US0231351067', ticker: 'AMZN', name: 'Amazon', currency: 'USD' }

const r2 = (n: number) => Math.round(n * 100) / 100
const r4 = (n: number) => Math.round(n * 10000) / 10000

let seq = 0
const nextId = () => `EX${String(++seq).padStart(8, '0')}`

/** Average-cost ledger per ticker, the rule Trading 212's Result follows. */
const book = new Map<string, { shares: number; cost: number }>()

function usdRate(month: number): number {
  // A gentle wave between about 1.21 and 1.31 USD per GBP.
  return r4(1.26 + 0.05 * Math.sin(month / 4))
}

function trade(kind: 'buy' | 'sell', time: string, s: Security, shares: number, price: number, rate: number): Row {
  const gross = r2((shares * price) / rate)
  const fee = s.currency === ACCOUNT ? 0 : r2(gross * FX_FEE)
  const entry = book.get(s.ticker) ?? { shares: 0, cost: 0 }
  let result: number | '' = ''
  if (kind === 'buy') {
    entry.shares += shares
    entry.cost += gross
  } else {
    const avg = entry.cost / entry.shares
    result = r2(gross - avg * shares)
    entry.cost -= avg * shares
    entry.shares -= shares
  }
  book.set(s.ticker, entry)
  return {
    Action: kind === 'buy' ? 'Market buy' : 'Market sell',
    Time: time,
    ISIN: s.isin,
    Ticker: s.ticker,
    Name: s.name,
    ID: nextId(),
    'No. of shares': shares,
    'Price / share': price,
    'Currency (Price / share)': s.currency ?? ACCOUNT,
    'Exchange rate': rate,
    Result: result,
    'Currency (Result)': result === '' ? '' : ACCOUNT,
    Total: kind === 'buy' ? r2(gross + fee) : r2(gross - fee),
    'Currency (Total)': ACCOUNT,
    ...(fee > 0 ? { 'Currency conversion fee': fee, 'Currency (Currency conversion fee)': ACCOUNT } : {}),
  }
}

/** A dividend on the shares held: net in GBP, 15% US withholding tax in USD. */
function dividend(time: string, s: Security, grossPerShare: number, rate: number): Row {
  const shares = r4(book.get(s.ticker)?.shares ?? 0)
  const usd = s.currency === 'USD'
  const netPerShare = usd ? grossPerShare * 0.85 : grossPerShare
  const tax = usd ? r2(shares * grossPerShare * 0.15) : 0
  return {
    Action: 'Dividend (Dividend)',
    Time: time,
    ISIN: s.isin,
    Ticker: s.ticker,
    Name: s.name,
    'No. of shares': shares,
    'Price / share': r4(netPerShare),
    'Currency (Price / share)': s.currency ?? ACCOUNT,
    Total: r2((shares * netPerShare) / (usd ? rate : 1)),
    'Currency (Total)': ACCOUNT,
    'Withholding tax': usd ? tax : '',
    'Currency (Withholding tax)': usd ? 'USD' : '',
  }
}

const cashRow = (action: string, time: string, total: number): Row => ({
  Action: action,
  Time: time,
  ID: nextId(),
  Total: total,
  'Currency (Total)': ACCOUNT,
})

const pad = (n: number) => String(n).padStart(2, '0')

/** Two years of an imaginary long-term investor, January 2024 to November 2025. */
export function exampleRows(): Row[] {
  seq = 0
  book.clear()
  const rows: Row[] = []
  const start = { y: 2024, m: 1 }
  for (let i = 0; i < 23; i++) {
    const y = start.y + Math.floor((start.m - 1 + i) / 12)
    const m = ((start.m - 1 + i) % 12) + 1
    const d = (day: number, hh = 9, mm = 30) => `${y}-${pad(m)}-${pad(day)} ${pad(hh)}:${pad(mm)}:00`
    const rate = usdRate(i)
    const drift = 1 + i * 0.012

    rows.push(cashRow('Deposit', d(1, 8, 5), 600))
    rows.push(trade('buy', d(3, 10, 12), VUSA, r4(250 / (78 * drift)), r2(78 * drift), 1))
    if (i % 2 === 0) rows.push(trade('buy', d(9, 15, 41), AAPL, 0.5, r2(185 * drift), rate))
    if (i % 3 === 0) rows.push(trade('buy', d(12, 16, 3), MSFT, 0.3, r2(390 * drift), rate))
    if (i % 3 === 1) rows.push(trade('buy', d(14, 14, 47), KO, 2, r2(60 * (1 + i * 0.004)), rate))
    if (i % 4 === 2) rows.push(trade('buy', d(17, 15, 2), JNJ, 1, r2(155 * (1 + i * 0.003)), rate))
    if (i === 1 || i === 4) rows.push(trade('buy', d(20, 17, 30), AMZN, 1.5, r2(170 * drift), rate))
    // A few sells: one small loss, the rest gains.
    if (i === 7) rows.push(trade('sell', d(22, 18, 4), AMZN, 1, r2(160 * drift * 0.85), rate))
    if (i === 15) rows.push(trade('sell', d(21, 19, 15), AMZN, 2, r2(215 * drift), rate))
    if (i === 18) rows.push(trade('sell', d(23, 15, 55), AAPL, 1, r2(228 * drift), rate))
    if (i === 20) rows.push(trade('sell', d(19, 16, 20), MSFT, 0.3, r2(470 * drift), rate))

    // Quarterly dividends, paid in the months each company pays.
    if ([2, 5, 8, 11].includes(m) && book.get('AAPL')) rows.push(dividend(d(15, 13, 0), AAPL, 0.25, rate))
    if ([3, 6, 9, 12].includes(m) && book.get('MSFT')) rows.push(dividend(d(13, 13, 0), MSFT, 0.83, rate))
    if ([4, 7, 10, 12].includes(m) && book.get('KO')) rows.push(dividend(d(1, 13, 0), KO, 0.51, rate))
    if ([3, 6, 9, 12].includes(m) && book.get('JNJ')) rows.push(dividend(d(25, 13, 0), JNJ, 1.24, rate))
    if ([3, 6, 9, 12].includes(m) && book.get('VUSA')) rows.push(dividend(d(28, 13, 0), VUSA, 0.21, 1))
    rows.push(cashRow('Interest on cash', d(28, 23, 0), r2(0.6 + i * 0.03)))
  }
  return rows.filter((row) => row.Action !== 'Dividend (Dividend)' || Number(row['No. of shares']) > 0)
}

describe('example export for screenshots', () => {
  it('builds cleanly: no partial positions and every sell matches its Result', () => {
    const text = csv(exampleRows(), FULL_HEADER)
    const parsed = parseTrading212Csv(text)
    expect(parsed.errors).toEqual([])
    const portfolio = buildPortfolio(parsed.transactions)
    const partial = portfolio.positions.filter((p) => p.quality === 'partial').map((p) => p.id)
    expect(partial).toEqual([])
    expect(portfolio.quality.suspectedSplits).toEqual([])
    expect(portfolio.quality.history.incomplete).toBe(false)
    if (process.env.VIZVEST_WRITE_EXAMPLE) {
      const out = path.join(__dirname, 'example-export.csv')
      fs.writeFileSync(out, text + '\n')
    }
  })
})
