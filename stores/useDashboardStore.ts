import { create } from 'zustand'
import { devtools } from 'zustand/middleware'
import { detectPartialData } from '@/lib/data-notes'
import { mergeAndDedupe, type ConflictingDuplicate, type MergeResult, type ParsedFile } from '@/lib/csv-merger'
import {
  buildPortfolio,
  type AppliedSplitNote,
  type Portfolio,
  type SplitDecisions,
  type SuspectedSplit
} from '@/lib/portfolio'
import type { Trading212Transaction, NormalizedTransaction, PartialDataWarning } from '@/types/trading212'

const DEFAULT_BASE_CURRENCY = 'USD'

export interface UploadInfo {
  fileName: string
  rowCount: number
  fileCount?: number
  duplicatesRemoved?: number
  fileNames?: string[]
}

export interface MergeBanner {
  fileCount: number
  duplicatesRemoved: number
  totalRows: number
  /** Transactions the files share but disagree on; the first copy was kept. */
  conflictingDuplicates: ConflictingDuplicate[]
}

/** The user's answer to a suspected split, kept with the question so it can be shown and changed. */
export interface AnsweredSplit {
  suspected: SuspectedSplit
  /** New shares per old share that the user confirmed, or null when they said it was only a price move. */
  factor: number | null
}

/** A split from the built-in list, or an inferred one: the two kinds the user can switch off. */
export type SwitchableSplit = AppliedSplitNote & { source: 'known' | 'inferred' }

export function isSwitchable(split: AppliedSplitNote): split is SwitchableSplit {
  return split.source === 'known' || split.source === 'inferred'
}

const sameSplit = (a: AppliedSplitNote, b: AppliedSplitNote) =>
  a.positionId === b.positionId && a.source === b.source && a.ratio === b.ratio && a.dayKey === b.dayKey && a.afterDay === b.afterDay

function toDecisions(answered: AnsweredSplit[], switchedOff: SwitchableSplit[]): SplitDecisions {
  return {
    answers: answered.map(({ suspected, factor }) => ({ id: suspected.id, factor })),
    switchedOff: switchedOff.map(({ positionId, factor, afterDay, dayKey }) => ({ positionId, factor, afterDay, dayKey }))
  }
}

interface DashboardState {
  rawTransactions: Trading212Transaction[]
  /** Everything the dashboard shows is read from this. Null until a file is loaded. */
  portfolio: Portfolio | null
  /** `portfolio.transactions`, kept at the top level for convenience. */
  normalizedTransactions: NormalizedTransaction[]
  baseCurrency: string
  /** `Position.id` of the stock page being shown, or null. */
  selectedPositionId: string | null
  uploadInfo: UploadInfo | null
  showUpload: boolean
  isAlertDismissed: boolean
  isNormalizing: boolean
  error: string | null
  currentView: string
  isMobileSidebarOpen: boolean
  showDividendsDashboard: boolean
  showTradingActivityDashboard: boolean
  partialDataWarning: PartialDataWarning | null
  isPartialDataDismissed: boolean
  isDataNotesDismissed: boolean
  mergeBanner: MergeBanner | null
  isMergeBannerDismissed: boolean
  pendingMerge: MergeResult | null
  /**
   * What the user has said about stock splits. In memory only, like the data:
   * a new upload or a refresh starts again.
   */
  answeredSplits: AnsweredSplit[]
  switchedOffSplits: SwitchableSplit[]
  isSplitToastDismissed: boolean
  isSplitReviewOpen: boolean

  handleDataParsed: (data: Trading212Transaction[], uploadInfo: UploadInfo) => void
  handleMultipleFilesParsed: (files: ParsedFile[]) => void
  commitMerge: (merge: MergeResult, forcedBaseCurrency?: string) => void
  cancelPendingMerge: () => void
  dismissMergeBanner: () => void
  normalizeTransactions: (forcedBaseCurrency?: string) => void
  uploadAnother: () => void
  dismissAlert: () => void
  dismissPartialDataAlert: () => void
  dismissDataNotes: () => void
  /** Confirms a suspected split at `factor` new shares per old share, or rejects it with null. */
  answerSuspectedSplit: (suspected: SuspectedSplit, factor: number | null) => void
  /** Takes an answer back: the split is suspected again. */
  undoSplitAnswer: (suspectedId: string) => void
  /** Stops applying a split the dashboard applied on its own. */
  switchOffSplit: (split: SwitchableSplit) => void
  /** Applies a switched-off split again. */
  restoreSplit: (split: SwitchableSplit) => void
  dismissSplitToast: () => void
  setSplitReviewOpen: (open: boolean) => void
  setSelectedPositionId: (positionId: string | null) => void
  navigate: (view: string) => void
  setMobileSidebarOpen: (open: boolean) => void
  backToOverview: () => void
  resetStore: () => void
}

/** A fresh file starts with no answers: they belong to the trades of the file they were given for. */
function noSplitDecisions() {
  return {
    answeredSplits: [] as AnsweredSplit[],
    switchedOffSplits: [] as SwitchableSplit[],
    isSplitToastDismissed: false,
    isSplitReviewOpen: false
  }
}

const initialState = {
  rawTransactions: [] as Trading212Transaction[],
  portfolio: null as Portfolio | null,
  normalizedTransactions: [] as NormalizedTransaction[],
  baseCurrency: DEFAULT_BASE_CURRENCY,
  selectedPositionId: null as string | null,
  uploadInfo: null as UploadInfo | null,
  showUpload: true,
  isAlertDismissed: false,
  isNormalizing: false,
  error: null as string | null,
  currentView: 'portfolio',
  isMobileSidebarOpen: false,
  showDividendsDashboard: false,
  showTradingActivityDashboard: false,
  partialDataWarning: null as PartialDataWarning | null,
  isPartialDataDismissed: false,
  isDataNotesDismissed: false,
  mergeBanner: null as MergeBanner | null,
  isMergeBannerDismissed: false,
  pendingMerge: null as MergeResult | null,
  ...noSplitDecisions()
}

export const useDashboardStore = create<DashboardState>()(
  devtools(
    (set, get) => {
      /**
       * Recalculates the portfolio with the user's decisions about splits.
       * The base currency stays the one in use, and notices the user closed stay closed.
       */
      const applySplitDecisions = (answeredSplits: AnsweredSplit[], switchedOffSplits: SwitchableSplit[]) => {
        const { rawTransactions, portfolio: current } = get()
        if (!current) return
        try {
          const portfolio = buildPortfolio(rawTransactions, current.baseCurrency, toDecisions(answeredSplits, switchedOffSplits))
          set({
            answeredSplits,
            switchedOffSplits,
            portfolio,
            normalizedTransactions: portfolio.transactions,
            partialDataWarning: detectPartialData(portfolio),
            error: null
          })
        } catch (err) {
          set({ error: err instanceof Error ? err.message : 'Failed to read transactions' })
        }
      }

      return {
        ...initialState,

        handleDataParsed: (data, uploadInfo) => {
          set({
            rawTransactions: data,
            uploadInfo,
            showUpload: false,
            selectedPositionId: null,
            error: null,
            isAlertDismissed: false,
            mergeBanner: null,
            isMergeBannerDismissed: false,
            pendingMerge: null,
            ...noSplitDecisions()
          })
          get().normalizeTransactions()
        },

        handleMultipleFilesParsed: (files) => {
          if (files.length === 0) return
          const result = mergeAndDedupe(files)

          if (result.uniqueBaseCurrencies.length > 1) {
            set({ pendingMerge: result })
            return
          }

          get().commitMerge(result)
        },

        commitMerge: (merge, forcedBaseCurrency) => {
          const fileNames = merge.perFileBaseCurrencies.map(f => f.fileName)
          const uploadInfo: UploadInfo = {
            fileName: fileNames.length === 1 ? fileNames[0] : `${fileNames.length} files`,
            rowCount: merge.merged.length,
            fileCount: merge.fileCount,
            duplicatesRemoved: merge.duplicatesRemoved,
            fileNames
          }

          const showBanner = merge.fileCount > 1 || merge.duplicatesRemoved > 0

          set({
            rawTransactions: merge.merged,
            uploadInfo,
            showUpload: false,
            selectedPositionId: null,
            error: null,
            isAlertDismissed: false,
            pendingMerge: null,
            mergeBanner: showBanner
              ? {
                  fileCount: merge.fileCount,
                  duplicatesRemoved: merge.duplicatesRemoved,
                  totalRows: merge.merged.length,
                  conflictingDuplicates: merge.conflictingDuplicates
                }
              : null,
            isMergeBannerDismissed: false,
            ...noSplitDecisions()
          })
          get().normalizeTransactions(forcedBaseCurrency)
        },

        cancelPendingMerge: () => set({ pendingMerge: null }),

        dismissMergeBanner: () => set({ isMergeBannerDismissed: true }),

        normalizeTransactions: (forcedBaseCurrency) => {
          const raw = get().rawTransactions
          if (raw.length === 0) {
            set({
              portfolio: null,
              normalizedTransactions: [],
              baseCurrency: DEFAULT_BASE_CURRENCY,
              partialDataWarning: null
            })
            return
          }

          set({ isNormalizing: true, error: null })

          try {
            const { answeredSplits, switchedOffSplits } = get()
            const portfolio = buildPortfolio(raw, forcedBaseCurrency, toDecisions(answeredSplits, switchedOffSplits))
            set({
              portfolio,
              normalizedTransactions: portfolio.transactions,
              baseCurrency: portfolio.baseCurrency,
              isNormalizing: false,
              partialDataWarning: detectPartialData(portfolio),
              isPartialDataDismissed: false,
              isDataNotesDismissed: false
            })
          } catch (err) {
            set({
              error: err instanceof Error ? err.message : 'Failed to read transactions',
              portfolio: null,
              normalizedTransactions: [],
              isNormalizing: false,
              partialDataWarning: null
            })
          }
        },

        uploadAnother: () => {
          set({
            showUpload: true,
            rawTransactions: [],
            portfolio: null,
            normalizedTransactions: [],
            uploadInfo: null,
            selectedPositionId: null,
            isAlertDismissed: false,
            partialDataWarning: null,
            isPartialDataDismissed: false,
            isDataNotesDismissed: false,
            mergeBanner: null,
            isMergeBannerDismissed: false,
            pendingMerge: null,
            ...noSplitDecisions()
          })
        },

        dismissAlert: () => set({ isAlertDismissed: true }),

        dismissPartialDataAlert: () => set({ isPartialDataDismissed: true }),

        dismissDataNotes: () => set({ isDataNotesDismissed: true }),

        answerSuspectedSplit: (suspected, factor) => {
          const others = get().answeredSplits.filter((answer) => answer.suspected.id !== suspected.id)
          applySplitDecisions([...others, { suspected, factor }], get().switchedOffSplits)
        },

        undoSplitAnswer: (suspectedId) => {
          applySplitDecisions(
            get().answeredSplits.filter((answer) => answer.suspected.id !== suspectedId),
            get().switchedOffSplits
          )
        },

        switchOffSplit: (split) => {
          const others = get().switchedOffSplits.filter((other) => !sameSplit(other, split))
          applySplitDecisions(get().answeredSplits, [...others, split])
        },

        restoreSplit: (split) => {
          applySplitDecisions(
            get().answeredSplits,
            get().switchedOffSplits.filter((other) => !sameSplit(other, split))
          )
        },

        dismissSplitToast: () => set({ isSplitToastDismissed: true }),

        setSplitReviewOpen: (open) => {
          // Closing the review with nothing left to answer is the user's "seen it": the toast stays away.
          const pending = get().portfolio?.quality.suspectedSplits.length ?? 0
          set(open || pending > 0 ? { isSplitReviewOpen: open } : { isSplitReviewOpen: false, isSplitToastDismissed: true })
        },

        setSelectedPositionId: (positionId) => set({ selectedPositionId: positionId }),

        navigate: (view) => {
          set({
            currentView: view,
            selectedPositionId: null,
            showDividendsDashboard: view === 'dividends',
            showTradingActivityDashboard: view === 'activity'
          })
        },

        setMobileSidebarOpen: (open) => set({ isMobileSidebarOpen: open }),

        backToOverview: () => {
          set({
            selectedPositionId: null,
            showDividendsDashboard: false,
            showTradingActivityDashboard: false,
            currentView: 'portfolio'
          })
        },

        resetStore: () => set(initialState)
      }
    },
    { name: 'DashboardStore' }
  )
)
