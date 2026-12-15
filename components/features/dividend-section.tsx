'use client'

import { useMemo } from 'react'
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
import { cn } from '@/lib/utils'
import { formatCurrency, formatDay, formatMonth, formatSignedCurrency } from '@/lib/format'
import {
  dividendsByPeriod,
  summarizeDividends,
  type DividendPeriodTotal
} from '@/lib/portfolio/metrics/dividends'
import { useDashboardStore } from '@/stores/useDashboardStore'
import { describeCapitalReturned } from '@/lib/data-notes'
import { ChartCard, ColumnPlot, KpiTile, type ColumnDatum } from '@/components/charts'
import { Region, kpiGrid } from '@/components/features/dashboard-layout'
import { HandCoins } from '@/components/icons'

const NO_VALUE = '—'
const CHART_HEIGHT = 152
/** A single month is a figure, not a trend, so the chart needs at least two. */
const MIN_MONTHS_FOR_CHART = 2

/* Presentation helpers shared with the dividends dashboard. */

export function paymentCountLabel(count: number): string {
  return `${count} ${count === 1 ? 'payment' : 'payments'}`
}

/** The period with the highest net income; the earliest one on a tie. */
export function highestPeriod(periods: DividendPeriodTotal[]): DividendPeriodTotal | null {
  return periods.reduce<DividendPeriodTotal | null>(
    (best, period) => (!best || period.amount > best.amount ? period : best),
    null
  )
}

/** Chart columns for the engine's period totals. */
export function toPeriodColumns(
  periods: DividendPeriodTotal[],
  labelOf: (key: string) => string,
  currency: string
): ColumnDatum[] {
  return periods.map((period) => ({
    id: period.key,
    label: labelOf(period.key),
    value: period.amount,
    display: formatCurrency(period.amount, currency),
    note: paymentCountLabel(period.paymentCount)
  }))
}

/** Says that some withholding tax is missing from the figures. Renders nothing when all of it is counted. */
export function UnconvertedTaxNote({ rows, className }: { rows: number; className?: string }) {
  if (rows <= 0) return null
  return (
    <TileNote className={className}>
      Withholding tax on {paymentCountLabel(rows)} is in a currency this file cannot convert, and is not included.
    </TileNote>
  )
}

interface DividendSectionProps {
  /** `Position.id` of the stock. */
  positionId: string
  className?: string
}

/** Dividend income of one position. */
export function DividendSection({ positionId, className }: DividendSectionProps) {
  const portfolio = useDashboardStore((state) => state.portfolio)

  const dividends = useMemo(() => {
    const position = portfolio?.positions.find((candidate) => candidate.id === positionId)
    if (!portfolio || !position) return null

    const summary = summarizeDividends(portfolio.transactions, portfolio.positions, positionId)
    const months = dividendsByPeriod(summary.payments, 'month')
    return {
      ticker: position.ticker,
      baseCurrency: portfolio.baseCurrency,
      summary,
      newestFirst: [...summary.payments].reverse(),
      monthColumns: toPeriodColumns(months, formatMonth, portfolio.baseCurrency),
      bestMonth: highestPeriod(months)
    }
  }, [portfolio, positionId])

  if (!dividends) return null

  const { ticker, baseCurrency, summary, newestFirst, monthColumns, bestMonth } = dividends
  const totalNet = formatCurrency(summary.totalNet, baseCurrency)
  const capitalNote = describeCapitalReturned(summary.capitalReturns.total, baseCurrency)

  return (
    <Region label="Dividends" id="dividend-heading" className={className}>
      {summary.payments.length === 0 ? (
        <Tile size="sm" className="flex items-center gap-2.5 px-4">
          <HandCoins size={16} className="shrink-0 text-muted-foreground" />
          <p className="text-sm text-muted-foreground">
            {ticker} paid no dividends in this file.{capitalNote && ` ${capitalNote}`}
          </p>
        </Tile>
      ) : (
        <div className="space-y-3">
          <div className={kpiGrid}>
            <KpiTile
              label="Gross dividends"
              value={<AnimatedCurrency amount={summary.totalGross} currency={baseCurrency} formatFn={formatCurrency} />}
              sub="Before withholding tax"
            />
            <KpiTile
              label="Withholding tax"
              value={<AnimatedCurrency amount={summary.totalTax} currency={baseCurrency} formatFn={formatCurrency} />}
              sub="Taken at source"
            />
            <KpiTile
              label="Net dividends"
              tone={summary.totalNet < 0 ? 'down' : 'up'}
              value={
                <AnimatedCurrency amount={summary.totalNet} currency={baseCurrency} formatFn={formatSignedCurrency} />
              }
              sub="Paid into your account"
            />
            <KpiTile
              label="Payments"
              value={<AnimatedCount value={summary.paymentCount} />}
              sub={
                summary.paymentCount === 0
                  ? 'Reversals only'
                  : summary.paymentCount === 1
                  ? 'One payment'
                  : `Average ${formatCurrency(summary.averagePayment, baseCurrency)} net`
              }
            />
          </div>
          {capitalNote && <TileNote>{capitalNote}</TileNote>}

          {monthColumns.length >= MIN_MONTHS_FOR_CHART && (
            <ChartCard
              title="Dividends by month"
              color={2}
              note={`${totalNet} net`}
              footnote={bestMonth ? `Darkest column: the best month, ${formatMonth(bestMonth.key)}.` : undefined}
            >
              <ColumnPlot
                data={monthColumns}
                color={2}
                height={CHART_HEIGHT}
                // A month can net out below zero when a dividend adjustment lands in it.
                signed={monthColumns.some((column) => column.value < 0)}
                emphasize={(column) => column.id === bestMonth?.key}
                aria-label={`Net dividends by month for ${ticker}. Total net dividends: ${totalNet}`}
              />
            </ChartCard>
          )}

          <Tile size="flush" className="overflow-hidden">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 px-4 pb-2 pt-4 sm:px-5">
              <h3 className="text-sm font-medium leading-5">Payments</h3>
              <TileNote>Newest first</TileNote>
            </div>
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="pe-2 ps-4 sm:pe-4 sm:ps-5" scope="col">Date</TableHead>
                  <TableHead className="hidden text-right sm:table-cell" scope="col">Gross</TableHead>
                  <TableHead className="px-2 text-right sm:px-4" scope="col">Tax</TableHead>
                  <TableHead className="pe-4 ps-2 text-right sm:pe-5 sm:ps-4" scope="col">Net</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {newestFirst.map((payment, index) => {
                  const gross = formatCurrency(payment.gross, baseCurrency)
                  const tax = payment.tax > 0 ? formatCurrency(payment.tax, baseCurrency) : NO_VALUE
                  const net = formatSignedCurrency(payment.net, baseCurrency)

                  return (
                    // Two payments can share a timestamp, so the position in the list completes the key.
                    <TableRow key={`${payment.sortKey}-${index}`}>
                      <TableCell className="figure whitespace-nowrap pe-2 ps-4 text-muted-foreground sm:pe-4 sm:ps-5">
                        {formatDay(payment.day)}
                        {/* Takes back an earlier payment: counted in the totals, not as a payment. */}
                        {payment.reversal && <span className="ms-1.5 text-xs">reversal</span>}
                      </TableCell>
                      <TableCell className="figure hidden whitespace-nowrap text-right sm:table-cell" aria-label={`Gross dividend: ${gross}`}>
                        {gross}
                      </TableCell>
                      <TableCell className="figure whitespace-nowrap px-2 text-right text-muted-foreground sm:px-4" aria-label={`Withholding tax: ${tax}`}>
                        {tax}
                      </TableCell>
                      <TableCell
                        className={cn(
                          'figure whitespace-nowrap pe-4 ps-2 text-right font-medium sm:pe-5 sm:ps-4',
                          payment.net < 0 ? 'text-down' : 'text-up'
                        )}
                        aria-label={`Net dividend: ${net}`}
                      >
                        {net}
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
            <UnconvertedTaxNote rows={summary.unconvertedTaxRows} className="border-t px-4 py-3 sm:px-5" />
          </Tile>
        </div>
      )}
    </Region>
  )
}
