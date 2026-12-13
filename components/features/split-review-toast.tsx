'use client'

import { AnimatePresence, motion } from 'framer-motion'
import { capture } from '@/lib/analytics'
import { useShallow } from 'zustand/react/shallow'
import { Button } from '@/components/ui/button'
import { Split, TriangleAlert, X } from '@/components/icons'
import { useReducedMotionSafe } from '@/components/motion'
import { getSplitNotice } from '@/lib/data-notes'
import { cn } from '@/lib/utils'
import { useDashboardStore } from '@/stores/useDashboardStore'

const EASE_OUT = [0, 0, 0.58, 1] as const

/**
 * Tells the user, as soon as a file is read, that stock splits were applied
 * which the file does not record, or that a price change needs their word on
 * whether it was a split. Opens the split review.
 */
export function SplitReviewToast() {
  const { quality, showUpload, isDismissed, isReviewOpen, dismiss, setReviewOpen } = useDashboardStore(
    useShallow((state) => ({
      quality: state.portfolio?.quality ?? null,
      showUpload: state.showUpload,
      isDismissed: state.isSplitToastDismissed,
      isReviewOpen: state.isSplitReviewOpen,
      dismiss: state.dismissSplitToast,
      setReviewOpen: state.setSplitReviewOpen
    }))
  )
  const reducedMotion = useReducedMotionSafe()

  const notice = quality && !showUpload && !isDismissed && !isReviewOpen ? getSplitNotice(quality) : null
  const Icon = notice?.needsAnswer ? TriangleAlert : Split

  const review = () => {
    capture('split_review_opened', { origin: 'toast' })
    setReviewOpen(true)
  }

  return (
    <AnimatePresence>
      {notice && (
        <motion.div
          key="split-review-toast"
          role="status"
          aria-live="polite"
          aria-atomic="true"
          initial={{ opacity: 0, y: reducedMotion ? 0 : 16 }}
          animate={{ opacity: 1, y: 0, transition: { duration: 0.3, ease: EASE_OUT } }}
          exit={{ opacity: 0, y: reducedMotion ? 0 : 8, transition: { duration: 0.15, ease: EASE_OUT } }}
          className="fixed inset-x-3 bottom-3 z-40 sm:inset-x-auto sm:bottom-6 sm:right-6 sm:w-[24rem]"
        >
          <div className="flex items-start gap-3 rounded-2xl bg-raised p-4 text-sm shadow-pop ring-1 ring-foreground/10">
            <Icon
              size={16}
              strokeWidth={2}
              className={cn('mt-0.5 shrink-0', notice.needsAnswer ? 'text-warning' : 'text-muted-foreground')}
              aria-hidden="true"
            />
            <div className="min-w-0 flex-1">
              <p className="font-medium leading-5 text-foreground">{notice.lead}</p>
              <p className="mt-1 font-normal leading-5 text-muted-foreground">{notice.detail}</p>
              <Button size="sm" className="mt-3" onClick={review}>
                Review splits
              </Button>
            </div>
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={dismiss}
              className="-me-1.5 -mt-1.5 shrink-0 text-muted-foreground hover:text-foreground"
              aria-label="Dismiss stock split notice"
            >
              <X size={16} />
            </Button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
