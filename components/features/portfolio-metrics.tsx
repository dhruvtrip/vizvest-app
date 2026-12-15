'use client'

import { useMemo } from 'react'
import { AnimatedCurrency } from '@/components/ui/animated-number'
import { KpiTile } from '@/components/charts'
import { PageHeader, Region, kpiGrid } from '@/components/features/dashboard-layout'
import { useDashboardStore } from '@/stores/useDashboardStore'
import { formatCurrency, formatSignedCurrency } from '@/lib/format'
import { describeCapitalReturned } from '@/lib/data-notes'
import { calculateOverview, type OverviewMetrics } from '@/lib/portfolio/metrics/overview'

interface PortfolioMetricsProps {
  className?: string
}

interface MetricData {
  label: string
  value: number
  sub: string
  hint: string
  tone?: 'neutral' | 'up' | 'down'
  signed?: boolean
}

const plural = (count: number, word: string) => `${count} ${word}${count !== 1 ? 's' : ''}`

/** `Currency conversion fee €126.38, Deposit fee €12.36` */
function feeBreakdown(metrics: OverviewMetrics): string {
  if (metrics.fees.lines.length === 0) return 'No fees or transaction taxes appear in this export.'
  const lines = metrics.fees.lines
    .map((line) => `${line.name} ${formatCurrency(line.amount, metrics.baseCurrency)}`)
    .join(', ')
  return `Every fee and transaction tax column in your export: ${lines}. Tax withheld on dividends is shown on the Dividends page.`
}

function buildTiles(metrics: OverviewMetrics): MetricData[] {
  const realizedTone = metrics.realizedPnL > 0 ? 'up' : metrics.realizedPnL < 0 ? 'down' : 'neutral'
  return [
    {
      label: 'Buy volume',
      value: metrics.buyVolume,
      sub: 'Total bought',
      hint: 'Everything you paid for shares in this export, fees included, in your account currency.'
    },
    {
      label: 'Sell volume',
      value: metrics.sellVolume,
      sub: 'Total sold',
      hint: 'Everything you received from selling shares in this export, after fees.'
    },
    {
      label: 'Realised profit',
      value: metrics.realizedPnL,
      sub: 'Before fees',
      tone: realizedTone,
      signed: true,
      hint:
        'Profit or loss on the shares you sold: the Result column of your export, which Trading 212 works out at average cost, before fees.'
    },
    {
      label: 'Dividends',
      value: metrics.dividendsNet,
      sub:
        metrics.capitalReturns.total !== 0
          ? `After tax, ${formatCurrency(metrics.capitalReturns.total, metrics.baseCurrency)} capital excluded`
          : 'Received after tax',
      hint: [
        'Dividend income paid into your account in this export, after tax withheld at source.',
        describeCapitalReturned(metrics.capitalReturns.total, metrics.baseCurrency)
      ].filter(Boolean).join(' ')
    },
    {
      label: 'Fees and taxes',
      value: metrics.fees.total,
      sub: metrics.fees.lines.length > 1 ? `${metrics.fees.lines.length} kinds of charge` : 'Charged on your account',
      hint: feeBreakdown(metrics)
    },
    {
      label: 'Deposits',
      value: metrics.deposits.total,
      sub: `${plural(metrics.deposits.count, 'deposit')} made`,
      hint: 'Money you paid into your account in this export.'
    },
    {
      label: 'Withdrawals',
      value: metrics.withdrawals.total,
      sub: `${plural(metrics.withdrawals.count, 'withdrawal')} made`,
      hint: 'Money you took out of your account in this export.'
    },
    {
      label: 'Interest',
      value: metrics.interest.total,
      sub: `${plural(metrics.interest.count, 'payment')} received`,
      hint: 'Interest Trading 212 paid on your uninvested cash and on shares lent out.'
    }
  ]
}

/** Headline figures of the account: what was bought, sold, earned and paid. */
export function PortfolioMetrics({ className }: PortfolioMetricsProps) {
  const portfolio = useDashboardStore((state) => state.portfolio)
  const metrics = useMemo(() => (portfolio ? calculateOverview(portfolio) : null), [portfolio])
  if (!metrics) return null

  return (
    <div className={className}>
      <PageHeader
        title="Portfolio overview"
        description="What you bought, sold, earned and paid across the period in your export."
      />

      <Region label="Summary" id="portfolio-summary">
        <div className={kpiGrid}>
          {buildTiles(metrics).map((metric) => {
            const format = metric.signed ? formatSignedCurrency : formatCurrency
            return (
              <KpiTile
                key={metric.label}
                className="h-full"
                label={metric.label}
                hint={metric.hint}
                tone={metric.tone}
                sub={metric.sub}
                // The count-up node hides the figure's length, which the tile needs to fit it.
                chars={Math.max(4, format(metric.value, metrics.baseCurrency).length)}
                value={<AnimatedCurrency amount={metric.value} currency={metrics.baseCurrency} formatFn={format} />}
              />
            )
          })}
        </div>
      </Region>
    </div>
  )
}
