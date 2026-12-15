'use client'

import { useMemo, useState } from 'react'
import dynamic from 'next/dynamic'
import { capture } from '@/lib/analytics'
import { Button } from '@/components/ui/button'
import { Badge, badgeVariants } from '@/components/ui/badge'
import { Tile, TileNote } from '@/components/ui/tile'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@/components/ui/table'
import { cn } from '@/lib/utils'
import { formatCurrency, formatDay, formatMonth, formatShares, formatSignedCurrency } from '@/lib/format'
import { describeCapitalReturned, getPositionPartialExplanation, getShareCountBasis, getSplitExplanation } from '@/lib/data-notes'
import { SHARE_EPSILON, resultInBase, type Position } from '@/lib/portfolio'
import { monthlyVolumes } from '@/lib/portfolio/metrics/trading'
import { useDashboardStore } from '@/stores/useDashboardStore'
import { ChartCard, KpiTile, Legend, StackedColumns } from '@/components/charts'
import { DashboardPage, PageHeader, Region, kpiGrid } from '@/components/features/dashboard-layout'
import { ArrowLeft, ArrowLeftRight, TriangleAlert } from '@/components/icons'

const DividendSection = dynamic(
  () => import('./dividend-section').then(m => m.DividendSection),
  { ssr: false }
)

interface StockDetailProps {
  className?: string
}

const count = (value: number, one: string, many: string) => `${value} ${value === 1 ? one : many}`

/** A badge in the page title whose explanation opens on hover, focus or tap. */
function NoteBadge({
  label,
  explanation,
  variant,
  icon
}: {
  label: string
  explanation: string
  variant: 'warning' | 'secondary'
  icon?: React.ReactNode
}) {
  const [open, setOpen] = useState(false)
  return (
    <TooltipProvider delayDuration={200}>
      <Tooltip open={open} onOpenChange={setOpen}>
        <TooltipTrigger asChild>
          <button
            type="button"
            onClick={(event) => {
              // A tap focuses the badge (which opens the tooltip) and then clicks it:
              // keep it open and stop Radix from closing it on that same click.
              event.preventDefault()
              setOpen(true)
            }}
            className={cn(badgeVariants({ variant }), "relative text-xs before:absolute before:-inset-y-1.5 before:inset-x-0 before:content-['']")}
            aria-label={`${label}: ${explanation}`}
          >
            {icon}
            {label}
          </button>
        </TooltipTrigger>
        <TooltipContent side="bottom" className="max-w-xs">
          {explanation}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}

/**
 * The two tiles that say what is held now, worded by how much the file proves.
 * @param historyIncomplete The file is known to start after the account did.
 */
function holdingTiles(position: Position, historyIncomplete: boolean) {
  const currency = position.baseCurrency
  const held = position.status === 'holding'

  if (position.quality === 'partial') {
    // Shares that moved without a trade leave the count standing; only their cost is missing.
    const moved = position.partialReason === 'corporate-action'
    const closed = position.status === 'closed'
    return {
      shares: {
        value: held || closed ? formatShares(position.shares) : '—',
        sub: held ? 'Counted in this file' : closed ? 'None left in this file' : 'Not known from this file',
        hint:
          getPositionPartialExplanation(position) +
          (held && !moved ? ' The figure adds up only the trades in this file, so what you hold can differ.' : '')
      },
      cost: {
        value: '—',
        sub: moved ? 'Not in your export' : position.partialReason === 'fraction' ? 'Changed at a split' : 'Needs your full history',
        hint: moved
          ? 'Cost basis needs the cost of every share you hold. Your export does not state it for shares received without a trade.'
          : position.partialReason === 'fraction'
            ? 'Cost basis needs to know what Trading 212 paid out for the fractions of a share at the split. Your export does not show it.'
            : 'Cost basis needs every purchase of the shares you hold. This file is missing some of them.'
      }
    }
  }

  const perShare = position.costPerShare
  // A file that starts late can only speak for the trades it holds.
  const heldLabel = historyIncomplete ? 'Counted in this file' : 'Held now'
  const soldLabel = historyIncomplete ? 'All sold, in this file' : 'Fully sold'
  return {
    shares: {
      value: formatShares(position.shares),
      sub: held ? heldLabel : soldLabel,
      hint: getShareCountBasis(position, historyIncomplete)
    },
    cost: {
      value: held && position.costBasis !== null ? formatCurrency(position.costBasis, currency) : '—',
      sub: perShare !== null ? `${formatCurrency(perShare, currency)} per share` : 'Nothing held',
      hint: 'What you paid, before fees, for the shares you still hold, at average cost: the method Trading 212 uses for its Result column.'
    }
  }
}

/**
 * Everything the export says about one company: what is held, what was
 * bought and sold, the profit realised, dividends and every trade.
 */
export function StockDetail({ className }: StockDetailProps) {
  const portfolio = useDashboardStore((state) => state.portfolio)
  const positionId = useDashboardStore((state) => state.selectedPositionId)
  const onBack = useDashboardStore((state) => state.backToOverview)
  const setSplitReviewOpen = useDashboardStore((state) => state.setSplitReviewOpen)

  const position = useMemo(
    () => portfolio?.positions.find((candidate) => candidate.id === positionId) ?? null,
    [portfolio, positionId]
  )

  /** The position's buys and sells, newest first. */
  const trades = useMemo(() => {
    if (!portfolio || !positionId) return []
    return portfolio.transactions
      .filter((transaction) => transaction.positionId === positionId)
      .filter((transaction) => transaction.kind === 'buy' || transaction.kind === 'sell')
      .sort((a, b) => (b.when?.sortKey ?? 0) - (a.when?.sortKey ?? 0))
  }, [portfolio, positionId])

  const flowData = useMemo(() => {
    const currency = portfolio?.baseCurrency ?? ''
    return monthlyVolumes(trades).map((month) => ({
      id: month.monthKey,
      label: formatMonth(month.monthKey),
      values: { buy: month.buys, sell: month.sells },
      display: { buy: formatCurrency(month.buys, currency), sell: formatCurrency(month.sells, currency) }
    }))
  }, [trades, portfolio])

  if (!position) return null

  const currency = position.baseCurrency
  const avgBuyPrice = position.averageBuyPrice
  const avgSellPrice = position.averageSellPrice
  const realizedTone = position.realizedResult > 0 ? 'up' : position.realizedResult < 0 ? 'down' : 'neutral'
  const holding = holdingTiles(position, portfolio?.quality.history.incomplete ?? false)
  const otherTickers = position.tickers.filter((ticker) => ticker !== position.ticker)
  const showTicker = position.tickers.length > 1
  const perShareNote = position.splits.length > 0 ? ' Shares are in today\'s units, after splits.' : ''

  // Splits the file does not state can be checked, and a suspected one answered, in the split review.
  const reviewable = position.partialReason === 'jump' || position.splits.some((split) => split.source !== 'export')
  const reviewSplits = () => {
    capture('split_review_opened', { origin: 'position' })
    setSplitReviewOpen(true)
  }

  const title = (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <span className="ticker">{position.ticker}</span>
      {position.quality === 'partial' && (
        <NoteBadge
          label={position.partialReason === 'jump' ? 'Needs confirmation' : 'Partial data'}
          explanation={getPositionPartialExplanation(position)}
          variant="warning"
          icon={<TriangleAlert size={12} strokeWidth={2} />}
        />
      )}
      {position.splits.length > 0 && (
        <NoteBadge label="Split adjusted" explanation={getSplitExplanation(position)} variant="secondary" />
      )}
      {reviewable && (
        <Button size="sm" variant="outline" onClick={reviewSplits}>
          {position.partialReason === 'jump' ? 'Confirm split' : 'Review splits'}
        </Button>
      )}
    </span>
  )

  return (
    <DashboardPage className={className}>
      <PageHeader
        before={
          <Button
            variant="ghost"
            size="sm"
            onClick={onBack}
            className="-ms-3 ps-2.5"
            aria-label="Return to portfolio overview"
          >
            <ArrowLeft size={16} />
            Portfolio
          </Button>
        }
        title={title}
        description={
          <>
            <span>{position.name}</span>
            {position.isin && (
              <span className="figure hidden sm:inline"> &middot; ISIN {position.isin}</span>
            )}
            {otherTickers.length > 0 && <span> &middot; also traded as {otherTickers.join(', ')}</span>}
          </>
        }
      />

      <Region label="Position" id="stock-position">
        <div className={kpiGrid}>
          <KpiTile label="Shares held" value={holding.shares.value} sub={holding.shares.sub} hint={holding.shares.hint} />
          <KpiTile label="Cost basis" value={holding.cost.value} sub={holding.cost.sub} hint={holding.cost.hint} />
          <KpiTile
            label="Realised profit"
            tone={realizedTone}
            value={formatSignedCurrency(position.realizedResult, currency)}
            sub={position.sellCount > 0 ? 'Before fees' : 'Nothing sold yet'}
            hint="The sum of the Result column Trading 212 reports on each sale, worked out at average cost, before fees."
          />
          <KpiTile
            label="Dividends"
            value={formatCurrency(position.dividendsNet, currency)}
            sub={
              position.capitalReturned !== 0
                ? `${formatCurrency(position.capitalReturned, currency)} capital excluded`
                : position.dividendCount > 0
                  ? `${count(position.dividendCount, 'payment', 'payments')}, after tax`
                  : 'None received'
            }
            hint={[
              'Dividend income this stock paid into your account, after tax withheld at source.',
              describeCapitalReturned(position.capitalReturned, currency)
            ].filter(Boolean).join(' ')}
          />
          <KpiTile
            label="Buy volume"
            value={formatCurrency(position.buyVolume, currency)}
            sub={`${count(position.buyCount, 'buy', 'buys')}, ${formatShares(position.buyShares)} shares`}
            hint={`Everything paid for buys of this stock in the file, fees included.${perShareNote}`}
          />
          <KpiTile
            label="Sell volume"
            value={formatCurrency(position.sellVolume, currency)}
            sub={`${count(position.sellCount, 'sell', 'sells')}, ${formatShares(position.sellShares)} shares`}
            hint={`Everything received from sells of this stock in the file, after fees.${perShareNote}`}
          />
          <KpiTile
            label="Average buy price"
            value={avgBuyPrice !== null ? formatCurrency(avgBuyPrice, currency) : '—'}
            sub="Per share bought"
            hint={`Buy volume divided by shares bought, in your account currency.${perShareNote}`}
          />
          <KpiTile
            label="Average sell price"
            value={avgSellPrice !== null ? formatCurrency(avgSellPrice, currency) : '—'}
            sub="Per share sold"
            hint={`Sell volume divided by shares sold, in your account currency.${perShareNote}`}
          />
        </div>
      </Region>

      {flowData.length > 0 && (
        <Region label="Buys and sells" id="stock-flows">
          <ChartCard
            title="Buy and sell volume by month"
            note={
              position.netCashFlow >= 0
                ? `${formatCurrency(position.netCashFlow, currency)} net invested`
                : `${formatCurrency(Math.abs(position.netCashFlow), currency)} net taken out`
            }
          >
            <StackedColumns
              layout="stacked"
              series={[
                { key: 'buy', label: 'Buys', color: 1 },
                { key: 'sell', label: 'Sells', color: 6 }
              ]}
              data={flowData}
              height={168}
              aria-label={`Buy and sell volume by month for ${position.ticker}`}
            />
            <Legend
              className="mt-3"
              items={[
                { id: 'buy', label: 'Buys', color: 1, value: formatCurrency(position.buyVolume, currency) },
                { id: 'sell', label: 'Sells', color: 6, value: formatCurrency(position.sellVolume, currency) }
              ]}
            />
          </ChartCard>
        </Region>
      )}

      <DividendSection positionId={position.id} />

      <Region label="Transactions" id="stock-transactions">
        {trades.length === 0 ? (
          <Tile size="sm" className="flex items-center gap-2.5 px-4">
            <ArrowLeftRight size={16} className="shrink-0 text-muted-foreground" />
            <p className="text-sm text-muted-foreground">No buys or sells of {position.ticker} in this file.</p>
          </Tile>
        ) : (
          <Tile size="flush" className="overflow-hidden">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 px-4 pb-2 pt-4 sm:px-5">
              <h3 className="text-sm font-medium leading-5">Trades</h3>
              <TileNote>
                {count(trades.length, 'trade', 'trades')}, newest first
                {position.splits.length > 0 && '. Shares and prices are as traded; today\'s share count is shown where a split changed it'}
              </TileNote>
            </div>
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="pe-2 ps-4 sm:pe-4 sm:ps-5" scope="col">Date</TableHead>
                  <TableHead className="px-2 sm:px-4" scope="col">Action</TableHead>
                  {showTicker && <TableHead className="hidden px-2 sm:table-cell sm:px-4" scope="col">Ticker</TableHead>}
                  <TableHead className="hidden text-right sm:table-cell" scope="col">Shares</TableHead>
                  <TableHead className="hidden text-right md:table-cell" scope="col">Price/share</TableHead>
                  <TableHead className="pe-4 ps-2 text-right sm:px-4" scope="col">Total</TableHead>
                  <TableHead className="hidden pe-4 ps-2 text-right sm:table-cell sm:pe-5 sm:ps-4" scope="col">Result</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {trades.map((transaction, index) => {
                  const isBuy = transaction.kind === 'buy'
                  const tradedShares = transaction['No. of shares'] ?? 0
                  const shares = formatShares(tradedShares)
                  // Set when a later split changed how many shares this trade stands for today.
                  const sharesToday =
                    Math.abs(transaction.adjustedShares - tradedShares) > SHARE_EPSILON
                      ? formatShares(transaction.adjustedShares)
                      : null
                  const price = formatCurrency(
                    transaction['Price / share'] ?? 0,
                    transaction['Currency (Price / share)'] || currency
                  )
                  // A row in another account currency is shown as exported and counted nowhere.
                  const total = transaction.inBaseCurrency
                    ? formatCurrency(transaction.totalInBaseCurrency, currency)
                    : formatCurrency(transaction.Total, transaction['Currency (Total)'])
                  const result = isBuy ? null : resultInBase(transaction)
                  const resultStr = result !== null ? formatSignedCurrency(result, currency) : '—'
                  const resultTone = result === null ? 'text-muted-foreground' : result > 0 ? 'text-up' : result < 0 ? 'text-down' : undefined

                  return (
                    <TableRow key={transaction.ID || index}>
                      <TableCell className="figure whitespace-nowrap pe-2 ps-4 text-muted-foreground sm:pe-4 sm:ps-5">
                        {formatDay(transaction.when?.dayKey)}
                      </TableCell>
                      <TableCell className="px-2 sm:px-4">
                        <Badge variant={isBuy ? 'up' : 'down'} aria-label={isBuy ? 'Buy transaction' : 'Sell transaction'}>
                          {isBuy ? 'Buy' : 'Sell'}
                        </Badge>
                      </TableCell>
                      {showTicker && (
                        <TableCell className="ticker hidden px-2 text-muted-foreground sm:table-cell sm:px-4">
                          {transaction.Ticker}
                        </TableCell>
                      )}
                      <TableCell
                        className="figure hidden whitespace-nowrap text-right sm:table-cell"
                        aria-label={`${shares} shares${sharesToday ? `, ${sharesToday} after stock splits` : ''}`}
                      >
                        {shares}
                        {sharesToday && (
                          <span aria-hidden="true" className="block text-xs text-muted-foreground">
                            {sharesToday} today
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="figure hidden whitespace-nowrap text-right text-muted-foreground md:table-cell" aria-label={`Price per share: ${price}`}>
                        {price}
                      </TableCell>
                      <TableCell
                        className={cn(
                          'figure whitespace-nowrap pe-4 ps-2 text-right sm:px-4',
                          !transaction.inBaseCurrency && 'text-muted-foreground'
                        )}
                        aria-label={`Total: ${total}${result !== null ? `, result: ${resultStr}` : ''}`}
                      >
                        {total}
                        {result !== null && (
                          <span aria-hidden="true" className={cn('block text-xs sm:hidden', resultTone)}>
                            {resultStr}
                          </span>
                        )}
                      </TableCell>
                      <TableCell
                        className={cn(
                          'figure hidden whitespace-nowrap pe-4 ps-2 text-right sm:table-cell sm:pe-5 sm:ps-4',
                          resultTone
                        )}
                        aria-label={result !== null ? `Result: ${resultStr}` : 'No result'}
                      >
                        {resultStr}
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          </Tile>
        )}
      </Region>
    </DashboardPage>
  )
}
