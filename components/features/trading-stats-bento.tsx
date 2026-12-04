'use client'

import { useRef, useEffect, useMemo, useState } from 'react'
import { useInView, animate } from 'framer-motion'
import { KpiTile } from '@/components/charts'
import { Reveal, useReducedMotionSafe } from '@/components/motion'
import { Flame, CalendarDays, Star, Calendar, Gauge } from '@/components/icons'
import { Region, kpiGridFive } from '@/components/features/dashboard-layout'
import type { NormalizedTransaction } from '@/types/trading212'
import { formatDay, formatMonth } from '@/lib/format'
import { computeTradingStats } from '@/lib/portfolio/metrics/trading'

interface TradingStatsBentoProps {
  transactions: NormalizedTransaction[]
  className?: string
}

/** Counts up from 0 the first time it scrolls into view; shows the value at once under reduced motion. */
function AnimatedNumber({ value, decimals = 0 }: { value: number; decimals?: number }) {
  const ref = useRef<HTMLSpanElement>(null)
  const inView = useInView(ref, { once: true, margin: '-20% 0px' })
  const reduced = useReducedMotionSafe()
  const [animated, setAnimated] = useState(0)

  useEffect(() => {
    if (!inView || reduced) return
    const controls = animate(0, value, {
      duration: 0.8,
      ease: 'easeOut',
      onUpdate: setAnimated,
    })
    return () => controls.stop()
  }, [inView, value, reduced])

  const display = reduced ? value : animated

  return (
    <span ref={ref}>
      <span aria-hidden="true">{display.toFixed(decimals)}</span>
      <span className="sr-only">{value.toFixed(decimals)}</span>
    </span>
  )
}

const Unit = ({ children }: { children: React.ReactNode }) => (
  <span className="ms-1 text-sm font-normal text-muted-foreground">{children}</span>
)

const iconProps = { size: 14, className: 'text-muted-foreground' } as const

export function TradingStatsBento({ transactions, className }: TradingStatsBentoProps) {
  const stats = useMemo(() => computeTradingStats(transactions), [transactions])
  if (!stats) return null

  const { longestStreak, busiestDay, favoriteDay, mostActiveMonth } = stats
  const streakRange = longestStreak
    ? `${formatDay(longestStreak.startDay, 'short')} – ${formatDay(longestStreak.endDay)}`
    : '—'
  const streakDays = longestStreak?.days ?? 0
  const busiestCount = busiestDay?.count ?? 0

  return (
    <Region
      id="activity-highlights"
      label="Highlights"
      action="All time, not affected by the year filter"
      className={className}
    >
      <Reveal className={kpiGridFive} data-testid="trading-stats-bento">
        <KpiTile
          icon={<Flame {...iconProps} />}
          label="Longest streak"
          value={
            <>
              <AnimatedNumber value={streakDays} />
              <Unit>{streakDays === 1 ? 'day' : 'days'}</Unit>
            </>
          }
          sub={streakRange}
          hint="Most trading days in a row, counting calendar days."
        />
        <KpiTile
          icon={<CalendarDays {...iconProps} />}
          label="Busiest day"
          value={
            <>
              <AnimatedNumber value={busiestCount} />
              <Unit>{busiestCount === 1 ? 'trade' : 'trades'}</Unit>
            </>
          }
          sub={formatDay(busiestDay?.day, 'weekday')}
        />
        <KpiTile
          icon={<Star {...iconProps} />}
          label="Favourite day"
          value={favoriteDay?.day ?? '—'}
          sub={favoriteDay ? `${favoriteDay.percentage}% of trades` : '—'}
        />
        <KpiTile
          icon={<Calendar {...iconProps} />}
          label="Most active month"
          value={mostActiveMonth ? formatMonth(mostActiveMonth.monthKey) : '—'}
          sub={mostActiveMonth ? `${mostActiveMonth.count} trades` : '—'}
        />
        <KpiTile
          icon={<Gauge {...iconProps} />}
          label="Trades per active day"
          value={<AnimatedNumber value={stats.tradesPerActiveDay} decimals={1} />}
          sub="Average on days you traded"
          // Fifth of five: in the two-column layout it takes the whole last row so its label never truncates.
          className="min-[380px]:max-md:col-span-2"
        />
      </Reveal>
    </Region>
  )
}
