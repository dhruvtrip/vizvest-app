import type { NormalizedTransaction } from '@/types/trading212'
import { classifyAction } from '@/lib/transaction-utils'
import { knownSecurityForIsin } from './known-splits'
import { resultInBase } from './normalize'
import { compareText } from './text'
import { parseTimestamp } from './time'
import type {
  Listing,
  PartialReason,
  PriceJump,
  ShareMovementKind,
  SplitDecisions,
  SplitSource,
  StockSplit
} from './types'

/**
 * The share ledger.
 *
 * Trading 212 reports the profit of each sell in the Result column, computed
 * at average cost per listing (one ISIN in one price currency), before fees:
 *
 *   Result = (Total + fees) − shares sold × average cost
 *   average cost = Σ (Total − fees) of buys ÷ shares held
 *
 * Replaying a listing's trades the same way reproduces every Result to the
 * cent, which makes the Result column a check on the share count.
 *
 * Stock splits change the share count without a trade. They come from three
 * places, in this order of trust:
 *
 * 1. Split rows in the export: close/open pairs (splits from about December
 *    2024), and the single `Stock split` row of older exports where the
 *    holding before it settles the ratio (`singleRowRatio`).
 * 2. The built-in table (`known-splits.ts`) for older splits, which exports
 *    do not record. A listed split is dropped when it would stop a sale from
 *    matching its Result.
 * 3. Inference, for anything else: a split is accepted only when the price
 *    jumps by its ratio between two trades, every sale of the listing then
 *    matches its Result, the sales it explains are large enough to pin the
 *    average cost, and no other ratio fits.
 *
 * A split is a property of the company, so one found on a listing is applied
 * to its other listings too. When sales still do not match, the listing is
 * marked partial; nothing is guessed.
 *
 * A price that changes several times over between two neighbouring trades may
 * be a split that none of the three sources knows. It is never applied on that
 * evidence alone: the listing is marked partial (`jump`) and the change is
 * handed to the user as a suspected split. Their answers (`SplitDecisions`)
 * come back in: a confirmed split is applied, a rejected one is dropped, and a
 * split from the table or from inference can be switched off.
 *
 * Shares can also move without a trade (`ShareMovementKind`). They change the
 * share count of their listing like a buy or a sell, but carry no price and no
 * profit: they never count as price evidence for a split, and no Result is
 * checked against them.
 * - Shares received (stock distribution, spin-off, transfer in) have no cost in
 *   the file. Until the listing's holding is next sold out, its average cost is
 *   unknown and its sales are not checked against their Result. The listing is
 *   partial (`corporate-action`).
 * - A transfer out removes shares at average cost, as Trading 212 does; nothing
 *   is realised and the average cost of what is left is unchanged.
 * - A takeover paid in shares (a sell at price 0 for a total of 0) removes the
 *   shares and realises nothing. What replaced them is not linked to them in
 *   the file, so the listing is partial (`corporate-action`).
 */

/** Largest difference accepted between a replayed profit and the Result column, in base currency. */
export const RESULT_TOLERANCE = 0.03

/** Balances smaller than this are zero. Trading 212 share quantities carry at most 10 decimals. */
export const SHARE_EPSILON = 1e-7

/**
 * What the sales that prove an inferred split must have cost in total. Below
 * this the tolerance is too large a part of the amounts for a match to mean
 * anything: any ratio fits a sale of a few cents.
 */
export const MIN_SPLIT_EVIDENCE = 100 * RESULT_TOLERANCE

/**
 * Ratios tried when inferring a split: every whole number from 2 to 100, and
 * their reciprocals.
 *
 * 3:2 is left to the built-in list. Its price jump is small enough to sit
 * between almost any two trades, so in a file that starts part-way through an
 * account it can be made to explain what are really missing purchases
 * (`scripts/verify/windows.test.ts` found that on real history).
 */
const SPLIT_FACTORS: number[] = (() => {
  const forward: number[] = []
  for (let n = 2; n <= 100; n++) forward.push(n)
  return forward.flatMap((factor) => [factor, 1 / factor])
})()

/** How far the price jump between two trades may sit from an inferred split's ratio (as a multiple). */
const PRICE_BAND = 1.5

/**
 * A price that changes at least this many times over between two trades no
 * more than `PRICE_JUMP_MAX_GAP_DAYS` apart is treated as a possible split the
 * file does not record. Markets rarely move that far that fast; splits do it
 * overnight. Unless a later sale rules the split out, the share count is not
 * presented as known.
 */
export const PRICE_JUMP_MIN_RATIO = 4
export const PRICE_JUMP_MAX_GAP_DAYS = 45

const MAX_INFERRED_SPLITS = 5

const MS_PER_DAY = 86_400_000

/**
 * A listed split takes effect at 02:00 UTC on its effective date: after US
 * extended hours of the day before (over by 01:00 UTC) and before any
 * European venue opens (06:00 UTC at the earliest).
 */
const KNOWN_SPLIT_CUTOFF = '02:00:00'

/**
 * Around a listed split, a trade's side is read from its price, not its date:
 * secondary venues can switch to the split-adjusted price days late.
 */
const GUARD_BEFORE_MS = MS_PER_DAY
const GUARD_AFTER_MS = 7 * MS_PER_DAY
/** Ratios closer to 1 than this move the price too little for it to say which side a trade is on. */
const GUARD_MIN_RATIO = 1.5

/** A listed split within this many days of a split row in the export is the same split; the export wins. */
const EXPORT_SHADOW_MS = 7 * MS_PER_DAY

/** The two rows of a split in the export are written within about a second of each other. */
const SPLIT_PAIR_WINDOW_MS = 60_000

interface Trade {
  /** Index into the transactions array. */
  index: number
  /** True for rows that add shares: buys, and shares received without a trade. */
  isBuy: boolean
  /** How the shares move when the row is not a trade; null for a buy or a sell. Such a row has price and amount 0. */
  movement: ShareMovementKind | null
  shares: number
  price: number
  /** Buys: cost before fees. Sells: proceeds before fees. */
  amount: number
  /** Sells: the Result column in base currency, when usable. */
  result: number | null
  dayKey: string
  sortKey: number
  inBaseCurrency: boolean
}

interface Replay {
  shares: number
  cost: number
  /** Shares sold beyond what was held, in the units of the time. */
  shortfalls: { tradeIndex: number; shares: number }[]
  /** Index (in the listing's trades) of each sell that does not match its Result. */
  mismatches: number[]
  sellsChecked: number
  sellsMatched: number
  /** Index of each sell that matches its Result → the average cost of the shares it sold. */
  matchedCost: Map<number, number>
  /** Index of the first sell that failed (shortfall or mismatch), or -1. */
  firstBad: number
  /** Index of the last sell that matched before `firstBad`, or -1. */
  lastGoodBeforeBad: number
  /** True once shares were received without a trade or given up in a takeover: the cost basis is not in the file. */
  corporateAction: boolean
  /** Position of each split → the shares held just before it was applied. */
  heldBeforeSplit: Map<number, number>
}

/** Position in a listing's trades → the factor applied to the holding just before that trade. */
type SplitMap = Map<number, number>

/** A split placed in a listing: applied to the holding just before trade `position` (`trades.length`: after the last trade). */
interface PlacedSplit {
  position: number
  factor: number
  ratio: string
  source: SplitSource
  dayKey: string
  afterDay: string | null
  /** A split of the table at which Trading 212 paid fractions of a share out in cash. */
  fractionsPaidOut?: boolean
}

/** A split whose time is known: from the export or the built-in table. */
interface TimedSplit {
  sortKey: number
  dayKey: string
  factor: number
  ratio: string
  source: 'export' | 'known'
  fractionsPaidOut?: boolean
}

function toMap(splits: Iterable<{ position: number; factor: number }>): SplitMap {
  const map: SplitMap = new Map()
  for (const split of splits) map.set(split.position, (map.get(split.position) ?? 1) * split.factor)
  return map
}

function replay(trades: Trade[], splits: SplitMap): Replay {
  let shares = 0
  let cost = 0
  // False while shares received without a trade are held: their cost is not in the file.
  let costKnown = true
  let corporateAction = false
  const heldBeforeSplit = new Map<number, number>()
  const shortfalls: Replay['shortfalls'] = []
  const mismatches: number[] = []
  const matchedCost = new Map<number, number>()
  let sellsChecked = 0
  let firstBad = -1
  let lastGood = -1
  let lastGoodBeforeBad = -1

  const markBad = (i: number) => {
    if (firstBad === -1) {
      firstBad = i
      lastGoodBeforeBad = lastGood
    }
  }
  const soldOut = () => {
    shares = 0
    cost = 0
    costKnown = true
  }

  trades.forEach((trade, i) => {
    const factor = splits.get(i)
    if (factor !== undefined) {
      heldBeforeSplit.set(i, shares)
      shares *= factor
    }

    if (trade.movement === 'received') {
      shares += trade.shares
      costKnown = false
      corporateAction = true
      return
    }
    if (trade.isBuy) {
      shares += trade.shares
      cost += trade.amount
      return
    }
    if (trade.movement === 'takeover') corporateAction = true

    if (shares < trade.shares - SHARE_EPSILON) {
      shortfalls.push({ tradeIndex: i, shares: trade.shares - shares })
      markBad(i)
      soldOut()
      return
    }

    // A sale, or shares leaving without a trade: either way at average cost.
    const averageCost = shares > 0 ? cost / shares : 0
    const costOfSold = averageCost * trade.shares
    if (trade.movement === null && trade.result !== null && costKnown) {
      sellsChecked++
      if (Math.abs(trade.amount - costOfSold - trade.result) <= RESULT_TOLERANCE) {
        matchedCost.set(i, costOfSold)
        lastGood = i
      } else {
        mismatches.push(i)
        markBad(i)
      }
    }
    cost -= costOfSold
    shares -= trade.shares
    if (shares < SHARE_EPSILON) soldOut()
  })

  // A split dated after the listing's last trade still changes what is held now.
  const trailing = splits.get(trades.length)
  if (trailing !== undefined) {
    heldBeforeSplit.set(trades.length, shares)
    shares *= trailing
  }

  return {
    shares,
    cost,
    shortfalls,
    mismatches,
    sellsChecked,
    sellsMatched: matchedCost.size,
    matchedCost,
    firstBad,
    lastGoodBeforeBad,
    corporateAction,
    heldBeforeSplit
  }
}

const badCount = (result: Replay) => result.mismatches.length + result.shortfalls.length

/** `20:1`, `1:15`, `3:2`. Falls back to a decimal when the factor is no simple fraction. */
export function ratioLabel(factor: number): string {
  for (let old = 1; old <= 100; old++) {
    const fresh = Math.round(factor * old)
    if (fresh > 0 && Math.abs(fresh / old - factor) < 1e-9) return `${fresh}:${old}`
  }
  return `${Number(factor.toFixed(4))}:1`
}

/** Index of the first trade at or after the given time; `trades.length` when there is none. */
function positionAt(trades: Trade[], sortKey: number): number {
  const index = trades.findIndex((trade) => trade.sortKey >= sortKey)
  return index === -1 ? trades.length : index
}

/** Compares two score tuples: the first difference decides. */
function better(a: number[], b: number[]): boolean {
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return a[i] < b[i]
  }
  return false
}

/**
 * How many trades in `[from, to)` sit on the wrong side of a split placed at
 * `position`, judging by price. Each trade is compared with the nearest trade
 * outside the range, whose side is certain: a price close to it is on its
 * side, a price off by the split ratio is on the other. Rows that move shares
 * without a trade have no price and take no part.
 */
function priceMisfit(trades: Trade[], position: number, from: number, to: number, factor: number): number {
  let lastBefore = from - 1
  while (lastBefore >= 0 && trades[lastBefore].movement) lastBefore--
  let firstAfter = to
  while (firstAfter < trades.length && trades[firstAfter].movement) firstAfter++
  const before = lastBefore >= 0 ? trades[lastBefore] : null
  const after = firstAfter < trades.length ? trades[firstAfter] : null
  if (!before && !after) return 0

  let misfit = 0
  for (let i = from; i < to; i++) {
    const trade = trades[i]
    if (trade.movement || !(trade.price > 0)) continue
    const useBefore =
      before !== null && (after === null || trade.sortKey - before.sortKey <= after.sortKey - trade.sortKey)
    const reference = useBefore ? before! : after!
    if (!(reference.price > 0)) continue

    // The price this trade would show on each side of the split, relative to the reference.
    const sameSide = Math.abs(Math.log(trade.price / reference.price))
    const otherSide = useBefore
      ? Math.abs(Math.log((trade.price * factor) / reference.price))
      : Math.abs(Math.log(trade.price / (reference.price * factor)))
    const looksPreSplit = useBefore ? sameSide <= otherSide : otherSide < sameSide
    if (looksPreSplit !== i < position) misfit++
  }
  return misfit
}

/**
 * Places a split somewhere in `[from, to]` of a listing's trades: where no
 * sale stops matching its Result, then where the fewest sales fail, then where
 * the prices fit, then nearest to `preferred`. Returns -1 when every place
 * contradicts a sale. Position 0 is a valid answer: nothing was held yet.
 */
function placeSplit(
  trades: Trade[],
  placed: PlacedSplit[],
  factor: number,
  from: number,
  to: number,
  preferred: number
): number {
  const without = replay(trades, toMap(placed))
  let best: { position: number; score: number[] } | null = null
  for (let position = from; position <= to; position++) {
    const result = position === 0 ? without : replay(trades, toMap([...placed, { position, factor }]))
    // A sale that matched Trading 212's own profit figure outranks the table.
    if (result.sellsMatched < without.sellsMatched) continue
    const score = [
      badCount(result),
      -result.sellsMatched,
      priceMisfit(trades, position, from, to, factor),
      Math.abs(position - preferred)
    ]
    if (!best || better(score, best.score)) best = { position, score }
  }
  return best ? best.position : -1
}

/** Places a split from the built-in table in a listing, or returns null when it does not apply to it. */
function placeKnownSplit(trades: Trade[], placed: PlacedSplit[], split: TimedSplit): PlacedSplit | null {
  const byDate = positionAt(trades, split.sortKey)
  let from = byDate
  let to = byDate
  if (split.factor >= GUARD_MIN_RATIO || split.factor <= 1 / GUARD_MIN_RATIO) {
    from = positionAt(trades, split.sortKey - GUARD_BEFORE_MS)
    to = positionAt(trades, split.sortKey + GUARD_AFTER_MS)
  }
  const position = placeSplit(trades, placed, split.factor, from, to, byDate)
  // Before the listing's first trade nothing is held, so the split changes nothing.
  if (position <= 0) return null
  return {
    position,
    factor: split.factor,
    ratio: split.ratio,
    source: 'known',
    dayKey: split.dayKey,
    afterDay: null,
    fractionsPaidOut: split.fractionsPaidOut
  }
}

/**
 * The ratios whose price jump fits the one between the two trades around
 * `position`. None next to a row that moves shares without a trade: it has no
 * price, and which side of it a split fell on is not known.
 */
function factorsFittingPrice(trades: Trade[], position: number): number[] {
  if (trades[position - 1]?.movement || trades[position]?.movement) return []
  const before = trades[position - 1]?.price
  const after = trades[position]?.price
  if (!(before > 0) || !(after > 0)) return []
  const jump = before / after
  return SPLIT_FACTORS.filter((factor) => jump >= factor / PRICE_BAND && jump <= factor * PRICE_BAND)
}

/**
 * Looks for one missing split that explains the first sell that does not match.
 * Returns the position and factor, or null when no candidate fits.
 */
function inferSplit(trades: Trade[], splits: SplitMap, current: Replay): { position: number; factor: number } | null {
  const firstBad = current.firstBad
  if (firstBad < 1) return null

  let best: { position: number; factor: number; score: number[] } | null = null
  for (let position = Math.max(1, current.lastGoodBeforeBad + 1); position <= firstBad; position++) {
    if (splits.has(position)) continue
    const jump = trades[position - 1].price / trades[position].price
    for (const factor of factorsFittingPrice(trades, position)) {
      const candidate = new Map(splits)
      candidate.set(position, factor)
      const result = replay(trades, candidate)
      // The sell that exposed the problem must now match.
      if (result.firstBad !== -1 && result.firstBad <= firstBad) continue
      const score = [badCount(result), Math.abs(Math.log(jump / factor))]
      if (!best || better(score, best.score)) best = { position, factor, score }
    }
  }
  return best ? { position: best.position, factor: best.factor } : null
}

/**
 * Infers the splits missing from a listing whose sales do not match. All or
 * nothing: returns them only when the whole listing then reconciles and each
 * split is proven, otherwise null.
 */
function inferSplits(trades: Trade[], placed: PlacedSplit[]): PlacedSplit[] | null {
  const map = toMap(placed)
  const found: { position: number; factor: number }[] = []
  let attempt = replay(trades, map)
  for (let i = 0; i < MAX_INFERRED_SPLITS && badCount(attempt) > 0; i++) {
    const next = inferSplit(trades, map, attempt)
    if (!next) break
    map.set(next.position, next.factor)
    found.push(next)
    attempt = replay(trades, map)
  }
  if (found.length === 0 || badCount(attempt) > 0) return null

  for (const split of found) {
    const others = new Map(map)
    others.delete(split.position)

    // Proof: sales that fail without the split and match with it, worth enough to pin the average cost.
    const without = replay(trades, others)
    const failing = new Set([...without.mismatches, ...without.shortfalls.map((shortfall) => shortfall.tradeIndex)])
    let evidence = 0
    for (const [index, cost] of attempt.matchedCost) {
      if (index >= split.position && failing.has(index)) evidence += cost
    }
    if (evidence < MIN_SPLIT_EVIDENCE) return null

    // And no other ratio may explain the same sales.
    for (const factor of factorsFittingPrice(trades, split.position)) {
      if (factor === split.factor) continue
      const alternative = new Map(others)
      alternative.set(split.position, factor)
      if (badCount(replay(trades, alternative)) === 0) return null
    }
  }

  return found.map(({ position, factor }) => ({
    position,
    factor,
    ratio: ratioLabel(factor),
    source: 'inferred' as const,
    dayKey: trades[position].dayKey,
    afterDay: trades[position - 1].dayKey
  }))
}

/** A price change that may be a split, as found in one listing. */
export interface LedgerJump extends PriceJump {
  id: string
  positionId: string
  currency: string
  priceBefore: number
  priceAfter: number
  times: number
  /** Split factors that fit the change and that no sale rules out, closest first. */
  factors: number[]
}

/** Names the price change between two neighbouring trades of a listing. Depends on the trades only. */
function jumpId(key: string, before: Trade, after: Trade): string {
  return `${key}|${before.sortKey}|${after.sortKey}`
}

/** For each trade, the product of the split factors still to come after it: what restates it in today's units. */
function factorsAfter(trades: Trade[], splits: SplitMap): number[] {
  const factorAfter: number[] = new Array(trades.length).fill(1)
  let running = splits.get(trades.length) ?? 1
  for (let i = trades.length - 1; i >= 0; i--) {
    factorAfter[i] = running
    running *= splits.get(i) ?? 1
  }
  return factorAfter
}

/**
 * Every price change between two neighbouring trades that looks like a split
 * and that nothing in the listing rules out, oldest first. Rows that move
 * shares without a trade are not trades here: the neighbours are the trades
 * either side of them, and a split confirmed between the two is placed just
 * before the later one.
 *
 * Prices are compared in today's units, so a split already applied leaves no
 * jump. A ratio is ruled out when applying it would make sales stop matching
 * the profit Trading 212 reported, and those sales are worth enough to pin the
 * average cost (`MIN_SPLIT_EVIDENCE`): they prove the shares were counted in
 * the same units on both sides. While any fitting ratio survives, the file
 * cannot tell a split from a market move.
 */
function unconfirmedPriceJumps(
  key: string,
  trades: Trade[],
  placed: PlacedSplit[],
  current: Replay,
  answered: ReadonlySet<string>
): Omit<LedgerJump, 'positionId' | 'currency'>[] {
  const splits = toMap(placed)
  const factorAfter = factorsAfter(trades, splits)
  const jumps: Omit<LedgerJump, 'positionId' | 'currency'>[] = []

  let held = 0
  let previousIndex = -1
  for (let i = 0; i < trades.length; i++) {
    const trade = trades[i]
    const splitHere = splits.get(i) ?? 1
    held *= splitHere
    const previous = previousIndex >= 0 ? trades[previousIndex] : undefined
    // With nothing held, a split between the two trades changes nothing.
    if (
      !trade.movement &&
      previous &&
      held > SHARE_EPSILON &&
      trade.sortKey - previous.sortKey <= PRICE_JUMP_MAX_GAP_DAYS * MS_PER_DAY
    ) {
      // Splits already placed between the two trades.
      let between = 1
      for (let k = previousIndex + 1; k <= i; k++) between *= splits.get(k) ?? 1
      const before = previous.price / factorAfter[previousIndex]
      const after = trade.price / factorAfter[i]
      const jump = before > 0 && after > 0 ? before / after : 1
      const id = jumpId(key, previous, trade)
      if ((jump >= PRICE_JUMP_MIN_RATIO || jump <= 1 / PRICE_JUMP_MIN_RATIO) && !answered.has(id)) {
        const distance = (factor: number) => Math.abs(Math.log(jump / factor))
        let fitting = SPLIT_FACTORS.filter((factor) => jump >= factor / PRICE_BAND && jump <= factor * PRICE_BAND)
        // Beyond the ratios inference tries: the whole ratio nearest to the change.
        if (fitting.length === 0) fitting = [jump >= 1 ? Math.round(jump) : 1 / Math.round(1 / jump)]

        const open = fitting
          .filter((factor) => {
            const withSplit = new Map(splits)
            withSplit.set(i, splitHere * factor)
            const result = replay(trades, withSplit)
            let contradicting = 0
            for (const [index, cost] of current.matchedCost) {
              if (!result.matchedCost.has(index)) contradicting += cost
            }
            return contradicting < MIN_SPLIT_EVIDENCE
          })
          // Closest first; two ratios equally far from the change are listed smaller first.
          .sort((a, b) => (Math.abs(distance(a) - distance(b)) < 1e-9 ? a - b : distance(a) - distance(b)))

        if (open.length > 0) {
          jumps.push({
            id,
            afterDay: previous.dayKey,
            dayKey: trade.dayKey,
            priceBefore: previous.price / between,
            priceAfter: trade.price,
            times: Math.max(jump, 1 / jump),
            factors: open
          })
        }
      }
    }
    held = trade.isBuy ? held + trade.shares : Math.max(0, held - trade.shares)
    if (!trade.movement) previousIndex = i
  }
  return jumps
}

/** The user's decisions, in the form the ledger looks them up. */
interface Decisions {
  /** Suspected-split id → factor to apply, or null for "not a split". */
  answers: Map<string, number | null>
  /**
   * True for a split the user says did not happen, whichever source proposes
   * it: a split switched off in the table must not come back as an inferred one.
   */
  isSwitchedOff: (positionId: string, split: Pick<PlacedSplit, 'factor' | 'afterDay' | 'dayKey'>) => boolean
}

function readDecisions(decisions: SplitDecisions | undefined): Decisions {
  const answers = new Map<string, number | null>()
  for (const answer of decisions?.answers ?? []) {
    const usable = answer.factor !== null && Number.isFinite(answer.factor) && answer.factor > 0 && answer.factor !== 1
    answers.set(answer.id, usable ? answer.factor : null)
  }
  const switchedOff = decisions?.switchedOff ?? []
  return {
    answers,
    isSwitchedOff: (positionId, split) =>
      switchedOff.some(
        (off) =>
          off.positionId === positionId &&
          Math.abs(off.factor / split.factor - 1) < 1e-9 &&
          // The same stretch of time, however far each listing narrows it.
          (off.afterDay ?? off.dayKey) <= split.dayKey &&
          (split.afterDay ?? split.dayKey) <= off.dayKey
      )
  }
}

/**
 * The suspected splits of this listing that the user confirmed, as splits to
 * place: just before the later of the two trades (rows that move shares
 * without a trade are not trades here).
 */
function confirmedSplits(key: string, trades: Trade[], answers: Decisions['answers']): PlacedSplit[] {
  const confirmed: PlacedSplit[] = []
  const used = new Set<string>()
  let previousIndex = -1
  for (let i = 0; i < trades.length; i++) {
    if (trades[i].movement) continue
    const previous = previousIndex >= 0 ? trades[previousIndex] : null
    previousIndex = i
    if (!previous) continue
    const id = jumpId(key, previous, trades[i])
    const factor = answers.get(id)
    if (factor === undefined || factor === null || used.has(id)) continue
    used.add(id)
    confirmed.push({
      position: i,
      factor,
      ratio: ratioLabel(factor),
      source: 'confirmed',
      dayKey: trades[i].dayKey,
      afterDay: previous.dayKey
    })
  }
  return confirmed
}

/** What `resolve` needs to know about one listing beyond its trades. */
interface ListingContext {
  key: string
  positionId: string
  /** False when some trades are in another account currency: nothing can be checked or inferred. */
  infer: boolean
  exported: TimedSplit[]
  known: TimedSplit[]
  decisions: Decisions
}

interface Resolved {
  trades: Trade[]
  placed: PlacedSplit[]
  result: Replay
}

/**
 * Applies the export's splits, the table's and those the user confirmed to a
 * listing, then infers what is still missing.
 */
function resolve(trades: Trade[], context: ListingContext, infer = context.infer): Resolved {
  let placed: PlacedSplit[] = []
  for (const split of context.exported) {
    const position = positionAt(trades, split.sortKey)
    // Nothing is held before the listing's first trade, so an earlier split changes nothing.
    if (position === 0) continue
    placed.push({ position, factor: split.factor, ratio: split.ratio, source: 'export', dayKey: split.dayKey, afterDay: null })
  }
  for (const split of context.known) {
    const placedSplit = placeKnownSplit(trades, placed, split)
    if (placedSplit) placed.push(placedSplit)
  }
  placed.push(...confirmedSplits(context.key, trades, context.decisions.answers))

  let result = replay(trades, toMap(placed))
  if (infer && badCount(result) > 0) {
    const inferred = inferSplits(trades, placed)
    // All or nothing: without a split the user switched off, the others no longer reconcile the listing.
    if (inferred && !inferred.some((split) => context.decisions.isSwitchedOff(context.positionId, split))) {
      placed = [...placed, ...inferred]
      result = replay(trades, toMap(placed))
    }
  }
  return { trades, placed, result }
}

/**
 * The orders in which a listing's trades may have happened. Timestamps are
 * whole seconds, so a buy and a sell in the same second can be listed either
 * way round; the file's order comes first.
 */
function orderings(trades: Trade[]): Trade[][] {
  const mixedTie = trades.some(
    (trade, i) => i > 0 && trade.sortKey === trades[i - 1].sortKey && trade.isBuy !== trades[i - 1].isBuy
  )
  if (!mixedTie) return [trades]
  const withTies = (buysFirst: boolean) =>
    // Array.prototype.sort is stable: equal trades keep file order.
    [...trades].sort((a, b) => a.sortKey - b.sortKey || Number(a.isBuy !== buysFirst) - Number(b.isBuy !== buysFirst))
  return [trades, withTies(false), withTies(true)]
}

function resolveListing(trades: Trade[], context: ListingContext): Resolved {
  let first: Resolved | null = null
  for (const order of orderings(trades)) {
    const resolved = resolve(order, context)
    if (badCount(resolved.result) === 0) return resolved
    first ??= resolved
  }
  return first!
}

/** The stretch of time in which a placed split happened, as far as the listing's own trades narrow it. */
function windowOf(trades: Trade[], split: PlacedSplit): { after: number; before: number } {
  return {
    after: trades[split.position - 1]?.sortKey ?? Number.NEGATIVE_INFINITY,
    before: trades[split.position]?.sortKey ?? Number.POSITIVE_INFINITY
  }
}

/**
 * Carries each inferred or confirmed split over to the company's other
 * listings. The split happened between the two trades that bracket it on the
 * listing it was found on; on a sibling it is placed inside that stretch,
 * where its own sales and prices fit. A sibling whose sales it would
 * contradict is left alone.
 */
function shareBracketedSplits(listings: Resolved[]): void {
  for (const source of listings) {
    const bracketed = source.placed.filter((candidate) => candidate.source === 'inferred' || candidate.source === 'confirmed')
    for (const split of bracketed) {
      const window = windowOf(source.trades, split)

      for (const sibling of listings) {
        if (sibling === source) continue
        const { trades } = sibling
        const alreadyHasIt = sibling.placed.some((other) => {
          if (Math.abs(other.factor / split.factor - 1) > 1e-9) return false
          const own = windowOf(trades, other)
          return own.after < window.before && own.before > window.after
        })
        if (alreadyHasIt) continue

        // Trades up to the window's start are before the split, trades from its end are after.
        const from = trades.findIndex((trade) => trade.sortKey > window.after)
        const to = positionAt(trades, window.before)
        const position = placeSplit(trades, sibling.placed, split.factor, from === -1 ? trades.length : from, to, to)
        if (position <= 0) continue

        const afterDay = trades[position - 1].dayKey
        const beforeDay = trades[position]?.dayKey
        sibling.placed.push({
          position,
          factor: split.factor,
          ratio: split.ratio,
          source: split.source,
          dayKey: beforeDay !== undefined && beforeDay < split.dayKey ? beforeDay : split.dayKey,
          afterDay: split.afterDay !== null && split.afterDay > afterDay ? split.afterDay : afterDay
        })
        sibling.result = replay(trades, toMap(sibling.placed))
      }
    }
  }
}

/**
 * Splits stated by the export. A split is two rows per listing, `Stock split
 * close` (the whole holding before) and `Stock split open` (the holding
 * after), written within about a second of each other in either order.
 *
 * Rows of one company written within `SPLIT_PAIR_WINDOW_MS` belong to one
 * split. A split multiplies every holding by the same factor, so the smallest
 * holding before pairs with the smallest after, and so on: no reliance on row
 * order, ticker or currency. The ratio is read from the largest holding, where
 * rounding matters least. Rows whose partner is missing (in another file, or
 * never written) and rows without a usable share count are counted as
 * unpaired and not applied.
 */
function exportedSplits(transactions: NormalizedTransaction[]): { byPosition: Map<string, TimedSplit[]>; unpaired: number } {
  const byPosition = new Map<string, NormalizedTransaction[]>()
  let unpaired = 0
  for (const transaction of transactions) {
    if (transaction.kind !== 'split-close' && transaction.kind !== 'split-open') continue
    if (!transaction.positionId || !transaction.when) {
      unpaired++
      continue
    }
    const rows = byPosition.get(transaction.positionId) ?? []
    rows.push(transaction)
    byPosition.set(transaction.positionId, rows)
  }

  const sharesOf = (row: NormalizedTransaction) => {
    const shares = row['No. of shares']
    return typeof shares === 'number' && shares > 0 ? shares : 0
  }

  const out = new Map<string, TimedSplit[]>()
  for (const [positionId, rows] of byPosition) {
    // Array.prototype.sort is stable: rows sharing a timestamp keep file order.
    rows.sort((a, b) => a.when!.sortKey - b.when!.sortKey)
    const clusters: NormalizedTransaction[][] = []
    for (const row of rows) {
      const cluster = clusters[clusters.length - 1]
      if (cluster && row.when!.sortKey - cluster[0].when!.sortKey <= SPLIT_PAIR_WINDOW_MS) cluster.push(row)
      else clusters.push([row])
    }

    const splits: TimedSplit[] = []
    for (const cluster of clusters) {
      const byShares = (a: NormalizedTransaction, b: NormalizedTransaction) => sharesOf(a) - sharesOf(b)
      const closes = cluster.filter((row) => row.kind === 'split-close').sort(byShares)
      const opens = cluster.filter((row) => row.kind === 'split-open').sort(byShares)
      if (closes.length !== opens.length) {
        unpaired += cluster.length
        continue
      }

      let best: { factor: number; holding: number } | null = null
      closes.forEach((close, i) => {
        const before = sharesOf(close)
        const after = sharesOf(opens[i])
        const factor = before > 0 && after > 0 ? after / before : NaN
        if (!Number.isFinite(factor) || Math.abs(factor - 1) < 1e-9) {
          unpaired += 2
          return
        }
        if (!best || before > best.holding) best = { factor, holding: before }
      })
      if (!best) continue

      const { factor } = best as { factor: number; holding: number }
      const when = cluster[cluster.length - 1].when!
      splits.push({ sortKey: when.sortKey, dayKey: when.dayKey, factor, ratio: ratioLabel(factor), source: 'export' })
    }
    if (splits.length > 0) out.set(positionId, splits)
  }
  return { byPosition: out, unpaired }
}

/** The built-in table's splits for a position, oldest first, without those the export already states. */
function knownSplits(positionId: string, exported: TimedSplit[]): TimedSplit[] {
  const security = knownSecurityForIsin(positionId)
  if (!security) return []
  const splits: TimedSplit[] = []
  for (const split of security.splits) {
    const when = parseTimestamp(`${split.effectiveDate} ${KNOWN_SPLIT_CUTOFF}`)
    if (!when) continue
    if (exported.some((other) => Math.abs(other.sortKey - when.sortKey) <= EXPORT_SHADOW_MS)) continue
    splits.push({
      sortKey: when.sortKey,
      dayKey: when.dayKey,
      factor: split.newShares / split.oldShares,
      ratio: `${split.newShares}:${split.oldShares}`,
      source: 'known',
      fractionsPaidOut: split.fractionsPaidOut === true
    })
  }
  return splits.sort((a, b) => a.sortKey - b.sortKey)
}

/** How a row moves shares without a trade, or null for any other row. */
export function movementOf(transaction: NormalizedTransaction): ShareMovementKind | null {
  if (transaction.kind === 'shares-in') return 'received'
  if (transaction.kind !== 'shares-out') return null
  // A sell row that kindOf read as shares leaving: the zero-price sell of a takeover paid in shares.
  return classifyAction(transaction.Action) === 'sell' ? 'takeover' : 'transferred-out'
}

/** Kinds of row that change a listing's share count. */
const LEDGER_KINDS: ReadonlySet<NormalizedTransaction['kind']> = new Set(['buy', 'sell', 'shares-in', 'shares-out'])

interface CompanyRow {
  index: number
  transaction: NormalizedTransaction
}

const sortKeyOf = (transaction: NormalizedTransaction) => transaction.when?.sortKey ?? Number.NEGATIVE_INFINITY
const priceCurrencyOf = (transaction: NormalizedTransaction) =>
  (transaction['Currency (Price / share)'] ?? '').trim().toUpperCase()
const isTradeRow = (row: CompanyRow) => row.transaction.kind === 'buy' || row.transaction.kind === 'sell'

/**
 * The listing (price currency) of each row of one company. A buy or a sell
 * names its own. Any other row (a share movement, a single split row) names
 * one when it states a price currency. Otherwise it belongs to the listing
 * that held the most shares just before it, counted from the rows alone
 * (no splits); when none held any, to the listing of the nearest trade before
 * it, else after it; when the company has no trade, to a listing with no
 * currency.
 */
function listingCurrencies(rows: CompanyRow[]): Map<number, string> {
  // Oldest first; rows sharing a timestamp keep file order (the sort is stable).
  const ordered = [...rows].sort((a, b) => sortKeyOf(a.transaction) - sortKeyOf(b.transaction))
  const held = new Map<string, number>()
  const currencies = new Map<number, string>()
  ordered.forEach((row, n) => {
    let currency = priceCurrencyOf(row.transaction)
    if (!isTradeRow(row) && currency === '') {
      let chosen: string | null = null
      let most = SHARE_EPSILON
      for (const [candidate, shares] of [...held].sort(([a], [b]) => compareText(a, b))) {
        if (shares > most) {
          chosen = candidate
          most = shares
        }
      }
      for (let k = n - 1; chosen === null && k >= 0; k--) {
        if (isTradeRow(ordered[k])) chosen = priceCurrencyOf(ordered[k].transaction)
      }
      for (let k = n + 1; chosen === null && k < ordered.length; k++) {
        if (isTradeRow(ordered[k])) chosen = priceCurrencyOf(ordered[k].transaction)
      }
      currency = chosen ?? ''
    }
    currencies.set(row.index, currency)

    const { kind } = row.transaction
    const shares = row.transaction['No. of shares']
    if (!LEDGER_KINDS.has(kind) || typeof shares !== 'number') return
    const now = held.get(currency) ?? 0
    held.set(currency, kind === 'buy' || kind === 'shares-in' ? now + shares : Math.max(0, now - shares))
  })
  return currencies
}

/**
 * How far the price jump across a single split row may sit from a ratio for
 * the prices to speak for it (as a multiple). Tight, so that neighbouring
 * whole ratios (3 and 4, say) do not both fit.
 */
const SINGLE_SPLIT_PRICE_BAND = 1.1

/**
 * The shares a listing held just before `time`, with the given splits applied
 * at their dates. A split at a trade's own time comes before the trade.
 */
function heldBefore(trades: Trade[], splits: { sortKey: number; factor: number }[], time: number): number {
  // Array.prototype.sort is stable: splits sharing a time keep their order.
  const pending = [...splits].sort((a, b) => a.sortKey - b.sortKey)
  let shares = 0
  let next = 0
  for (const trade of trades) {
    if (trade.sortKey >= time) break
    while (next < pending.length && pending[next].sortKey <= trade.sortKey) shares *= pending[next++].factor
    shares = trade.isBuy ? shares + trade.shares : Math.max(0, shares - trade.shares)
  }
  while (next < pending.length && pending[next].sortKey < time) shares *= pending[next++].factor
  return shares
}

/**
 * The split ratio that turns `held` shares into `after`: a whole number 2 to
 * 100 either way, or a ratio the built-in table lists for the company at that
 * date. Null when none does, to within `SHARE_EPSILON` of the shares.
 */
function cleanRatio(held: number, after: number, listed: number[]): number | null {
  if (!(after > SHARE_EPSILON)) return null
  const raw = after / held
  const whole = raw >= 1 ? Math.round(raw) : Math.round(1 / raw)
  const options = whole >= 2 && whole <= 100 ? [raw >= 1 ? whole : 1 / whole] : []
  options.push(...listed)
  return options.find((factor) => Math.abs(held * factor - after) <= SHARE_EPSILON) ?? null
}

/**
 * The ratio of the split a single `Stock split` row states, or null when the
 * file does not pin it down.
 *
 * The row's `No. of shares` is most likely the number of shares the split
 * added (negative for a consolidation), but it may be the holding after it.
 * With `held` shares just before the row, each reading gives a ratio; only a
 * clean one (`cleanRatio`) counts. When both are clean, the file must tell
 * them apart, and every piece of evidence that speaks must speak for the same
 * one: the built-in table lists one of them for that date; the sales after the
 * split all match their Result with one and not with the other, and those
 * sales are worth at least `MIN_SPLIT_EVIDENCE`; the trades either side of the
 * row, each within `EXPORT_SHADOW_MS` of it, moved in price by one ratio
 * (within `SINGLE_SPLIT_PRICE_BAND`) and not by the other.
 *
 * @param known Splits already known at their dates (the export's, the table's), for the holding and the sales.
 * @param from Time of the first split row of the split: the holding is measured just before it.
 * @param at Time of the split: the last of its rows.
 */
function singleRowRatio(
  trades: Trade[],
  known: TimedSplit[],
  from: number,
  at: number,
  stated: number,
  listed: number[]
): number | null {
  const held = heldBefore(trades, known, from)
  if (!(held > SHARE_EPSILON)) return null
  const candidates: number[] = []
  for (const after of [held + stated, stated]) {
    const factor = cleanRatio(held, after, listed)
    if (factor !== null && !candidates.some((other) => Math.abs(other / factor - 1) < 1e-9)) candidates.push(factor)
  }
  if (candidates.length <= 1) return candidates[0] ?? null

  const picks = new Set<number>()
  const inTable = candidates.flatMap((factor, n) =>
    listed.some((other) => Math.abs(other / factor - 1) < 1e-9) ? [n] : []
  )
  if (inTable.length === 1) picks.add(inTable[0])

  const position = positionAt(trades, at)
  const base = known.map((split) => ({ position: positionAt(trades, split.sortKey), factor: split.factor }))
  const outcomes = candidates.map((factor) => replay(trades, toMap([...base, { position, factor }])))
  const failingAfter = (outcome: Replay) =>
    [...outcome.mismatches, ...outcome.shortfalls.map((shortfall) => shortfall.tradeIndex)].filter((i) => i >= position)
  for (let n = 0; n < candidates.length; n++) {
    const own = failingAfter(outcomes[n])
    const other = failingAfter(outcomes[1 - n])
    if (own.length > 0 || other.length === 0) continue
    const evidence = other.reduce((sum, i) => sum + (outcomes[n].matchedCost.get(i) ?? 0), 0)
    if (evidence >= MIN_SPLIT_EVIDENCE) picks.add(n)
  }

  let lastBefore = position - 1
  while (lastBefore >= 0 && trades[lastBefore].movement) lastBefore--
  let firstAfter = position
  while (firstAfter < trades.length && trades[firstAfter].movement) firstAfter++
  const before = trades[lastBefore]
  const after = trades[firstAfter]
  if (
    before &&
    after &&
    before.price > 0 &&
    after.price > 0 &&
    at - before.sortKey <= EXPORT_SHADOW_MS &&
    after.sortKey - at <= EXPORT_SHADOW_MS
  ) {
    const jump = before.price / after.price
    const fitting = candidates.flatMap((factor, n) =>
      jump >= factor / SINGLE_SPLIT_PRICE_BAND && jump <= factor * SINGLE_SPLIT_PRICE_BAND ? [n] : []
    )
    if (fitting.length === 1) picks.add(fitting[0])
  }

  return picks.size === 1 ? candidates[[...picks][0]] : null
}

/**
 * Splits stated by single `Stock split` rows (older exports), as export
 * splits. Rows of the company written within `SPLIT_PAIR_WINDOW_MS` of the
 * first are one split (one row per listing); it is applied only when every
 * row gives the same ratio (`singleRowRatio`), else all its rows are counted
 * as unpaired and the built-in table is left to cover the split. Rows within
 * `EXPORT_SHADOW_MS` of a split pair are the same split: the pair wins.
 *
 * @param table The table's splits for the company that the export's split pairs do not state and the user did not switch off.
 */
function singleRowSplits(
  rows: CompanyRow[],
  currencies: Map<number, string>,
  members: { currency: string; trades: Trade[] }[],
  pairs: TimedSplit[],
  table: TimedSplit[]
): { splits: TimedSplit[]; unpaired: number } {
  // Oldest first; rows sharing a timestamp keep file order (the sort is stable).
  const ordered = [...rows].sort((a, b) => sortKeyOf(a.transaction) - sortKeyOf(b.transaction))
  const clusters: CompanyRow[][] = []
  for (const row of ordered) {
    const cluster = clusters[clusters.length - 1]
    if (cluster && sortKeyOf(row.transaction) - sortKeyOf(cluster[0].transaction) <= SPLIT_PAIR_WINDOW_MS) cluster.push(row)
    else clusters.push([row])
  }

  const near = (split: TimedSplit, sortKey: number) => Math.abs(split.sortKey - sortKey) <= EXPORT_SHADOW_MS
  const splits: TimedSplit[] = []
  let unpaired = 0
  for (const cluster of clusters) {
    const from = cluster[0].transaction.when!.sortKey
    const when = cluster[cluster.length - 1].transaction.when!
    if (pairs.some((pair) => near(pair, when.sortKey))) continue
    // The table's entry for this split, if it has one; and every other split known at its date.
    const listed = table.filter((split) => near(split, when.sortKey)).map((split) => split.factor)
    const known = [
      ...pairs,
      ...splits,
      ...table.filter((split) => !near(split, when.sortKey) && !splits.some((single) => near(split, single.sortKey)))
    ]

    let factor: number | null = null
    let usable = true
    for (const row of cluster) {
      const member = members.find((candidate) => candidate.currency === currencies.get(row.index))
      const stated = row.transaction['No. of shares']
      const found =
        member && typeof stated === 'number' && stated !== 0
          ? singleRowRatio(member.trades, known, from, when.sortKey, stated, listed)
          : null
      if (found === null || (factor !== null && Math.abs(found / factor - 1) >= 1e-9)) {
        usable = false
        break
      }
      factor ??= found
    }
    if (!usable || factor === null) {
      unpaired += cluster.length
      continue
    }
    splits.push({ sortKey: when.sortKey, dayKey: when.dayKey, factor, ratio: ratioLabel(factor), source: 'export' })
  }
  return { splits, unpaired }
}

export interface LedgerResult {
  listings: Listing[]
  /** `adjustedShares` for each trade and share movement, by index into the transactions array. */
  adjustedShares: Map<number, number>
  /** Split rows in the export that could not be used. */
  unpairedSplitRows: number
  /** Price changes that may be splits and that the user has not answered yet. */
  priceJumps: LedgerJump[]
}

/** True when a holding has a fraction of a share. */
const hasFraction = (shares: number | undefined) =>
  shares !== undefined && Math.abs(shares - Math.round(shares)) > SHARE_EPSILON

/** Builds every listing's ledger from the normalised transactions and the user's decisions about splits. */
export function buildLedger(transactions: NormalizedTransaction[], splitDecisions?: SplitDecisions): LedgerResult {
  const decisions = readDecisions(splitDecisions)
  const answered = new Set(decisions.answers.keys())

  // Each company's rows that change its share count, and its single split rows, in file order.
  const rowsByPosition = new Map<string, CompanyRow[]>()
  let unpairedSplitRows = 0
  transactions.forEach((transaction, index) => {
    if (transaction.kind === 'split-single') {
      if (!transaction.positionId || !transaction.when) {
        unpairedSplitRows++
        return
      }
    } else {
      if (!LEDGER_KINDS.has(transaction.kind) || !transaction.positionId) return
      const shares = transaction['No. of shares']
      if (typeof shares !== 'number' || !(shares > 0)) return
    }
    const rows = rowsByPosition.get(transaction.positionId) ?? []
    rows.push({ index, transaction })
    rowsByPosition.set(transaction.positionId, rows)
  })

  const exported = exportedSplits(transactions)
  unpairedSplitRows += exported.unpaired
  const listings: Listing[] = []
  const adjustedShares = new Map<number, number>()
  const priceJumps: LedgerJump[] = []

  for (const [positionId, rows] of rowsByPosition) {
    const currencies = listingCurrencies(rows)
    const groups = new Map<string, { key: string; currency: string; trades: Trade[] }>()
    for (const { index, transaction } of rows) {
      if (transaction.kind === 'split-single') continue
      const currency = currencies.get(index)!
      const key = `${positionId}|${currency}`
      const movement = movementOf(transaction)
      const isBuy = transaction.kind === 'buy' || movement === 'received'
      const total = Math.abs(transaction.totalInBaseCurrency)
      const fees = transaction.feesInBaseCurrency
      let group = groups.get(key)
      if (!group) {
        group = { key, currency, trades: [] }
        groups.set(key, group)
      }
      group.trades.push({
        index,
        isBuy,
        movement,
        shares: transaction['No. of shares'] as number,
        price: movement ? 0 : transaction['Price / share'] ?? 0,
        amount: movement ? 0 : isBuy ? total - fees : total + fees,
        result: movement || isBuy ? null : resultInBase(transaction),
        dayKey: transaction.when?.dayKey ?? '',
        sortKey: sortKeyOf(transaction),
        inBaseCurrency: transaction.inBaseCurrency
      })
    }
    const singleRows = rows.filter((row) => row.transaction.kind === 'split-single')
    if (groups.size === 0) {
      // Nothing held, so a single split row gives no ratio.
      unpairedSplitRows += singleRows.length
      continue
    }

    // A fixed order, so nothing depends on which listing the file happens to mention first.
    const groupsInOrder = [...groups.values()].sort((a, b) => compareText(a.key, b.key))
    // Array.prototype.sort is stable: trades sharing a timestamp keep file order.
    for (const group of groupsInOrder) group.trades.sort((a, b) => a.sortKey - b.sortKey)

    const pairs = exported.byPosition.get(positionId) ?? []
    const table = knownSplits(positionId, pairs).filter(
      (split) => !decisions.isSwitchedOff(positionId, { ...split, afterDay: null })
    )
    const singles = singleRowSplits(singleRows, currencies, groupsInOrder, pairs, table)
    unpairedSplitRows += singles.unpaired
    const fromExport = [...pairs, ...singles.splits].sort((a, b) => a.sortKey - b.sortKey)

    const members = groupsInOrder.map((group) => {
      const context: ListingContext = {
        key: group.key,
        positionId,
        // Share movements carry no money, so their currency does not matter.
        infer: group.trades.every((trade) => trade.movement !== null || trade.inBaseCurrency),
        exported: fromExport,
        known: [],
        decisions
      }
      return { ...group, context }
    })

    // A listed split matters to a company the user traded on both sides of it, or still held when it
    // happened. A position closed before the split and never traded again keeps the figures as traded.
    const relevant: TimedSplit[] = []
    for (const split of knownSplits(positionId, fromExport)) {
      if (decisions.isSwitchedOff(positionId, { ...split, afterDay: null })) continue
      const tradedBefore = members.some((member) => member.trades.some((trade) => trade.sortKey < split.sortKey))
      if (!tradedBefore) continue
      const tradedAfter = members.some((member) => member.trades.some((trade) => trade.sortKey >= split.sortKey))
      const heldThen = () =>
        members.reduce(
          (sum, member) => sum + resolve(member.trades, { ...member.context, known: relevant }, false).result.shares,
          0
        )
      if (tradedAfter || heldThen() > SHARE_EPSILON) relevant.push(split)
    }

    const resolved = members.map((member) => {
      const context = { ...member.context, known: relevant }
      return { key: member.key, currency: member.currency, infer: context.infer, ...resolveListing(member.trades, context) }
    })
    shareBracketedSplits(resolved)

    for (const { key, currency, trades, placed, result, infer } of resolved) {
      let partialReason: PartialReason | null = null
      if (!infer) partialReason = 'currency'
      else if (result.shortfalls.length > 0) partialReason = 'shortfall'
      else if (result.mismatches.length > 0) partialReason = 'mismatch'
      const jumps = partialReason === null ? unconfirmedPriceJumps(key, trades, placed, result, answered) : []
      if (jumps.length > 0) partialReason = 'jump'
      else if (partialReason === null && result.corporateAction) partialReason = 'corporate-action'
      else if (
        partialReason === null &&
        placed.some((split) => split.fractionsPaidOut && hasFraction(result.heldBeforeSplit.get(split.position)))
      ) {
        partialReason = 'fraction'
      }
      for (const jump of jumps) priceJumps.push({ ...jump, positionId, currency })
      const priceJump: PriceJump | null = jumps[0] ? { afterDay: jumps[0].afterDay, dayKey: jumps[0].dayKey } : null

      // Restate every trade's shares in today's units.
      const factorAfter = factorsAfter(trades, toMap(placed))
      trades.forEach((trade, i) => adjustedShares.set(trade.index, trade.shares * factorAfter[i]))

      const stockSplits: StockSplit[] = [...placed]
        .sort((a, b) => a.position - b.position || (a.dayKey < b.dayKey ? -1 : a.dayKey > b.dayKey ? 1 : 0))
        .map(({ dayKey, afterDay, factor, ratio, source }) => ({ dayKey, afterDay, factor, ratio, source }))

      listings.push({
        key,
        positionId,
        currency,
        shares: result.shares,
        costBasis: partialReason ? null : result.cost,
        quality: partialReason ? 'partial' : stockSplits.length > 0 ? 'split-adjusted' : 'verified',
        partialReason,
        priceJump,
        splits: stockSplits,
        missingShares: result.shortfalls.reduce(
          (sum, shortfall) => sum + shortfall.shares * factorAfter[shortfall.tradeIndex],
          0
        ),
        sellsChecked: result.sellsChecked,
        sellsMatched: result.sellsMatched
      })
    }
  }

  return { listings, adjustedShares, unpairedSplitRows, priceJumps }
}
