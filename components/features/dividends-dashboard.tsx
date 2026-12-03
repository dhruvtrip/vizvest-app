'use client'

import { useMemo, useState } from 'react'
import posthog from 'posthog-js'
import { AnimatedCurrency, AnimatedCount } from '@/components/ui/animated-number'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@/components/ui/table'
import { Tile, TileNote } from '@/components/ui/tile'
import { Pagination } from '@/components/ui/pagination'
import { cn } from '@/lib/utils'
import { formatCurrency, formatDay, formatMonth, formatSignedCurrency, getCurrencySymbol } from '@/lib/format'
import {
  dividendGrowth,
  dividendsByPeriod,
  quarterLabel,
  summarizeDividends,
  type DividendSummary,
  type StockDividends
} from '@/lib/portfolio/metrics/dividends'
import { useDashboardStore } from '@/stores/useDashboardStore'
import {
  AreaTrend,
  BarRows,
  ChartCard,
  ColumnPlot,
  KpiTile,
  StackedMeter,
  type AreaDatum,
  type BarRow
} from '@/components/charts'
import { SlidingTabs } from '@/components/motion'
import { DashboardPage, PageHeader, Region, chartGrid, kpiGridFive } from '@/components/features/dashboard-layout'
import {
  UnconvertedTaxNote,
  highestPeriod,
  paymentCountLabel,
  toPeriodColumns
} from '@/components/features/dividend-section'
import { ArrowDown, ArrowUp, ArrowUpDown, HandCoins } from '@/components/icons'

const NO_VALUE = '—'
const PAGE_SIZE = 15
const MAX_STOCK_BARS = 10
const CHART_HEIGHT = 168
const YEAR_LABEL_WIDTH = 96
const STOCK_LABEL_WIDTH = 120

type ViewMode = 'month' | 'quarter'
type SortField = 'dividends' | 'avgPayment' | 'payments'
type SortDirection = 'asc' | 'desc'

const VIEW_MODES: Array<{ value: ViewMode; label: string }> = [
  { value: 'month', label: 'Monthly' },
  { value: 'quarter', label: 'Quarterly' }
]

const PERIOD_LABEL: Record<ViewMode, (key: string) => string> = {
  month: (key) => formatMonth(key),
  quarter: quarterLabel
}

const SORT_LABEL: Record<SortField, string> = {
  dividends: 'total dividends',
  payments: 'payments',
  avgPayment: 'average per payment'
}

const SORT_VALUE: Record<SortField, (stock: StockDividends) => number> = {
  dividends: (stock) => stock.net,
  payments: (stock) => stock.paymentCount,
  avgPayment: (stock) => average(stock.net, stock.paymentCount)
}

function average(total: number, count: number): number {
  return count > 0 ? total / count : 0
}

/** `part` as a percentage of `whole`; 0 when there is no whole to measure against. */
function percentOf(part: number, whole: number): number {
  return whole > 0 ? (part / whole) * 100 : 0
}

function median(values: number[]): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

function formatPercent(value: number): string {
  return `${new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 }).format(value)}%`
}

/** Short currency figure for chart labels: "€1.2K", "€85", "€8.7" */
function formatCompactCurrency(amount: number, currency: string): string {
  const abs = Math.abs(amount)
  const formatted = new Intl.NumberFormat('en-US', {
    notation: 'compact',
    maximumFractionDigits: abs > 0 && abs < 10 ? 1 : 0
  }).format(abs)
  return `${amount < 0 ? '-' : ''}${getCurrencySymbol(currency)}${formatted}`
}

function growthDelta(growth: number | undefined): BarRow['delta'] {
  if (growth === undefined) return undefined
  return {
    display: `${growth >= 0 ? '+' : ''}${growth.toFixed(1)}%`,
    tone: growth > 0 ? 'up' : growth < 0 ? 'down' : 'neutral'
  }
}

function hasNegative(data: Array<{ value: number }>): boolean {
  return data.some((datum) => datum.value < 0)
}

function stockCountLabel(count: number): string {
  return `${count} ${count === 1 ? 'stock' : 'stocks'}`
}

interface DividendsDashboardProps {
  className?: string
}

/** Dividend income across every position in the file. */
export function DividendsDashboard({ className }: DividendsDashboardProps) {
  const portfolio = useDashboardStore((state) => state.portfolio)
  const summary = useMemo(
    () => (portfolio ? summarizeDividends(portfolio.transactions, portfolio.positions) : null),
    [portfolio]
  )

  return (
    <DashboardPage className={className}>
      {portfolio && summary && summary.paymentCount > 0 ? (
        <DividendsView summary={summary} baseCurrency={portfolio.baseCurrency} />
      ) : (
        <NoDividends />
      )}
    </DashboardPage>
  )
}

function NoDividends() {
  return (
    <>
      <PageHeader title="Dividends" description="Dividend income from the stocks in your file." />
      <Tile className="flex flex-col items-center px-6 py-14 text-center">
        <HandCoins size={28} className="text-muted-foreground" />
        <p className="mt-4 text-sm font-medium">No dividends in this file</p>
        <p className="mt-1 max-w-sm text-sm leading-relaxed text-muted-foreground">
          None of the transactions are dividend payments. Upload an export that covers a period when your
          holdings paid out to see your income here.
        </p>
      </Tile>
    </>
  )
}

interface DividendsViewProps {
  summary: DividendSummary
  baseCurrency: string
}

function DividendsView({ summary, baseCurrency }: DividendsViewProps) {
  const [viewMode, setViewMode] = useState<ViewMode>('month')
  const { payments, byStock, totalGross, totalTax, totalNet, paymentCount } = summary

  const cumulativeSeries: AreaDatum[] = useMemo(
    () =>
      dividendsByPeriod(payments, 'month').map((month) => ({
        id: month.key,
        label: formatMonth(month.key),
        value: month.cumulative,
        display: formatCurrency(month.cumulative, baseCurrency)
      })),
    [payments, baseCurrency]
  )

  const periods = useMemo(() => dividendsByPeriod(payments, viewMode), [payments, viewMode])
  const periodColumns = useMemo(
    () => toPeriodColumns(periods, PERIOD_LABEL[viewMode], baseCurrency),
    [periods, viewMode, baseCurrency]
  )
  const periodMedian = useMemo(() => median(periods.map((period) => period.amount)), [periods])
  const bestPeriod = useMemo(() => highestPeriod(periods), [periods])

  const yearRows: BarRow[] = useMemo(
    () =>
      dividendGrowth(payments).map((year) => ({
        id: year.year,
        label: year.year,
        note: paymentCountLabel(year.paymentCount),
        value: year.total,
        display: formatCurrency(year.total, baseCurrency),
        delta: growthDelta(year.growth)
      })),
    [payments, baseCurrency]
  )

  const handleViewModeChange = (mode: ViewMode) => {
    setViewMode(mode)
    posthog.capture('dividend_view_mode_changed', { view_mode: mode })
  }

  const taxShare = formatPercent(percentOf(totalTax, totalGross))
  // Payments are oldest first, so the last one is the most recent.
  const lastPaymentDay = payments[payments.length - 1].day
  const meterTitle = baseCurrency === 'EUR' ? 'Where each euro went' : 'Net income and tax'

  return (
    <>
      <PageHeader title="Dividends" description={`Every dividend payment in your file, in ${baseCurrency}.`} />

      <Region label="Summary" id="dividends-summary">
        <div className={kpiGridFive}>
          <KpiTile
            label="Gross dividends"
            value={<AnimatedCurrency amount={totalGross} currency={baseCurrency} formatFn={formatCurrency} />}
            sub="Before withholding tax"
            hint="What the companies paid out: the net amount you received plus the tax withheld at source."
          />
          <KpiTile
            label="Withholding tax"
            value={<AnimatedCurrency amount={totalTax} currency={baseCurrency} formatFn={formatCurrency} />}
            sub={`${taxShare} of gross`}
            hint="Tax taken at source before the payment reached your account. Tax stated in the share's currency is converted at the rate of the payment it belongs to."
          />
          <KpiTile
            label="Net dividends"
            tone={totalNet < 0 ? 'down' : 'up'}
            value={<AnimatedCurrency amount={totalNet} currency={baseCurrency} formatFn={formatSignedCurrency} />}
            sub="Paid into your account"
          />
          <KpiTile
            label="Payments"
            value={<AnimatedCount value={paymentCount} />}
            sub={`From ${stockCountLabel(byStock.length)}`}
          />
          <KpiTile
            label="Average per payment"
            value={
              <AnimatedCurrency
                amount={average(totalNet, paymentCount)}
                currency={baseCurrency}
                formatFn={formatCurrency}
              />
            }
            sub="Net, per payment"
            className="min-[380px]:max-md:col-span-2"
          />
        </div>
      </Region>

      <Region label="Income" id="dividends-income">
        <div className={chartGrid}>
          <ChartCard
            title="Income over time"
            color={4}
            note={`${formatCurrency(totalNet, baseCurrency)} net`}
            footnote="Net dividends added up month by month."
          >
            <AreaTrend
              data={cumulativeSeries}
              color={4}
              height={CHART_HEIGHT}
              yLabels
              formatTick={(value) => formatCompactCurrency(value, baseCurrency)}
              aria-label="Cumulative net dividend income by month"
            />
          </ChartCard>

          <ChartCard
            title="Dividends by period"
            color={2}
            action={
              <SlidingTabs
                variant="segmented"
                size="sm"
                surface="tile"
                aria-label="Group dividends by"
                value={viewMode}
                onValueChange={handleViewModeChange}
                items={VIEW_MODES}
              />
            }
            footnote={
              bestPeriod
                ? `Best ${viewMode}: ${PERIOD_LABEL[viewMode](bestPeriod.key)}, ${formatCurrency(bestPeriod.amount, baseCurrency)}. Dashed line: the median ${viewMode}, ${formatCurrency(periodMedian, baseCurrency)}.`
                : undefined
            }
          >
            <ColumnPlot
              data={periodColumns}
              color={2}
              height={CHART_HEIGHT}
              // A period can net out below zero when a dividend adjustment lands in it.
              signed={hasNegative(periodColumns)}
              reference={{ value: periodMedian, label: `median ${formatCompactCurrency(periodMedian, baseCurrency)}` }}
              emphasize={(column) => column.id === bestPeriod?.key}
              aria-label={`Net dividends by ${viewMode}`}
            />
          </ChartCard>
        </div>
      </Region>

      <Region label="Tax and growth" id="dividends-tax-growth">
        <div className={chartGrid}>
          <ChartCard
            title={meterTitle}
            footnote="Withholding tax is taken at source, before a payment reaches your account."
          >
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <span className="figure-kpi whitespace-nowrap">{formatCurrency(totalGross, baseCurrency)}</span>
              <span className="text-xs font-normal text-muted-foreground">gross, {taxShare} withheld</span>
            </div>
            <StackedMeter
              className="mt-4"
              aria-label="Gross dividends split into net income and withholding tax"
              segments={[
                {
                  id: 'net',
                  label: 'Net received',
                  value: totalNet,
                  display: formatCurrency(totalNet, baseCurrency),
                  color: 2
                },
                {
                  id: 'tax',
                  label: 'Tax withheld',
                  value: totalTax,
                  display: formatCurrency(totalTax, baseCurrency),
                  color: 5
                }
              ]}
            />
            <UnconvertedTaxNote rows={summary.unconvertedTaxRows} className="mt-3" />
          </ChartCard>

          <ChartCard
            title="Year over year"
            color={2}
            footnote={
              yearRows.length > 1
                ? `Change against the calendar year before, where it paid dividends. ${yearRows[yearRows.length - 1].label} counts payments up to ${formatDay(lastPaymentDay)}.`
                : 'Growth shows once your file covers a second calendar year.'
            }
          >
            <BarRows
              rows={yearRows}
              color={2}
              signed={hasNegative(yearRows)}
              labelWidth={YEAR_LABEL_WIDTH}
              aria-label="Net dividends by calendar year"
            />
          </ChartCard>
        </div>
      </Region>

      <Region label="By stock" id="dividends-by-stock">
        <div className="space-y-3">
          <IncomeByStock stocks={byStock} totalNet={totalNet} baseCurrency={baseCurrency} />
          <DividendPayersTable stocks={byStock} baseCurrency={baseCurrency} />
        </div>
      </Region>
    </>
  )
}

interface IncomeByStockProps {
  /** Largest net income first. */
  stocks: StockDividends[]
  totalNet: number
  baseCurrency: string
}

/** Ranked net income per position; selecting a row opens its figures inline. */
function IncomeByStock({ stocks, totalNet, baseCurrency }: IncomeByStockProps) {
  const [openPositionId, setOpenPositionId] = useState<string | null>(null)

  const stocksById = useMemo(() => new Map(stocks.map((stock) => [stock.positionId, stock])), [stocks])

  const rows: BarRow[] = useMemo(
    () =>
      stocks.map((stock) => ({
        id: stock.positionId,
        label: stock.ticker,
        note: stock.name,
        value: stock.net,
        display: formatCurrency(stock.net, baseCurrency),
        delta: { display: formatPercent(percentOf(stock.net, totalNet)), tone: 'neutral' }
      })),
    [stocks, totalNet, baseCurrency]
  )

  const renderDetail = (row: BarRow) => {
    const stock = stocksById.get(row.id)
    if (!stock) return null
    const items: Array<[label: string, value: string]> = [
      ['Payments', String(stock.paymentCount)],
      ['Gross', formatCurrency(stock.gross, baseCurrency)],
      ['Tax withheld', formatCurrency(stock.tax, baseCurrency)],
      ['Net', formatCurrency(stock.net, baseCurrency)],
      ['Average per payment', formatCurrency(average(stock.net, stock.paymentCount), baseCurrency)],
      ['Last payment', formatDay(stock.lastDay)],
      [
        'Last net per share',
        stock.lastPerShare ? formatCurrency(stock.lastPerShare.amount, stock.lastPerShare.currency) : NO_VALUE
      ]
    ]
    return (
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 rounded-lg bg-background p-3 sm:grid-cols-4">
        {items.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="truncate text-xs font-normal text-muted-foreground">{label}</dt>
            <dd className="figure mt-0.5 whitespace-nowrap text-sm font-medium">{value}</dd>
          </div>
        ))}
      </dl>
    )
  }

  return (
    <ChartCard
      title="Income by stock"
      color={2}
      note={stockCountLabel(stocks.length)}
      footnote="Share of your net dividends on the right. Select a stock for its payments."
    >
      <BarRows
        rows={rows}
        color={2}
        signed={hasNegative(rows)}
        maxRows={MAX_STOCK_BARS}
        labelWidth={STOCK_LABEL_WIDTH}
        selectedId={openPositionId}
        onSelect={(positionId) => setOpenPositionId((current) => (current === positionId ? null : positionId))}
        aria-label="Net dividends by stock"
        renderDetail={renderDetail}
      />
    </ChartCard>
  )
}

interface DividendPayersTableProps {
  stocks: StockDividends[]
  baseCurrency: string
}

/** Every position that paid a dividend, sortable and paged. */
function DividendPayersTable({ stocks, baseCurrency }: DividendPayersTableProps) {
  const [sortField, setSortField] = useState<SortField>('dividends')
  const [sortDirection, setSortDirection] = useState<SortDirection>('desc')
  const [page, setPage] = useState(1)

  const sortedStocks = useMemo(() => {
    const valueOf = SORT_VALUE[sortField]
    const direction = sortDirection === 'desc' ? -1 : 1
    return [...stocks].sort((a, b) => direction * (valueOf(a) - valueOf(b)))
  }, [stocks, sortField, sortDirection])

  const totalPages = Math.max(1, Math.ceil(sortedStocks.length / PAGE_SIZE))
  const currentPage = Math.min(page, totalPages)
  const firstIndex = (currentPage - 1) * PAGE_SIZE
  const pagedStocks = sortedStocks.slice(firstIndex, firstIndex + PAGE_SIZE)

  const handleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDirection(sortDirection === 'desc' ? 'asc' : 'desc')
    } else {
      setSortField(field)
      setSortDirection('desc')
    }
    setPage(1)
  }

  const sortHeader = (field: SortField, label: string, className?: string) => {
    const active = sortField === field
    const Icon = active ? (sortDirection === 'desc' ? ArrowDown : ArrowUp) : ArrowUpDown
    const ariaSort = active ? (sortDirection === 'desc' ? 'descending' : 'ascending') : undefined
    return (
      <TableHead scope="col" className={cn('text-right', className)} aria-sort={ariaSort}>
        <button
          type="button"
          onClick={() => handleSort(field)}
          className={cn(
            'ml-auto inline-flex h-9 items-center gap-1 rounded-md font-medium transition-colors duration-150 ease-ui hover:text-foreground',
            active && 'text-foreground'
          )}
        >
          {label}
          <Icon size={14} className={cn(!active && 'text-muted-foreground')} />
        </button>
      </TableHead>
    )
  }

  return (
    <Tile size="flush" className="overflow-hidden">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 px-4 pb-2 pt-4 sm:px-5">
        <h3 className="text-sm font-medium leading-5">All dividend payers</h3>
        <TileNote>
          Sorted by {SORT_LABEL[sortField]}, {sortDirection === 'desc' ? 'highest' : 'lowest'} first
        </TileNote>
      </div>
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead scope="col" className="ps-4 sm:ps-5">Stock</TableHead>
            <TableHead scope="col" className="hidden sm:table-cell">Company</TableHead>
            {sortHeader('dividends', 'Total')}
            {sortHeader('payments', 'Payments')}
            {sortHeader('avgPayment', 'Per payment', 'hidden sm:table-cell')}
            <TableHead scope="col" className="hidden pe-4 text-right sm:pe-5 md:table-cell">Last net per share</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {pagedStocks.map((stock) => (
            <TableRow key={stock.positionId}>
              <TableCell className="ps-4 sm:ps-5">
                <span className="ticker">{stock.ticker}</span>
              </TableCell>
              <TableCell className="hidden text-muted-foreground sm:table-cell">
                <span className="block max-w-[14rem] truncate" title={stock.name}>{stock.name}</span>
              </TableCell>
              <TableCell className="figure whitespace-nowrap text-right">
                {formatCurrency(stock.net, baseCurrency)}
              </TableCell>
              <TableCell className="figure whitespace-nowrap text-right">
                {stock.paymentCount}
              </TableCell>
              <TableCell className="figure hidden whitespace-nowrap text-right sm:table-cell">
                {formatCurrency(average(stock.net, stock.paymentCount), baseCurrency)}
              </TableCell>
              <TableCell className="figure hidden whitespace-nowrap pe-4 text-right text-muted-foreground sm:pe-5 md:table-cell">
                {stock.lastPerShare
                  ? `${formatCurrency(stock.lastPerShare.amount, stock.lastPerShare.currency)}/share`
                  : NO_VALUE}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {totalPages > 1 && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-3 sm:px-5">
          <TileNote className="figure">
            {firstIndex + 1}&ndash;{Math.min(firstIndex + PAGE_SIZE, sortedStocks.length)} of {sortedStocks.length}
          </TileNote>
          <Pagination currentPage={currentPage} totalPages={totalPages} onPageChange={setPage} />
        </div>
      )}
    </Tile>
  )
}
