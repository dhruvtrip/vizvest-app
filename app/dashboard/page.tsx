'use client'

import { useEffect, useMemo, useRef, useCallback, useState } from 'react'
import dynamic from 'next/dynamic'
import { motion, AnimatePresence } from 'framer-motion'
import { capture } from '@/lib/analytics'
import { useShallow } from 'zustand/react/shallow'
import { CSVUpload } from '@/components/features/csv-upload'
import { PortfolioOverview } from '@/components/features/portfolio-overview'
import { PortfolioMetrics } from '@/components/features/portfolio-metrics'
import { StockDetail } from '@/components/features/stock-detail'
import { TradingActivityDashboard } from '@/components/features/trading-activity-dashboard'

const DividendsDashboard = dynamic(
  () => import('@/components/features/dividends-dashboard').then(m => m.DividendsDashboard),
  { ssr: false }
)
import { DashboardSidebar } from '@/components/features/dashboard-sidebar'
import { DashboardPills } from '@/components/features/dashboard-pills'
import { DashboardPage as DashboardPageShell } from '@/components/features/dashboard-layout'
import { ErrorBoundary } from '@/components/error-boundary'
import { Button } from '@/components/ui/button'
import { DotLoader, ShimmerText } from '@/components/motion'
import { CircleAlert, CircleCheck, GitMerge, Info, TriangleAlert, X } from '@/components/icons'
import { cn } from '@/lib/utils'
import { useDashboardStore } from '@/stores/useDashboardStore'
import { describeConflictingDuplicates, getDataNotes, getPartialDataExplanation } from '@/lib/data-notes'
import { EmailSignupDialog } from '@/components/features/email-signup-dialog'
import { SplitReviewToast } from '@/components/features/split-review-toast'
import { SplitReviewDialog } from '@/components/features/split-review-dialog'

const EASE_OUT = [0, 0, 0.58, 1] as const

/* Notices enter with a fade and a 12px rise (300ms) and leave faster
   (150ms). Their height opens and closes with them, so the view below
   never jumps. */
const noticeMotion = {
  initial: { opacity: 0, y: 12, height: 0 },
  animate: { opacity: 1, y: 0, height: 'auto', transition: { duration: 0.3, ease: EASE_OUT } },
  exit: { opacity: 0, y: -8, height: 0, transition: { duration: 0.15, ease: EASE_OUT } }
}

type NoticeTone = 'up' | 'neutral' | 'warning' | 'destructive'

const NOTICE_TONES: Record<NoticeTone, { surface: string; icon: string }> = {
  up: { surface: 'bg-up/10', icon: 'text-up' },
  neutral: { surface: 'bg-tile', icon: 'text-muted-foreground' },
  warning: { surface: 'bg-warning/10', icon: 'text-warning' },
  destructive: { surface: 'bg-destructive/10', icon: 'text-destructive' }
}

function NoticeBody ({
  tone,
  icon: Icon,
  lead,
  detail,
  action,
  onDismiss,
  dismissLabel
}: {
  tone: NoticeTone
  icon: React.ElementType
  lead: React.ReactNode
  detail?: React.ReactNode
  action?: React.ReactNode
  onDismiss?: () => void
  dismissLabel?: string
}) {
  const colours = NOTICE_TONES[tone]
  return (
    <div className="pt-3">
      <div className={cn('flex items-start gap-3 rounded-2xl py-2.5 pe-2.5 ps-4 text-sm', colours.surface)}>
        <Icon size={16} strokeWidth={2} className={cn('mt-2 shrink-0', colours.icon)} aria-hidden="true" />
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-1 py-1.5">
          <p className="min-w-0 flex-1 basis-60 leading-5 text-foreground">
            <span className="font-medium">{lead}</span>
            {detail && <> <span className="font-normal">{detail}</span></>}
          </p>
          {action}
        </div>
        {onDismiss && (
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={onDismiss}
            className="shrink-0 text-muted-foreground hover:bg-background/60 hover:text-foreground"
            aria-label={dismissLabel}
          >
            <X size={16} />
          </Button>
        )}
      </div>
    </div>
  )
}

export default function DashboardPage () {
  const {
    normalizedTransactions,
    uploadInfo,
    isAlertDismissed,
    isNormalizing,
    error,
    showUpload,
    showDividendsDashboard,
    showTradingActivityDashboard,
    selectedPositionId,
    portfolio,
    partialDataWarning,
    isSplitReviewOpen,
    isPartialDataDismissed,
    isDataNotesDismissed,
    mergeBanner,
    isMergeBannerDismissed,
    uploadAnother,
    dismissAlert,
    dismissPartialDataAlert,
    dismissDataNotes,
    dismissMergeBanner
  } = useDashboardStore(
    useShallow((state) => ({
      normalizedTransactions: state.normalizedTransactions,
      uploadInfo: state.uploadInfo,
      isAlertDismissed: state.isAlertDismissed,
      isNormalizing: state.isNormalizing,
      error: state.error,
      showUpload: state.showUpload,
      showDividendsDashboard: state.showDividendsDashboard,
      showTradingActivityDashboard: state.showTradingActivityDashboard,
      selectedPositionId: state.selectedPositionId,
      portfolio: state.portfolio,
      partialDataWarning: state.partialDataWarning,
      isSplitReviewOpen: state.isSplitReviewOpen,
      isPartialDataDismissed: state.isPartialDataDismissed,
      isDataNotesDismissed: state.isDataNotesDismissed,
      mergeBanner: state.mergeBanner,
      isMergeBannerDismissed: state.isMergeBannerDismissed,
      uploadAnother: state.uploadAnother,
      dismissAlert: state.dismissAlert,
      dismissPartialDataAlert: state.dismissPartialDataAlert,
      dismissDataNotes: state.dismissDataNotes,
      dismissMergeBanner: state.dismissMergeBanner
    }))
  )

  const portfolioRef = useRef<HTMLDivElement>(null)
  const analyticsRef = useRef<HTMLDivElement>(null)
  const activityRef = useRef<HTMLDivElement>(null)
  const dividendsRef = useRef<HTMLDivElement>(null)

  const hasData = normalizedTransactions.length > 0
  const dataNotes = useMemo(
    () => (portfolio ? getDataNotes(portfolio.quality, portfolio.baseCurrency) : []),
    [portfolio]
  )

  const [showSignupDialog, setShowSignupDialog] = useState(false)

  useEffect(() => {
    if (!hasData) return
    const timer = setTimeout(() => setShowSignupDialog(true), 10_000)
    return () => clearTimeout(timer)
  }, [hasData])
  const showOverview = hasData && !selectedPositionId && !showDividendsDashboard && !showTradingActivityDashboard
  const showDetail = hasData && selectedPositionId !== null && !showDividendsDashboard && !showTradingActivityDashboard
  const showWelcome = !hasData && !isNormalizing && showUpload

  useEffect(() => {
    if (uploadInfo && normalizedTransactions.length > 0 && !isAlertDismissed) {
      const timer = setTimeout(() => {
        dismissAlert()
      }, 3000)
      return () => clearTimeout(timer)
    }
  }, [uploadInfo, normalizedTransactions.length, isAlertDismissed, dismissAlert])

  const handleUploadAnother = useCallback(() => {
    capture('upload_another_file_clicked', { location: 'dashboard_banner' })
    uploadAnother()
  }, [uploadAnother])

  return (
    <div className="flex min-h-[calc(100dvh-4rem)] flex-col">
    <div className="relative flex flex-1">

      {hasData && <DashboardSidebar />}

      <main id="main-content" className="w-full min-w-0 flex-1">
        {/* Never on top of the split review: that one is waiting for an answer. */}
        <EmailSignupDialog show={showSignupDialog && !isSplitReviewOpen} />
        <SplitReviewToast />
        <SplitReviewDialog />
        {hasData && <DashboardPills />}

        {/* Status notices sit at the top of the content column, at the views' width. */}
        <div className={cn('mx-auto w-full max-w-shell px-4 sm:px-6 lg:px-8', hasData && 'pt-1 lg:pt-3')}>
          <AnimatePresence initial={false}>
            {uploadInfo && hasData && !isAlertDismissed && (
              <motion.div
                key="loaded"
                {...noticeMotion}
                className="overflow-hidden"
                role="status"
                aria-live="polite"
                aria-atomic="true"
              >
                <NoticeBody
                  tone="up"
                  icon={CircleCheck}
                  lead={<>Loaded <span className="figure">{uploadInfo.rowCount}</span> transactions</>}
                  detail={<>from <span className="break-all">{uploadInfo.fileName}</span></>}
                  action={
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={handleUploadAnother}
                      className="-my-1 -ms-3 hover:bg-background/60"
                      aria-label="Upload a different CSV file"
                    >
                      Upload a different file
                    </Button>
                  }
                  onDismiss={dismissAlert}
                  dismissLabel="Dismiss success message"
                />
              </motion.div>
            )}

            {mergeBanner && !isMergeBannerDismissed && hasData && (
              <motion.div
                key="merged"
                {...noticeMotion}
                className="overflow-hidden"
                role="status"
                aria-live="polite"
                aria-atomic="true"
              >
                <NoticeBody
                  tone={mergeBanner.conflictingDuplicates.length > 0 ? 'warning' : 'neutral'}
                  icon={mergeBanner.conflictingDuplicates.length > 0 ? TriangleAlert : GitMerge}
                  lead={`Merged ${mergeBanner.fileCount} ${mergeBanner.fileCount === 1 ? 'file' : 'files'}.`}
                  detail={
                    <>
                      <span className="figure">
                        {mergeBanner.duplicatesRemoved > 0
                          ? `Removed ${mergeBanner.duplicatesRemoved} duplicate ${mergeBanner.duplicatesRemoved === 1 ? 'transaction' : 'transactions'} · ${mergeBanner.totalRows} unique rows`
                          : `${mergeBanner.totalRows} unique rows · no duplicates found`}
                      </span>
                      {mergeBanner.conflictingDuplicates.length > 0 && (
                        <> {describeConflictingDuplicates(mergeBanner.conflictingDuplicates)}</>
                      )}
                    </>
                  }
                  onDismiss={dismissMergeBanner}
                  dismissLabel="Dismiss merge summary"
                />
              </motion.div>
            )}

            {partialDataWarning?.isPartialData && !isPartialDataDismissed && showOverview && (
              <motion.div
                key="partial"
                {...noticeMotion}
                className="overflow-hidden"
                role="status"
                aria-live="polite"
                aria-atomic="true"
              >
                <NoticeBody
                  tone="warning"
                  icon={TriangleAlert}
                  lead="Partial transaction data detected."
                  detail={getPartialDataExplanation(partialDataWarning)}
                  onDismiss={dismissPartialDataAlert}
                  dismissLabel="Dismiss partial data warning"
                />
              </motion.div>
            )}

            {dataNotes.length > 0 && !isDataNotesDismissed && showOverview && (
              <motion.div
                key="data-notes"
                {...noticeMotion}
                className="overflow-hidden"
                role="status"
                aria-live="polite"
                aria-atomic="true"
              >
                <NoticeBody
                  tone="neutral"
                  icon={Info}
                  lead="About your data."
                  detail={dataNotes.join(' ')}
                  onDismiss={dismissDataNotes}
                  dismissLabel="Dismiss data notes"
                />
              </motion.div>
            )}

            {error && (
              <motion.div
                key="error"
                {...noticeMotion}
                className="overflow-hidden"
                role="alert"
                aria-live="assertive"
                aria-atomic="true"
              >
                <NoticeBody
                  tone="destructive"
                  icon={CircleAlert}
                  lead="We could not process your transactions."
                  detail={error}
                />
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <AnimatePresence>
          {isNormalizing && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0, transition: { duration: 0.15 } }}
              role="status"
              aria-live="polite"
              aria-label="Processing transactions"
            >
              <DashboardPageShell>
                <div className="flex flex-col items-center gap-4 py-16 text-center">
                  <DotLoader pattern="scan" label="Processing transactions" className="text-foreground" />
                  <div>
                    <p className="text-sm font-medium">
                      <ShimmerText>Processing transactions</ShimmerText>
                    </p>
                    <p className="mt-1 text-sm text-muted-foreground">
                      Checking every sale and working out your positions
                    </p>
                  </div>
                </div>
              </DashboardPageShell>
            </motion.div>
          )}
        </AnimatePresence>

        {showWelcome && (
          <ErrorBoundary area="csv_upload">
            <CSVUpload isHidden={false} />
          </ErrorBoundary>
        )}

        <AnimatePresence mode="wait">
          {showDividendsDashboard && (
            <motion.div
              key="dividends-dashboard"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="min-w-0"
              ref={dividendsRef}
            >
              <ErrorBoundary area="dividends_dashboard">
                <DividendsDashboard />
              </ErrorBoundary>
            </motion.div>
          )}
        </AnimatePresence>

        <AnimatePresence mode="wait">
          {showTradingActivityDashboard && (
            <motion.div
              key="trading-activity-dashboard"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="min-w-0"
              ref={activityRef}
            >
              <ErrorBoundary area="trading_activity_dashboard">
                <TradingActivityDashboard />
              </ErrorBoundary>
            </motion.div>
          )}
        </AnimatePresence>

        <AnimatePresence mode="wait">
          {showDetail && (
            <motion.div
              key="detail"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="min-w-0"
            >
              <ErrorBoundary area="stock_detail">
                <StockDetail />
              </ErrorBoundary>
            </motion.div>
          )}
        </AnimatePresence>

        <AnimatePresence mode="wait">
          {showOverview && (
            <motion.div
              key="overview"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="min-w-0"
            >
              <DashboardPageShell>
                <div ref={analyticsRef}>
                  <ErrorBoundary area="portfolio_metrics">
                    <PortfolioMetrics />
                  </ErrorBoundary>
                </div>
                <div ref={portfolioRef} className="mt-8">
                  <ErrorBoundary area="portfolio_overview">
                    <PortfolioOverview />
                  </ErrorBoundary>
                </div>
              </DashboardPageShell>
            </motion.div>
          )}
        </AnimatePresence>

        {!showWelcome && !hasData && showUpload && (
          <ErrorBoundary>
            <CSVUpload isHidden={false} />
          </ErrorBoundary>
        )}
      </main>

    </div>
    </div>
  )
}
