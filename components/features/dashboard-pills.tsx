'use client'

import { useMemo } from 'react'
import { capture } from '@/lib/analytics'
import { useShallow } from 'zustand/react/shallow'
import { Badge, badgeVariants } from '@/components/ui/badge'
import { Calendar, Split } from '@/components/icons'
import { cn } from '@/lib/utils'
import { formatDay } from '@/lib/format'
import { useDashboardStore } from '@/stores/useDashboardStore'

/** Date range covered by the loaded transactions, or null before data loads. */
function useFormattedRange () {
  const dateRange = useDashboardStore((state) => state.portfolio?.dateRange)

  return useMemo(() => {
    if (!dateRange?.start) return null
    const start = formatDay(dateRange.start)
    const end = formatDay(dateRange.end)
    return start === end ? start : `${start} – ${end}`
  }, [dateRange])
}

/**
 * Opens the split review. Always there while the file has a split that is
 * not in its own rows, or an answer the user gave, so a decision can be
 * looked at again after the toast is gone.
 */
function SplitReviewChip () {
  const { pending, reviewable, open } = useDashboardStore(
    useShallow((state) => {
      const quality = state.portfolio?.quality
      const unrecorded = quality?.appliedSplits.filter((split) => split.source !== 'export').length ?? 0
      return {
        pending: quality?.suspectedSplits.length ?? 0,
        reviewable: unrecorded + state.answeredSplits.length + state.switchedOffSplits.length,
        open: state.setSplitReviewOpen
      }
    })
  )
  if (pending === 0 && reviewable === 0) return null

  const label = pending > 0 ? `${pending} ${pending === 1 ? 'split' : 'splits'} to confirm` : 'Stock splits'
  return (
    <button
      type="button"
      onClick={() => {
        capture('split_review_opened', { origin: 'header' })
        open(true)
      }}
      className={cn(
        badgeVariants({ variant: pending > 0 ? 'warning' : 'secondary' }),
        "relative font-normal transition-[background-color,transform] duration-150 ease-ui hover:bg-muted motion-safe:active:scale-[0.96] before:absolute before:-inset-y-2 before:inset-x-0 before:content-['']",
        pending > 0 && 'hover:bg-warning/20'
      )}
      aria-label={pending > 0 ? `${label}: open the stock split review` : 'Open the stock split review'}
    >
      <Split size={12} className="shrink-0" aria-hidden="true" />
      <span className="figure">{label}</span>
    </button>
  )
}

/**
 * The context chips (date range, base currency and, when there is something
 * to check, the stock split review). Used in the header
 * from `lg` up and in the slim row under it on smaller screens.
 */
export function DashboardContextChips ({ className }: { className?: string }) {
  const formattedRange = useFormattedRange()
  const baseCurrency = useDashboardStore((state) => state.baseCurrency)

  if (formattedRange === null) return null

  return (
    <div className={cn('flex min-w-0 flex-wrap items-center gap-1.5', className)}>
      <Badge
        variant="secondary"
        className="min-w-0 font-normal"
        aria-label={`Data range: ${formattedRange}`}
      >
        <Calendar size={12} className="shrink-0 text-muted-foreground" />
        <span className="figure truncate">{formattedRange}</span>
      </Badge>
      <Badge
        variant="secondary"
        className="font-normal"
        aria-label={`Base currency: ${baseCurrency}`}
      >
        <span className="text-muted-foreground">Base currency</span>
        <span className="font-medium">{baseCurrency}</span>
      </Badge>
      <SplitReviewChip />
    </div>
  )
}

/**
 * Slim context row shown under the header below `lg`, where the header has
 * no room for the chips. Renders only when there is transaction data.
 */
export function DashboardPills () {
  const formattedRange = useFormattedRange()

  if (formattedRange === null) return null

  return (
    <div className="lg:hidden" role="region" aria-label="Dashboard context">
      <div className="mx-auto w-full max-w-shell px-4 pt-4 sm:px-6">
        <DashboardContextChips />
      </div>
    </div>
  )
}
