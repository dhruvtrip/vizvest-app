import { create } from 'zustand'
import { devtools } from 'zustand/middleware'
import { detectPartialData } from '@/lib/data-notes'
import { mergeAndDedupe, type MergeResult, type ParsedFile } from '@/lib/csv-merger'
import { buildPortfolio, type Portfolio } from '@/lib/portfolio'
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
  setSelectedPositionId: (positionId: string | null) => void
  navigate: (view: string) => void
  setMobileSidebarOpen: (open: boolean) => void
  backToOverview: () => void
  resetStore: () => void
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
  pendingMerge: null as MergeResult | null
}

export const useDashboardStore = create<DashboardState>()(
  devtools(
    (set, get) => ({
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
          pendingMerge: null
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
                totalRows: merge.merged.length
              }
            : null,
          isMergeBannerDismissed: false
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
          const portfolio = buildPortfolio(raw, forcedBaseCurrency)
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
          pendingMerge: null
        })
      },

      dismissAlert: () => set({ isAlertDismissed: true }),

      dismissPartialDataAlert: () => set({ isPartialDataDismissed: true }),

      dismissDataNotes: () => set({ isDataNotesDismissed: true }),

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
    }),
    { name: 'DashboardStore' }
  )
)
