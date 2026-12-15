'use client'

import { useMemo, useState } from 'react'
import { capture } from '@/lib/analytics'
import { Tile } from '@/components/ui/tile'
import { badgeVariants } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { BarRows, ChartCard, Donut, ShareList, foldSeries, isOther, seriesAt, type BarRow, type Segment } from '@/components/charts'
import { AutoHeight } from '@/components/motion'
import { ChartBar, ChartPie, ChevronRight, Folder } from '@/components/icons'
import { Region, chartGrid } from '@/components/features/dashboard-layout'
import { cn } from '@/lib/utils'
import { formatCurrency, formatShares, formatSignedCurrency } from '@/lib/format'
import { getPositionPartialExplanation, getSplitExplanation } from '@/lib/data-notes'
import type { Position } from '@/lib/portfolio'
import { calculateOverview } from '@/lib/portfolio/metrics/overview'
import { useDashboardStore } from '@/stores/useDashboardStore'

interface PortfolioOverviewProps {
  className?: string
}

const holdingsGrid = 'grid grid-cols-1 gap-3 min-[380px]:grid-cols-2 md:grid-cols-3 xl:grid-cols-4'

/** Results smaller than half a cent would print as zero. */
const SHOWN_RESULT_MINIMUM = 0.005

const stocks = (count: number) => `${count} ${count === 1 ? 'stock' : 'stocks'}`

interface Figure {
  label: string
  value: string
  className?: string
}

/** One label and figure. The figure never wraps; on a very narrow tile it drops under its label. */
function FigureRow({ label, value, className }: Figure) {
  return (
    <span className="flex flex-wrap items-baseline justify-between gap-x-3">
      <span className="text-xs font-normal text-muted-foreground">{label}</span>
      <span className={cn('figure ms-auto whitespace-nowrap text-sm font-medium', className)}>{value}</span>
    </span>
  )
}

function QualityBadge({ position }: { position: Position }) {
  if (position.quality === 'verified') return null
  const partial = position.quality === 'partial'
  // A suspected split is the one kind of doubt the user can settle themselves.
  const label = position.partialReason === 'jump' ? 'Needs confirmation' : partial ? 'Partial' : 'Split adjusted'
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className={cn(badgeVariants({ variant: partial ? 'warning' : 'secondary' }), 'h-5 shrink-0 px-2 font-normal')}>
          {label}
        </span>
      </TooltipTrigger>
      <TooltipContent side="top" className="max-w-xs">
        {partial ? getPositionPartialExplanation(position) : getSplitExplanation(position)}
      </TooltipContent>
    </Tooltip>
  )
}

/** The figures shown on a position's tile, by what is known about it. */
function tileFigures(position: Position): Figure[] {
  const currency = position.baseCurrency
  // Dividends only: no trade or share movement of this stock is in the file.
  if (position.listings.length === 0) {
    if (position.dividendsNet === 0 && position.capitalReturned !== 0) {
      return [{ label: 'Capital returned', value: formatCurrency(position.capitalReturned, currency) }]
    }
    return [{ label: 'Dividends', value: formatCurrency(position.dividendsNet, currency) }]
  }
  const result: Figure = {
    label: 'Result',
    value: formatSignedCurrency(position.realizedResult, currency),
    className: position.realizedResult < 0 ? 'text-down' : 'text-up'
  }
  if (position.status === 'closed') return [result]
  // Sales of shares the file never shows being bought: what is held now cannot be told.
  if (position.status === 'unknown') return [{ label: 'Shares held', value: 'Unknown' }, result]
  if (position.costBasis === null) {
    // Part of the history is missing: the file's trades add up to this, which may not be what is held.
    return [
      { label: 'Shares in this file', value: formatShares(position.shares) },
      { label: 'Cost basis', value: 'Unknown' }
    ]
  }
  return [
    { label: 'Shares', value: formatShares(position.shares) },
    { label: 'Cost basis', value: formatCurrency(position.costBasis, currency) }
  ]
}

/** A stock as a tile that opens its page. */
function PositionTile({ position, onClick }: { position: Position; onClick: () => void }) {
  const held = position.status === 'holding'
  return (
    <Tile asChild interactive>
      <button
        type="button"
        onClick={onClick}
        className="group flex h-full w-full flex-col gap-4"
        aria-label={`View details for ${position.ticker} - ${position.name}${position.quality === 'partial' ? ' (partial data)' : ''}`}
      >
        <span className="flex w-full items-start gap-2">
          <span className="min-w-0 flex-1">
            <span className="flex min-w-0 items-center gap-1.5">
              <span className={cn('ticker truncate text-base', held ? 'text-foreground' : 'text-muted-foreground')}>
                {position.ticker}
              </span>
              <QualityBadge position={position} />
            </span>
            <span className="mt-0.5 block truncate text-sm text-muted-foreground">{position.name}</span>
          </span>
          <ChevronRight
            size={16}
            className="mt-1 shrink-0 text-muted-foreground transition-colors duration-150 ease-ui group-hover:text-foreground motion-safe:transition-[color,transform] motion-safe:group-hover:translate-x-0.5"
            aria-hidden="true"
          />
        </span>

        <span className="mt-auto flex w-full flex-col gap-1">
          {tileFigures(position).map((figure) => (
            <FigureRow key={figure.label} {...figure} />
          ))}
        </span>
      </button>
    </Tile>
  )
}

/** Quiet empty state inside a chart card, the same height as the chart it stands in for. */
function ChartEmptyState({ icon: Icon, title, detail }: { icon: React.ElementType; title: string; detail: string }) {
  return (
    <div className="flex min-h-40 flex-col items-center justify-center gap-2 rounded-xl bg-background px-6 py-8 text-center">
      <Icon size={20} className="text-muted-foreground" aria-hidden="true" />
      <p className="text-sm font-medium">{title}</p>
      <p className="max-w-xs text-sm text-muted-foreground">{detail}</p>
    </div>
  )
}

/** Cost basis per current holding: the top five and everything else as "Other". */
function AllocationChart({
  holdings,
  total,
  unknownCount,
  baseCurrency
}: {
  holdings: Position[]
  /** Cost basis of the holdings that have one. */
  total: number
  /** Holdings left out because their cost basis is unknown. */
  unknownCount: number
  baseCurrency: string
}) {
  const [activeId, setActiveId] = useState<string | null>(null)

  const segments = useMemo(() => {
    const items = holdings
      .filter((position) => position.costBasis !== null && position.costBasis > 0)
      .map((position) => ({ id: position.id, label: position.ticker, value: position.costBasis ?? 0 }))
    const segments: Segment[] = foldSeries(items, 6).map((item, i) => ({
      id: item.id,
      label: isOther(item) ? `Other (${item.members.length})` : item.label,
      value: item.value,
      display: formatCurrency(item.value, baseCurrency),
      color: seriesAt(i)
    }))
    return segments
  }, [holdings, baseCurrency])

  const footnote =
    'Cost basis: what you paid, before fees, for the shares you still hold, at average cost.' +
    (unknownCount > 0
      ? ` ${unknownCount === 1 ? '1 holding is' : `${unknownCount} holdings are`} left out because part of ${unknownCount === 1 ? 'its' : 'their'} history is missing.`
      : '')

  return (
    <ChartCard title="Allocation by holding" color={1} footnote={footnote}>
      {segments.length === 0 ? (
        <ChartEmptyState
          icon={ChartPie}
          title="Nothing to show yet"
          detail="Allocation appears here for shares you hold whose purchases are in this export."
        />
      ) : (
        <div className="flex h-full flex-col items-center justify-center gap-8 py-4 min-[520px]:flex-row min-[520px]:gap-10 lg:flex-col lg:gap-8 xl:flex-row xl:gap-10">
          <Donut
            segments={segments}
            aria-label="Allocation of cost basis by holding"
            size={208}
            thickness={22}
            activeId={activeId}
            onActiveChange={setActiveId}
          >
            <span className="flex flex-col items-center px-3 text-center">
              <span className="text-sm font-normal text-muted-foreground">Cost basis</span>
              <span className="figure mt-1 whitespace-nowrap text-xl font-semibold tracking-[-0.01em]">
                {formatCurrency(total, baseCurrency)}
              </span>
            </span>
          </Donut>
          <ShareList
            className="w-full min-w-0 max-w-sm flex-1"
            items={segments.map((segment) => ({
              id: segment.id,
              label: segment.label,
              color: segment.color,
              share: total > 0 ? segment.value / total : 0,
              value: segment.display
            }))}
            activeId={activeId}
            onActiveChange={setActiveId}
          />
        </div>
      )}
    </ChartCard>
  )
}

/** Realised profit or loss per stock, largest results first. */
function RealisedChart({ positions, baseCurrency }: { positions: Position[]; baseCurrency: string }) {
  const rows: BarRow[] = useMemo(
    () =>
      positions
        .filter((position) => Math.abs(position.realizedResult) >= SHOWN_RESULT_MINIMUM)
        .sort((a, b) => Math.abs(b.realizedResult) - Math.abs(a.realizedResult))
        .map((position) => ({
          id: position.id,
          label: position.ticker,
          note: position.name,
          value: position.realizedResult,
          display: formatSignedCurrency(position.realizedResult, baseCurrency)
        })),
    [positions, baseCurrency]
  )

  return (
    <ChartCard
      title="Realised profit by stock"
      footnote="From the Result column of every sale in your export, before fees."
    >
      {rows.length === 0 ? (
        <ChartEmptyState
          icon={ChartBar}
          title="No sales yet"
          detail="Realised profit shows up here once you sell shares."
        />
      ) : (
        <BarRows
          rows={rows}
          color={1}
          signed
          emphasis="none"
          labelWidth={120}
          maxRows={8}
          aria-label="Realised profit or loss by stock"
        />
      )}
    </ChartCard>
  )
}

const CLOSED_PREVIEW = 8

function EmptyState() {
  return (
    <Tile className="flex flex-col items-center gap-2 px-6 py-12 text-center">
      <Folder size={20} className="text-muted-foreground" aria-hidden="true" />
      <p className="text-sm font-medium">No stocks found</p>
      <p className="text-sm text-muted-foreground">
        Upload a CSV file to see your portfolio
      </p>
    </Tile>
  )
}

type PositionSource = 'holding' | 'sold' | 'incomplete'

/**
 * Allocation and realised profit charts, then the current holdings and the
 * closed positions as grids of tiles that open each stock.
 */
export function PortfolioOverview({ className }: PortfolioOverviewProps) {
  const portfolio = useDashboardStore((state) => state.portfolio)
  const setSelectedPositionId = useDashboardStore((state) => state.setSelectedPositionId)
  const [showAllClosed, setShowAllClosed] = useState(false)

  const groups = useMemo(() => {
    const positions = portfolio?.positions ?? []
    return {
      holdings: positions.filter((position) => position.status === 'holding'),
      closed: positions.filter((position) => position.status === 'closed'),
      // Sales or dividends for shares the file never shows being bought: neither held nor closed, as far as it shows.
      incomplete: positions.filter((position) => position.status === 'unknown')
    }
  }, [portfolio])
  const overview = useMemo(() => (portfolio ? calculateOverview(portfolio) : null), [portfolio])

  if (!portfolio || !overview || portfolio.positions.length === 0) {
    return <EmptyState />
  }

  const { baseCurrency } = portfolio
  const { holdings, closed, incomplete } = groups
  const { closedResult } = overview
  const visibleClosed = showAllClosed ? closed : closed.slice(0, CLOSED_PREVIEW)

  const open = (position: Position, source: PositionSource) => {
    capture('stock_selected', { source })
    setSelectedPositionId(position.id)
  }

  const tiles = (positions: Position[], source: PositionSource, label: string) => (
    <ul className={holdingsGrid} aria-label={label}>
      {positions.map((position) => (
        <li key={position.id} className="min-w-0">
          <PositionTile position={position} onClick={() => open(position, source)} />
        </li>
      ))}
    </ul>
  )

  return (
    <TooltipProvider delayDuration={200}>
      <div className={className}>
        <Region label="Where your money is" id="portfolio-allocation-heading">
          <div className={chartGrid}>
            <AllocationChart
              holdings={holdings}
              total={overview.holdingsCostBasis}
              unknownCount={overview.holdingsWithoutCostBasis}
              baseCurrency={baseCurrency}
            />
            <RealisedChart positions={portfolio.positions} baseCurrency={baseCurrency} />
          </div>
        </Region>

        {holdings.length > 0 && (
          <Region
            label="Current holdings"
            id="portfolio-heading"
            action={<span className="figure" aria-label={`${stocks(holdings.length)} in portfolio`}>{stocks(holdings.length)}</span>}
          >
            {tiles(holdings, 'holding', 'Current stock holdings')}
          </Region>
        )}

        {closed.length > 0 && (
          <Region
            label="Closed positions"
            id="sold-positions-heading"
            action={
              <span className="flex items-center gap-3">
                <span className="figure" aria-label={`${stocks(closed.length)} sold`}>{stocks(closed.length)}</span>
                <span
                  className={cn('figure whitespace-nowrap font-medium', closedResult < 0 ? 'text-down' : 'text-up')}
                  aria-label={`Total realised ${closedResult < 0 ? 'loss' : 'profit'}: ${formatSignedCurrency(closedResult, baseCurrency)}`}
                >
                  Total {formatSignedCurrency(closedResult, baseCurrency)}
                </span>
              </span>
            }
          >
            <AutoHeight>{tiles(visibleClosed, 'sold', 'Sold stock positions')}</AutoHeight>
            {closed.length > CLOSED_PREVIEW && (
              <Button
                variant="ghost"
                size="sm"
                className="-ms-3 mt-2"
                aria-expanded={showAllClosed}
                onClick={() => setShowAllClosed((value) => !value)}
              >
                {showAllClosed ? 'Show fewer' : `Show all closed positions (${closed.length})`}
              </Button>
            )}
          </Region>
        )}

        {incomplete.length > 0 && (
          <Region
            label="Incomplete history"
            id="incomplete-history-heading"
            action={<span className="figure">{stocks(incomplete.length)}</span>}
          >
            <p className="mb-3 max-w-2xl text-sm text-muted-foreground">
              This export shows sales or dividends for these stocks, but not the purchases behind them. It cannot tell
              whether you still hold any.
            </p>
            {tiles(incomplete, 'incomplete', 'Stocks whose purchases are missing from this export')}
          </Region>
        )}

        {holdings.length === 0 && closed.length > 0 && incomplete.length === 0 && (
          <p className="mt-4 text-sm text-muted-foreground">
            No current holdings. Every position in this export has been sold.
          </p>
        )}
      </div>
    </TooltipProvider>
  )
}
