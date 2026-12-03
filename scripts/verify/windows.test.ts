import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { buildPortfolio, SHARE_EPSILON, type Portfolio, type StockSplit } from '@/lib/portfolio'
import { parseTrading212Csv } from '@/lib/portfolio/parse'
import { parseTimestamp } from '@/lib/portfolio/time'

/**
 * Checks what the engine says about an incomplete file against the truth.
 *
 * Takes one real export that covers an account from its first day, cuts
 * windows out of it (as if only that stretch had been uploaded) and compares
 * each window's portfolio with the full history's:
 *
 *   VIZVEST_VERIFY_HISTORY="full.csv" npx vitest run scripts/verify/windows.test.ts
 *
 * Real exports hold personal data and are never committed. Without the
 * variable the suite is skipped.
 *
 * Where a window suspects a split, it is also read a second time with the
 * answers a user who knows the truth would give, and must then show the truth.
 *
 * Units: a window's shares are compared in the units of its last day. A split
 * from the built-in list that took effect after the window ends is applied to
 * shares still held at its end (the file is read as running up to today), and
 * the expected figure is restated the same way.
 */

const HISTORY = process.env.VIZVEST_VERIFY_HISTORY ?? ''
/** Windows start and end on month boundaries. Every third end month is tried, plus every window touching either end of the history. */
const END_STEP_MONTHS = 3
const LAST_DAY = '9999-12-31'

const relativeTolerance = (value: number) => Math.max(SHARE_EPSILON * 10, Math.abs(value) * 1e-9)

/** True when both describe the same split of one company. */
function sameSplit(a: StockSplit, b: StockSplit): boolean {
  return a.ratio === b.ratio && (a.afterDay ?? a.dayKey) <= b.dayKey && (b.afterDay ?? b.dayKey) <= a.dayKey
}

interface Finding {
  window: string
  ticker: string
  problem: string
}

describe.skipIf(HISTORY === '')('windows cut from a full history', () => {
  it('never state a split, a share count or a completeness the full history contradicts', () => {
    const parsed = parseTrading212Csv(readFileSync(HISTORY, 'utf8'))
    expect(parsed.errors).toEqual([])
    const rows = parsed.transactions
    const dayOf = (time: string) => parseTimestamp(time)?.dayKey ?? ''

    const truth: Portfolio = buildPortfolio(rows)
    // The harness needs a history that is whole. One the engine doubts cannot serve as the truth.
    expect(truth.quality.history.incomplete, 'the history given must start with the account').toBe(false)
    expect(truth.positions.filter((position) => position.quality === 'partial')).toEqual([])

    const truthSplits = new Map(truth.positions.map((position) => [position.id, position.splits]))
    const trades = truth.transactions.filter(
      (transaction) => (transaction.kind === 'buy' || transaction.kind === 'sell') && transaction.when && transaction.positionId
    )

    /** Net shares each position gained in `[from, to)`, in the units of the day before `to`. */
    const flows = (from: string, to: string) => {
      const net = new Map<string, number>()
      for (const trade of trades) {
        const day = trade.when!.dayKey
        if (day < from || day >= to) continue
        const id = trade.positionId!
        // The full history counts in today's units: undo the splits that came after the window.
        const later = (truthSplits.get(id) ?? []).filter((split) => split.dayKey >= to)
        const shares = later.reduce((units, split) => units / split.factor, trade.adjustedShares)
        net.set(id, (net.get(id) ?? 0) + (trade.kind === 'buy' ? shares : -shares))
      }
      return net
    }

    const months = [...new Set(rows.map((row) => dayOf(row.Time).slice(0, 7)).filter(Boolean))].sort()
    const bounds = [...months.map((month) => `${month}-01`), LAST_DAY]
    const lastBound = bounds.length - 1

    const findings: Finding[] = []
    let windows = 0
    let wholeHistories = 0
    let flaggedIncomplete = 0
    /** Holdings shown with no caveat at all (no banner, not partial) whose count differs from the true one. */
    let silentlyWrong = 0
    /** Suspected splits that really happened and that the window cannot prove. */
    let unprovenSplits = 0
    /** Suspected splits that were the market, not a split. */
    let cautious = 0

    for (let start = 0; start < lastBound; start++) {
      for (let end = start + 1; end <= lastBound; end++) {
        if (start !== 0 && end !== lastBound && (end - start) % END_STEP_MONTHS !== 0) continue
        const from = bounds[start]
        const to = bounds[end]
        const slice = rows.filter((row) => {
          const day = dayOf(row.Time)
          return day >= from && day < to
        })
        if (slice.length === 0) continue
        windows++

        const label = `${from} to ${to === LAST_DAY ? 'end' : to}`
        const fromAccountStart = start === 0
        const inWindow = flows(from, to)
        const untilEnd = flows('', to)

        /** Compares one reading of the window with the truth. Returns the suspected splits that really happened. */
        const check = (portfolio: Portfolio, reading: string) => {
          const where = reading ? `${label} (${reading})` : label
          const { incomplete } = portfolio.quality.history
          // A window that begins with the account holds its whole history up to its end.
          if (fromAccountStart && incomplete) {
            findings.push({ window: where, ticker: '', problem: 'history reported incomplete although it starts with the account' })
          }

          const realSuspects = new Set<string>()
          for (const suspected of portfolio.quality.suspectedSplits) {
            const real = (truthSplits.get(suspected.positionId) ?? []).find(
              (split) => (split.afterDay ?? split.dayKey) <= suspected.dayKey && suspected.afterDay <= split.dayKey
            )
            if (!real) continue
            realSuspects.add(suspected.id)
            if (suspected.suggested.ratio !== real.ratio) {
              findings.push({ window: where, ticker: suspected.ticker, problem: `suggests ${suspected.suggested.ratio} for a ${real.ratio} split` })
            }
          }

          for (const position of portfolio.positions) {
            const known = truthSplits.get(position.id) ?? []
            let restated = 1
            for (const split of position.splits) {
              if (split.dayKey >= to) {
                // Took effect after the window: can only come from the built-in list.
                if (split.source === 'known') restated *= split.factor
                else findings.push({ window: where, ticker: position.ticker, problem: `${split.source} split ${split.ratio} dated after the file ends` })
              } else if (!known.some((real) => sameSplit(real, split))) {
                findings.push({ window: where, ticker: position.ticker, problem: `split ${split.ratio} (${split.source}, ${split.dayKey}) did not happen` })
              }
            }

            if (position.quality === 'partial') {
              // Held back for a price change: right when a split really happened there, cautious when not.
              const heldBack = position.partialReason === 'jump'
              if (fromAccountStart && !heldBack) {
                findings.push({ window: where, ticker: position.ticker, problem: `marked partial (${position.partialReason}) with its whole history present` })
              }
              continue
            }
            if (position.buyCount + position.sellCount === 0) continue

            // What the file's trades add up to must be right in the units shown, banner or not.
            const counted = (inWindow.get(position.id) ?? 0) * restated
            if (Math.abs(position.netShareFlow - counted) > relativeTolerance(counted)) {
              findings.push({
                window: where,
                ticker: position.ticker,
                problem: `shares in the file counted as ${position.netShareFlow}, truly ${counted}`
              })
            }

            const held = (untilEnd.get(position.id) ?? 0) * restated
            const wrong = Math.abs(position.shares - held) > relativeTolerance(held)
            if (wrong && fromAccountStart) {
              findings.push({ window: where, ticker: position.ticker, problem: `holds ${held}, shown ${position.shares}` })
            } else if (wrong && !incomplete) {
              silentlyWrong++
            }
          }
          return realSuspects
        }

        const portfolio = buildPortfolio(slice)
        if (fromAccountStart) wholeHistories++
        if (portfolio.quality.history.incomplete) flaggedIncomplete++
        const { suspectedSplits } = portfolio.quality
        if (suspectedSplits.length === 0) {
          check(portfolio, '')
          continue
        }

        // The user's part: confirm the splits that happened, reject the price moves. The result must be the truth.
        const real = check(portfolio, '')
        unprovenSplits += real.size
        cautious += suspectedSplits.length - real.size
        const answered = buildPortfolio(slice, undefined, {
          answers: suspectedSplits.map((split) => ({ id: split.id, factor: real.has(split.id) ? split.suggested.factor : null })),
          switchedOff: []
        })
        for (const position of answered.positions) {
          if (position.partialReason === 'jump') {
            findings.push({ window: label, ticker: position.ticker, problem: 'still waits for confirmation after every suspected split was answered' })
          }
        }
        check(answered, 'answered')
      }
    }

    // What a file cannot prove is reported, not asserted: a window that hides its gaps perfectly is possible.
    console.info(
      `${windows} windows: ${wholeHistories} start with the account, ` +
        `${flaggedIncomplete} of the other ${windows - wholeHistories} flagged as incomplete, ` +
        `${silentlyWrong} holdings shown without any caveat and wrong. ` +
        `Suspected splits put to the user: ${unprovenSplits} real splits the window cannot prove, ${cautious} market moves.`
    )
    expect(findings).toEqual([])
  }, 600_000)
})
