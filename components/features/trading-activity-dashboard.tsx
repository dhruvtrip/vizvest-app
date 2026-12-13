'use client'

import { useMemo, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { capture } from '@/lib/analytics'
import { AnimatedCurrency, AnimatedCount } from '@/components/ui/animated-number'
import { Table, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { cn } from '@/lib/utils'
import {
  formatCount,
  formatCurrency,
  formatDay,
  formatMonth,
  formatPercent,
  formatShares,
  formatSignedCurrency
} from '@/lib/format'
import { resultInBase, type Portfolio } from '@/lib/portfolio'
import {
  calculateTradingMetrics,
  datedActivity,
  datedTrades,
  monthlyVolumes,
  tradingYears,
  weekdayActivity
} from '@/lib/portfolio/metrics/trading'
import type { NormalizedTransaction } from '@/types/trading212'
import { useDashboardStore } from '@/stores/useDashboardStore'
import { TradingHeatmap } from '@/components/ui/trading-heatmap'
import { TradingStatsBento } from '@/components/features/trading-stats-bento'
import { Pagination } from '@/components/ui/pagination'
import { Tile, TileNote, TileTitle } from '@/components/ui/tile'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ArrowLeftRight, CalendarDays } from '@/components/icons'
import { BarRows, ChartCard, KpiTile, Legend, StackedColumns, type BarRow } from '@/components/charts'
import { NumberChange, Reveal, SlidingTabs, TextSwap, useReducedMotionSafe } from '@/components/motion'
import {
  DashboardPage,
  PageHeader,
  Region,
  chartGrid,
  kpiGrid
} from '@/components/features/dashboard-layout'

const ALL_YEARS = 'all'
const ITEMS_PER_PAGE = 50
/** Monday first; weekend days only appear when they have trades. */
const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0]
const WEEKEND = new Set([0, 6])

/** `share` is a percentage from the engine; nothing is shown when there are no trades to take a share of. */
const shareOfTrades = (share: number, total: number) =>
  total > 0 ? `${formatPercent(share)} of trades` : undefined

/** Tooltip for an amount in another account currency: shown as exported, counted in no figure. */
const leftOutNote = (baseCurrency: string) => `Not in ${baseCurrency}, left out of totals`

/**
 * Money figure for a KPI tile: counts up on load and rolls to the new value
 * when the year filter changes. Under reduced motion the changed digits
 * cross-fade in place instead.
 */
function MoneyFigure({ amount, currency, signed = false }: { amount: number; currency: string; signed?: boolean }) {
  const reduced = useReducedMotionSafe()
  const format = signed ? formatSignedCurrency : formatCurrency
  if (reduced) return <NumberChange value={format(amount, currency)} />
  return <AnimatedCurrency amount={amount} currency={currency} formatFn={format} className="figure" />
}

/** Count figure for a KPI tile, with the same motion rules as MoneyFigure. */
function CountFigure({ value }: { value: number }) {
  const reduced = useReducedMotionSafe()
  if (reduced) return <NumberChange value={String(value)} />
  return <AnimatedCount value={value} className="figure" />
}

/** Buy / Sell tag. The full order type (Limit buy, Stop sell) stays in the title and for screen readers. */
function ActionBadge({ transaction }: { transaction: NormalizedTransaction }) {
  const isBuy = transaction.kind === 'buy'
  return (
    <Badge variant={isBuy ? 'up' : 'down'} title={transaction.Action}>
      <span aria-hidden="true">{isBuy ? 'Buy' : 'Sell'}</span>
      <span className="sr-only">{transaction.Action}</span>
    </Badge>
  )
}

/** Designed empty state: icon, one plain sentence, a next step when there is one. */
function EmptyActivity({
  icon,
  title,
  body,
  action
}: {
  icon: React.ReactNode
  title: string
  body: string
  action?: React.ReactNode
}) {
  return (
    <Tile size="lg" className="flex flex-col items-center px-6 py-12 text-center sm:py-16">
      <span className="flex size-10 items-center justify-center rounded-full bg-background text-muted-foreground">
        {icon}
      </span>
      <h2 className="mt-4 text-base font-medium">{title}</h2>
      <p className="mt-1 max-w-sm text-sm leading-relaxed text-muted-foreground">{body}</p>
      {action ? <div className="mt-5">{action}</div> : null}
    </Tile>
  )
}

function ActivityHeader({ actions }: { actions?: React.ReactNode }) {
  return (
    <PageHeader
      title="Trading activity"
      description="Every buy and sell in your export, when you traded and how it went."
      actions={actions}
    />
  )
}

function NoTradingActivity({ className }: { className?: string }) {
  return (
    <DashboardPage className={className}>
      <ActivityHeader />
      <EmptyActivity
        icon={<ArrowLeftRight size={20} />}
        title="No trading activity found"
        body="This export has no buy or sell orders. Upload a Trading 212 export that covers your trades to see them here."
      />
    </DashboardPage>
  )
}

/** One row of the transaction table. Every amount is a field of the transaction, formatted. */
function TransactionRow({ transaction, baseCurrency }: { transaction: NormalizedTransaction; baseCurrency: string }) {
  const day = transaction.when?.dayKey
  const isSell = transaction.kind === 'sell'
  const totalCurrency = transaction['Currency (Total)']

  const result = isSell ? resultInBase(transaction) : null
  // A Result the engine cannot count (stated in another currency) is still shown, as exported.
  const uncountedResult = isSell && result === null && typeof transaction.Result === 'number' ? transaction.Result : null
  const resultTone = result === null ? '' : result > 0 ? 'text-up' : result < 0 ? 'text-down' : 'text-foreground'

  return (
    <TableRow>
      <TableCell className="figure whitespace-nowrap ps-4 pe-2 sm:ps-5 sm:pe-3 xl:pe-4">
        {/* The year drops off on the narrowest phones so the four key columns fit. */}
        <span className="max-[359px]:hidden">{formatDay(day)}</span>
        <span className="min-[360px]:hidden" title={formatDay(day)}>
          {formatDay(day, 'short')}
        </span>
      </TableCell>
      <TableCell className="px-2 sm:px-3 xl:px-4">
        <ActionBadge transaction={transaction} />
      </TableCell>
      <TableCell className="ticker whitespace-nowrap px-2 sm:px-3 xl:px-4">{transaction.Ticker || '-'}</TableCell>
      <TableCell className="hidden px-3 text-muted-foreground md:table-cell xl:px-4">
        <span className="block max-w-[6rem] truncate lg:max-w-[10rem] xl:max-w-[16rem]" title={transaction.Name || undefined}>
          {transaction.Name || '-'}
        </span>
      </TableCell>
      <TableCell className="figure hidden whitespace-nowrap px-4 text-right xl:table-cell">
        {formatShares(transaction['No. of shares'] ?? 0)}
      </TableCell>
      <TableCell className="figure hidden whitespace-nowrap px-3 text-right sm:table-cell xl:px-4">
        {formatCurrency(transaction['Price / share'] ?? 0, transaction['Currency (Price / share)'] || baseCurrency)}
      </TableCell>
      <TableCell className="figure whitespace-nowrap ps-2 pe-4 text-right font-medium sm:px-3 xl:px-4">
        {transaction.inBaseCurrency ? (
          formatCurrency(transaction.totalInBaseCurrency, baseCurrency)
        ) : (
          <span className="text-muted-foreground" title={leftOutNote(baseCurrency)}>
            {formatCurrency(transaction.Total, totalCurrency)}
          </span>
        )}
      </TableCell>
      <TableCell className={cn('figure hidden whitespace-nowrap ps-3 pe-5 text-right sm:table-cell xl:ps-4', resultTone)}>
        {result !== null ? (
          formatSignedCurrency(result, baseCurrency)
        ) : uncountedResult !== null ? (
          <span className="text-muted-foreground" title={leftOutNote(baseCurrency)}>
            {formatSignedCurrency(uncountedResult, transaction['Currency (Result)'] || totalCurrency)}
          </span>
        ) : (
          <span className="text-muted-foreground">
            <span aria-hidden="true">—</span>
            <span className="sr-only">No result</span>
          </span>
        )}
      </TableCell>
    </TableRow>
  )
}

interface TradingActivityDashboardProps {
  className?: string
}

/**
 * Trading activity: summary figures, calendar, patterns and the transaction
 * table. Render-only: every figure comes from `lib/portfolio`.
 */
export function TradingActivityDashboard({ className }: TradingActivityDashboardProps) {
  const portfolio = useDashboardStore((state) => state.portfolio)
  if (!portfolio) return <NoTradingActivity className={className} />
  return <TradingActivity portfolio={portfolio} className={className} />
}

function TradingActivity({ portfolio, className }: { portfolio: Portfolio; className?: string }) {
  const { transactions, positions, baseCurrency } = portfolio
  const allTrades = useMemo(() => datedTrades(transactions), [transactions])
  // Trades plus the result adjustments that belong to the same period's realised profit.
  const allActivity = useMemo(() => datedActivity(transactions), [transactions])
  const availableYears = useMemo(() => tradingYears(transactions), [transactions])

  // Year filter: one segmented control, "All" or a single year. Every figure,
  // chart and the table below follow it. A year the data no longer has falls back to "All".
  const [selectedYear, setSelectedYear] = useState<number | null>(null)
  const activeYear = selectedYear !== null && availableYears.includes(selectedYear) ? selectedYear : null
  const activeYearFilter = activeYear === null ? ALL_YEARS : String(activeYear)

  const [currentPage, setCurrentPage] = useState(1)

  const changeYearFilter = (value: string) => {
    if (value === activeYearFilter) return
    const year = value === ALL_YEARS ? null : Number(value)
    capture('trading_year_filter_changed', {
      action: year === null ? 'deselected' : 'selected',
      year: year ?? activeYear
    })

    setSelectedYear(year)
    setCurrentPage(1)
  }

  const filteredTrades = useMemo(
    () => (activeYear === null ? allTrades : allTrades.filter((trade) => trade.when?.year === activeYear)),
    [allTrades, activeYear]
  )

  // Most recent first. Copied before sorting so the engine's array is never mutated.
  const sortedTrades = useMemo(
    () => [...filteredTrades].sort((a, b) => (b.when?.sortKey ?? 0) - (a.when?.sortKey ?? 0)),
    [filteredTrades]
  )

  const totalPages = Math.max(1, Math.ceil(sortedTrades.length / ITEMS_PER_PAGE))
  // New data can leave fewer pages than the one being shown.
  const page = Math.min(currentPage, totalPages)
  const startIndex = (page - 1) * ITEMS_PER_PAGE
  const paginatedTrades = sortedTrades.slice(startIndex, startIndex + ITEMS_PER_PAGE)
  const showingText = `Showing ${startIndex + 1}–${Math.min(startIndex + ITEMS_PER_PAGE, sortedTrades.length)} of ${sortedTrades.length} transactions`

  const metrics = useMemo(
    () =>
      calculateTradingMetrics(
        activeYear === null ? allActivity : allActivity.filter((row) => row.when?.year === activeYear),
        positions,
        baseCurrency
      ),
    [allActivity, activeYear, positions, baseCurrency]
  )

  const [selectedWeekday, setSelectedWeekday] = useState<string | null>(null)
  const weekdays = useMemo(() => {
    const activity = weekdayActivity(filteredTrades)
    const shown = WEEKDAY_ORDER.map((weekday) => activity[weekday]).filter(
      (day) => !WEEKEND.has(day.weekday) || day.count > 0
    )
    const rows: BarRow[] = shown.map((day) => ({
      id: day.name.toLowerCase(),
      label: day.name,
      value: day.count,
      display: formatCount(day.count),
      note: shareOfTrades(day.share, day.count)
    }))
    const detail = new Map(shown.map((day) => [day.name.toLowerCase(), day]))
    return { rows, detail }
  }, [filteredTrades])

  const monthlyFlow = useMemo(
    () =>
      monthlyVolumes(filteredTrades).map(({ monthKey, buys, sells, total }) => ({
        id: monthKey,
        label: formatMonth(monthKey),
        values: { buys, sells },
        display: {
          buys: formatCurrency(buys, baseCurrency),
          sells: formatCurrency(sells, baseCurrency)
        },
        totalDisplay: formatCurrency(total, baseCurrency)
      })),
    [filteredTrades, baseCurrency]
  )

  const yearItems = useMemo(
    () => [
      { value: ALL_YEARS, label: 'All' },
      ...availableYears.map((year) => ({ value: String(year), label: String(year) }))
    ],
    [availableYears]
  )

  if (allTrades.length === 0) return <NoTradingActivity className={className} />

  const periodLabel = activeYear === null ? 'All years' : activeYearFilter
  const realizedTone = metrics.realizedPnL > 0 ? 'up' : metrics.realizedPnL < 0 ? 'down' : 'neutral'

  return (
    <DashboardPage className={className}>
      <ActivityHeader
        actions={
          <div className="max-w-full overflow-x-auto overscroll-x-contain">
            <SlidingTabs
              variant="segmented"
              size="sm"
              aria-label="Filter by year"
              items={yearItems}
              value={activeYearFilter}
              onValueChange={changeYearFilter}
            />
          </div>
        }
      />

      {filteredTrades.length === 0 ? (
        <EmptyActivity
          icon={<CalendarDays size={20} />}
          title={`No trades in ${periodLabel}`}
          body="Nothing was bought or sold in this period. Pick another year, or show every year."
          action={
            <Button variant="outline" onClick={() => changeYearFilter(ALL_YEARS)}>
              Show all years
            </Button>
          }
        />
      ) : (
        <>
          <Region id="activity-summary" label="Summary" action={periodLabel}>
            <div className={kpiGrid}>
              <KpiTile
                label="Transactions"
                value={<CountFigure value={metrics.totalTransactions} />}
                sub={`Avg ${formatCurrency(metrics.averageTransactionSize, baseCurrency)} per trade`}
              />
              <KpiTile
                label="Buys"
                value={<CountFigure value={metrics.buyCount} />}
                sub={shareOfTrades(metrics.buyShare, metrics.totalTransactions)}
              />
              <KpiTile
                label="Sells"
                value={<CountFigure value={metrics.sellCount} />}
                sub={shareOfTrades(metrics.sellShare, metrics.totalTransactions)}
              />
              <KpiTile
                label="Win rate"
                value={<NumberChange value={`${metrics.winRate.toFixed(1)}%`} />}
                tone={metrics.sellsWithResult > 0 && metrics.winRate >= 50 ? 'up' : 'neutral'}
                sub={
                  metrics.sellsWithResult > 0
                    ? `${metrics.profitableTrades}W / ${metrics.losingTrades}L${metrics.breakEvenTrades > 0 ? ` / ${metrics.breakEvenTrades} even` : ''}`
                    : 'No sells yet'
                }
                hint="Share of sells that closed at a profit, from the Result column of your export."
              />
              <KpiTile
                label="Realised profit"
                value={<MoneyFigure amount={metrics.realizedPnL} currency={baseCurrency} signed />}
                tone={realizedTone}
                sub={`From ${formatCount(metrics.sellsWithResult)} ${metrics.sellsWithResult === 1 ? 'sell' : 'sells'}`}
                hint={
                  metrics.resultAdjustments !== 0
                    ? `Sum of the Result column on sells in this period, in your base currency. Includes ${formatSignedCurrency(metrics.resultAdjustments, baseCurrency)} of result adjustments made by Trading 212.`
                    : 'Sum of the Result column on sells in this period, in your base currency.'
                }
              />
              <KpiTile
                label="Buy volume"
                value={<MoneyFigure amount={metrics.totalBuyVolume} currency={baseCurrency} />}
                sub={
                  metrics.buyCount > 0
                    ? `Avg ${formatCurrency(metrics.averageBuySize, baseCurrency)} per buy`
                    : 'No buys'
                }
              />
              <KpiTile
                label="Sell volume"
                value={<MoneyFigure amount={metrics.totalSellVolume} currency={baseCurrency} />}
                sub={
                  metrics.sellCount > 0
                    ? `Avg ${formatCurrency(metrics.averageSellSize, baseCurrency)} per sell`
                    : 'No sells'
                }
              />
              <KpiTile
                label="Most traded stock"
                value={
                  metrics.mostTradedStock ? (
                    <TextSwap text={metrics.mostTradedStock.ticker} className="ticker" />
                  ) : (
                    'N/A'
                  )
                }
                sub={
                  metrics.mostTradedStock
                    ? `${formatCount(metrics.mostTradedStock.count)} trades · ${metrics.mostTradedStock.name}`
                    : undefined
                }
              />
            </div>
          </Region>

          <Region id="activity-calendar" label="Calendar">
            <Reveal>
              <TradingHeatmap
                transactions={filteredTrades}
                formatVolume={(amount) => formatCurrency(amount, baseCurrency)}
              />
            </Reveal>
          </Region>

          <Region id="activity-patterns" label="Patterns">
            <Reveal className={chartGrid}>
              <ChartCard title="Trades by weekday" color={3} note={`${formatCount(metrics.totalTransactions)} trades`}>
                <BarRows
                  rows={weekdays.rows}
                  color={3}
                  emphasis="max"
                  labelWidth={88}
                  aria-label={`Trades by weekday, ${periodLabel}`}
                  selectedId={selectedWeekday}
                  onSelect={(id) => setSelectedWeekday((current) => (current === id ? null : id))}
                  renderDetail={(row) => {
                    const detail = weekdays.detail.get(row.id)
                    if (!detail) return null
                    return (
                      <p className="figure flex flex-wrap gap-x-4 gap-y-1 text-xs font-normal text-muted-foreground">
                        <span>
                          <span className="text-foreground">{detail.buys}</span> {detail.buys === 1 ? 'buy' : 'buys'}
                        </span>
                        <span>
                          <span className="text-foreground">{detail.sells}</span> {detail.sells === 1 ? 'sell' : 'sells'}
                        </span>
                        <span>
                          <span className="text-foreground">{formatCurrency(detail.volume, baseCurrency)}</span> traded
                        </span>
                      </p>
                    )
                  }}
                />
              </ChartCard>
              <ChartCard title="Buys and sells by month" note={`Volume in ${baseCurrency}`}>
                <StackedColumns
                  series={[
                    { key: 'buys', label: 'Buys', color: 1 },
                    { key: 'sells', label: 'Sells', color: 6 }
                  ]}
                  data={monthlyFlow}
                  height={168}
                  aria-label={`Buy and sell volume by month in ${baseCurrency}, ${periodLabel}`}
                />
                <Legend
                  className="mt-3"
                  items={[
                    { id: 'buys', label: 'Buys', color: 1, value: formatCurrency(metrics.totalBuyVolume, baseCurrency) },
                    { id: 'sells', label: 'Sells', color: 6, value: formatCurrency(metrics.totalSellVolume, baseCurrency) }
                  ]}
                />
              </ChartCard>
            </Reveal>
          </Region>
        </>
      )}

      <TradingStatsBento transactions={transactions} />

      {filteredTrades.length > 0 ? (
        <Region id="activity-transactions" label="Transactions">
          <Tile size="flush">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 px-4 pb-3 pt-4 sm:px-5 sm:pt-5">
              <TileTitle>All transactions</TileTitle>
              <TileNote className="figure">
                {sortedTrades.length} {sortedTrades.length === 1 ? 'transaction' : 'transactions'} in the selected period
              </TileNote>
            </div>
            <Table className="text-xs sm:text-sm">
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="ps-4 pe-2 sm:ps-5 sm:pe-3 xl:pe-4">Date</TableHead>
                  <TableHead className="px-2 sm:px-3 xl:px-4">Action</TableHead>
                  <TableHead className="px-2 sm:px-3 xl:px-4">Ticker</TableHead>
                  <TableHead className="hidden px-3 md:table-cell xl:px-4">Name</TableHead>
                  <TableHead className="hidden px-4 text-right xl:table-cell">Shares</TableHead>
                  <TableHead className="hidden px-3 text-right sm:table-cell xl:px-4">Price</TableHead>
                  <TableHead className="ps-2 pe-4 text-right sm:px-3 xl:px-4">Total</TableHead>
                  <TableHead className="hidden ps-3 pe-5 text-right sm:table-cell xl:ps-4">Result</TableHead>
                </TableRow>
              </TableHeader>
              <AnimatePresence mode="wait" initial={false}>
                <motion.tbody
                  key={page}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.15 }}
                  className="[&_tr:last-child]:border-0"
                >
                  {paginatedTrades.map((transaction) => (
                    <TransactionRow
                      key={transaction.ID || `${transaction.Time}-${transaction.Ticker}`}
                      transaction={transaction}
                      baseCurrency={baseCurrency}
                    />
                  ))}
                </motion.tbody>
              </AnimatePresence>
            </Table>

            {totalPages > 1 && (
              <div className="flex flex-col items-center justify-between gap-3 border-t border-border px-4 py-3 sm:flex-row sm:px-5">
                <p className="figure text-xs font-normal text-muted-foreground">{showingText}</p>
                <Pagination currentPage={page} totalPages={totalPages} onPageChange={setCurrentPage} />
              </div>
            )}
          </Tile>
        </Region>
      ) : null}
    </DashboardPage>
  )
}
