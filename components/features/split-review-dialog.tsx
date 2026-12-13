'use client'

import { useState } from 'react'
import { capture } from '@/lib/analytics'
import { useShallow } from 'zustand/react/shallow'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Tile } from '@/components/ui/tile'
import { describeRatio, describeSplit, describeSplitSource, describeSuspectedSplit } from '@/lib/data-notes'
import type { AppliedSplitNote, SuspectedSplit } from '@/lib/portfolio'
import { isSwitchable, useDashboardStore, type AnsweredSplit, type SwitchableSplit } from '@/stores/useDashboardStore'

type Verdict = 'confirmed' | 'rejected' | 'undone' | 'switched_off' | 'restored'

/** Verdicts only: no ticker, ratio or amount ever leaves the browser. */
const track = (verdict: Verdict) => capture('split_decision_made', { verdict })

function Heading({ children, count }: { children: React.ReactNode; count: number }) {
  return (
    <h3 className="flex items-center gap-2 text-sm font-medium text-foreground">
      {children}
      <span className="figure font-normal text-muted-foreground">{count}</span>
    </h3>
  )
}

function Stock({ ticker, name }: { ticker: string; name: string }) {
  return (
    <p className="flex min-w-0 items-baseline gap-2">
      <span className="ticker text-sm">{ticker}</span>
      {name !== ticker && <span className="truncate text-xs font-normal text-muted-foreground">{name}</span>}
    </p>
  )
}

/** One suspected split: what was seen, the ratio it would be, and the two answers. */
function SuspectedSplitCard({
  suspected,
  onAnswer
}: {
  suspected: SuspectedSplit
  onAnswer: (factor: number | null) => void
}) {
  const [ratio, setRatio] = useState(suspected.suggested.ratio)
  const chosen = suspected.candidates.find((candidate) => candidate.ratio === ratio) ?? suspected.suggested
  const selectId = `split-ratio-${suspected.id}`

  return (
    <Tile className="flex flex-col gap-3">
      <Stock ticker={suspected.ticker} name={suspected.name} />
      <p className="text-sm font-normal leading-5 text-foreground">
        {describeSuspectedSplit(suspected)} Was this a stock split?
      </p>

      {suspected.candidates.length > 1 && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <label htmlFor={selectId} className="font-normal text-muted-foreground">
            If it was a split, its ratio
          </label>
          <select
            id={selectId}
            value={chosen.ratio}
            onChange={(event) => setRatio(event.target.value)}
            className="figure h-8 rounded-full border border-foreground/20 bg-background px-3 text-sm font-normal text-foreground shadow-xs focus-visible:border-ring-strong focus-visible:shadow-focus focus-visible:outline-none"
          >
            {suspected.candidates.map((candidate) => (
              <option key={candidate.ratio} value={candidate.ratio}>
                {candidate.ratio}
                {candidate.ratio === suspected.suggested.ratio ? ' (closest)' : ''}
              </option>
            ))}
          </select>
        </div>
      )}
      <p className="text-xs font-normal leading-4 text-muted-foreground">{describeRatio(chosen.factor, chosen.ratio)}</p>

      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={() => onAnswer(chosen.factor)}>
          Yes, a {chosen.ratio} split
        </Button>
        <Button size="sm" variant="outline" onClick={() => onAnswer(null)}>
          No, a price move
        </Button>
      </div>
    </Tile>
  )
}

function Row({
  ticker,
  name,
  detail,
  note,
  action
}: {
  ticker: string
  name: string
  detail: React.ReactNode
  note: string
  action?: React.ReactNode
}) {
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
      <div className="min-w-0 flex-1 basis-56">
        <Stock ticker={ticker} name={name} />
        <p className="figure mt-0.5 text-sm font-normal text-foreground">{detail}</p>
        <p className="text-xs font-normal leading-4 text-muted-foreground">{note}</p>
      </div>
      {action}
    </li>
  )
}

/** `Split confirmed: 1:15`, or `Not a split`. */
function answerLabel({ suspected, factor }: AnsweredSplit): string {
  if (factor === null) return 'Not a split'
  const ratio = suspected.candidates.find((candidate) => candidate.factor === factor)?.ratio
  return ratio ? `Split confirmed: ${ratio}` : 'Split confirmed'
}

const splitKey = (split: AppliedSplitNote) =>
  `${split.positionId}|${split.source}|${split.ratio}|${split.afterDay ?? ''}|${split.dayKey}`

/**
 * Everything the dashboard assumed about stock splits, for the user to check:
 * price changes it could not tell from splits (to confirm or reject), the
 * splits it applied without a row in the file (to switch off), and the answers
 * given so far (to take back). Every answer recalculates the dashboard.
 */
export function SplitReviewDialog() {
  const {
    quality,
    answered,
    switchedOff,
    isOpen,
    setOpen,
    answerSuspectedSplit,
    undoSplitAnswer,
    switchOffSplit,
    restoreSplit
  } = useDashboardStore(
    useShallow((state) => ({
      quality: state.portfolio?.quality ?? null,
      answered: state.answeredSplits,
      switchedOff: state.switchedOffSplits,
      isOpen: state.isSplitReviewOpen,
      setOpen: state.setSplitReviewOpen,
      answerSuspectedSplit: state.answerSuspectedSplit,
      undoSplitAnswer: state.undoSplitAnswer,
      switchOffSplit: state.switchOffSplit,
      restoreSplit: state.restoreSplit
    }))
  )

  const suspected = quality?.suspectedSplits ?? []
  // Splits the user confirmed are listed with their answers, where they can be taken back.
  const applied = (quality?.appliedSplits ?? []).filter((split) => split.source !== 'confirmed')
  const nothing = suspected.length === 0 && applied.length === 0 && answered.length === 0 && switchedOff.length === 0

  const answer = (split: SuspectedSplit, factor: number | null) => {
    track(factor === null ? 'rejected' : 'confirmed')
    answerSuspectedSplit(split, factor)
  }
  const undo = (entry: AnsweredSplit) => {
    track('undone')
    undoSplitAnswer(entry.suspected.id)
  }
  const switchOff = (split: SwitchableSplit) => {
    track('switched_off')
    switchOffSplit(split)
  }
  const restore = (split: SwitchableSplit) => {
    track('restored')
    restoreSplit(split)
  }

  return (
    <Dialog open={isOpen} onOpenChange={setOpen}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>Stock splits</DialogTitle>
          <DialogDescription>
            Trading 212 exports only record stock splits from about December 2024. Check what was applied to your
            shares, and answer what your file cannot settle. Your answers stay in this tab and are gone when you
            reload.
          </DialogDescription>
        </DialogHeader>

        {nothing && (
          <p className="text-sm font-normal text-muted-foreground">No stock split was applied or suspected in this file.</p>
        )}

        {suspected.length > 0 && (
          <section aria-labelledby="splits-suspected" className="flex flex-col gap-3">
            <div id="splits-suspected">
              <Heading count={suspected.length}>
                Needs your confirmation <Badge variant="warning">Not applied</Badge>
              </Heading>
            </div>
            {suspected.map((split) => (
              <SuspectedSplitCard key={split.id} suspected={split} onAnswer={(factor) => answer(split, factor)} />
            ))}
          </section>
        )}

        {answered.length > 0 && (
          <section aria-labelledby="splits-answered">
            <div id="splits-answered">
              <Heading count={answered.length}>Your answers</Heading>
            </div>
            <ul className="divide-y divide-border">
              {answered.map((entry) => (
                <Row
                  key={entry.suspected.id}
                  ticker={entry.suspected.ticker}
                  name={entry.suspected.name}
                  detail={answerLabel(entry)}
                  note={describeSuspectedSplit(entry.suspected)}
                  action={
                    <Button size="sm" variant="outline" onClick={() => undo(entry)}>
                      Change
                    </Button>
                  }
                />
              ))}
            </ul>
          </section>
        )}

        {applied.length > 0 && (
          <section aria-labelledby="splits-applied">
            <div id="splits-applied">
              <Heading count={applied.length}>Applied</Heading>
            </div>
            <ul className="divide-y divide-border">
              {applied.map((split) => (
                <Row
                  key={splitKey(split)}
                  ticker={split.ticker}
                  name={split.name}
                  detail={describeSplit(split)}
                  note={describeSplitSource(split.source)}
                  action={
                    isSwitchable(split) && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => switchOff(split)}
                        aria-label={`Not a split: stop applying ${split.ratio} to ${split.ticker}`}
                      >
                        Not a split
                      </Button>
                    )
                  }
                />
              ))}
            </ul>
          </section>
        )}

        {switchedOff.length > 0 && (
          <section aria-labelledby="splits-switched-off">
            <div id="splits-switched-off">
              <Heading count={switchedOff.length}>Switched off by you</Heading>
            </div>
            <ul className="divide-y divide-border">
              {switchedOff.map((split) => (
                <Row
                  key={splitKey(split)}
                  ticker={split.ticker}
                  name={split.name}
                  detail={describeSplit(split)}
                  note={`${describeSplitSource(split.source)}. Not applied.`}
                  action={
                    <Button size="sm" variant="outline" onClick={() => restore(split)}>
                      Apply again
                    </Button>
                  }
                />
              ))}
            </ul>
          </section>
        )}

        <DialogFooter>
          <DialogClose asChild>
            <Button>Done</Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
