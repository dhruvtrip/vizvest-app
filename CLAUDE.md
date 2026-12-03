# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm run dev      # Start dev server at http://localhost:3000
npm run build    # Production build
npm run lint     # ESLint
npm run test     # Run all tests (Vitest)
npx vitest run stores/useDashboardStore.test.ts  # Run a single test file
```

## Architecture

**Vizvest** is a fully client-side portfolio analytics tool for Trading 212. No backend or database — all CSV processing and analysis happens in the browser. Data is never persisted (in-memory only, cleared on refresh).

Always use plan mode even if the user forgets. You must always ask clarifying questions when in doubt. 

### Data Flow

1. **CSV Upload** (`components/features/csv-upload.tsx`) — user drops one or more Trading 212 CSVs; PapaParse reads every cell as text (`PAPA_OPTIONS`, never `dynamicTyping`), then `lib/portfolio/parse.ts` converts and validates each row. Several files are merged by `lib/csv-merger.ts`
2. **Store hydration** — `useDashboardStore.handleDataParsed()` / `commitMerge()` store the raw rows and call `normalizeTransactions()`
3. **Portfolio build** (`lib/portfolio/index.ts`, `buildPortfolio`) — the only place figures are calculated. It detects the base currency, normalises rows, replays the share ledger and returns a `Portfolio` (`transactions`, `positions`, `quality`, `dateRange`)
4. **Views** (`app/dashboard/page.tsx`) — components read `store.portfolio` and the functions in `lib/portfolio/metrics/`; they format, they do not calculate

### Calculation Engine (`lib/portfolio/`)

Pure TypeScript, no React. **All money, share and date maths lives here; components must not add their own.**

| File | Role |
|------|------|
| `parse.ts` | Header mapping (`Time (UTC)`, `Total (EUR)` styles), explicit number parsing, fee columns found by name |
| `time.ts` | Timestamps as UTC wall-clock values (`dayKey`, `monthKey`, `weekday`, `sortKey`). Never build a `Date` from a transaction or use local-time getters |
| `normalize.ts` | Base currency, row classification, fees and withholding tax in base currency |
| `ledger.ts` | Average-cost ledger per listing (ISIN + price currency), checked against Trading 212's `Result`; applies and infers stock splits |
| `positions.ts` | One position per company (ISIN), across tickers and listings |
| `metrics/` | `overview.ts`, `trading.ts`, `dividends.ts`: every figure the views show |

Rules the engine encodes (verified against real exports, see `scripts/verify/`):

- Trade rows: `Total = shares × price ÷ rate ± fees`, already in the account currency. Rows whose `Currency (Total)` is not the base currency are **excluded and reported**, never converted (the file has no rate between account currencies)
- `Result` is Trading 212's average-cost profit before fees: `Result = (Total + fees) − shares × average cost`. Every sell is replayed against it (tolerance `RESULT_TOLERANCE`)
- Stock splits are often missing from exports. A split is applied only when the price jumps by a standard ratio between two trades **and** it makes every sell of the listing match `Result`; otherwise the position is `partial` and its cost basis is not shown
- Dividend rows: `Total` and `Price / share` are net of withholding tax; tax in the share's currency is converted with the row's own factor `Total ÷ (shares × price)`
- Fees are every column whose name contains fee, tax, duty or levy, except `Withholding tax`
- User-facing wording about data limits (partial history, splits, excluded rows) lives in `lib/data-notes.ts`; number and date formatting in `lib/format.ts` (dates always formatted in UTC)

### Verification

- Unit tests use synthetic exports built with `lib/portfolio/__fixtures__/csv.ts`. Real exports contain personal data and must never be committed
- `scripts/verify/reference.py` is an independent Python calculation of every displayed figure (exact fractions). `scripts/verify/parity.test.ts` compares it with the engine field by field:
  `VIZVEST_VERIFY_CSVS="a.csv;b.csv,c.csv" npx vitest run scripts/verify` (`;` between datasets, `,` between files merged together). Run it after any change to `lib/portfolio/` and change the reference in the same commit when a rule changes
- Tests must pass identically under `TZ=UTC`, `TZ=America/Los_Angeles` and `TZ=Asia/Tokyo`

### State Management

Single Zustand store at `stores/useDashboardStore.ts`. Key state that drives which view renders:

| State | Effect |
|------|--------|
| `showUpload` | Shows `CSVUpload` (true until data loaded) |
| `portfolio` / `normalizedTransactions.length > 0` | Unlocks dashboard views |
| `selectedPositionId` | Shows `StockDetail` for that `Position.id` (an ISIN, or `ticker:<TICKER>`) |
| `showDividendsDashboard` | Shows `DividendsDashboard` |
| `showTradingActivityDashboard` | Shows `TradingActivityDashboard` |

Navigation between dashboard views goes through `store.navigate(view)` and `store.setSelectedPositionId()`.

### Key Types

- `Trading212Transaction` (`types/trading212.ts`) — parsed CSV row (Action, Time, Ticker, Total, `fees`, …)
- `NormalizedTransaction` — adds `kind`, `when`, `positionId`, `inBaseCurrency`, `totalInBaseCurrency`, `feesInBaseCurrency`, `withholdingTaxInBaseCurrency`, `adjustedShares`
- `Portfolio`, `Position`, `Listing`, `StockSplit`, `DataQuality` (`lib/portfolio/types.ts`)
- `PartialDataWarning` — which positions have history missing from the upload

### Pages & Routing

| Route | File | Notes |
|-------|------|-------|
| `/` | `app/page.tsx` | Landing page |
| `/dashboard` | `app/dashboard/page.tsx` | Main app, fully client-side |
| `/articles` | `app/articles/page.tsx` | MDX blog (content in `content/`) |
| `/articles/[slug]` | `app/articles/[slug]/page.tsx` | Individual article |
| `/privacy` | `app/privacy/page.tsx` | Privacy policy |

No API routes exist. If adding one, create `app/api/<route>/route.ts`.

### UI Components

shadcn/ui components live in `components/ui/` — **never modify these files directly**. Install new ones via the shadcn MCP server tool (`add-component`), not the CLI. Feature components go in `components/features/`, landing page components in `components/landing/`.

### Design System

One language across the landing page, the dashboard and the reading pages. Tokens live in `app/globals.css` and `tailwind.config.ts`.

- **Font:** Inter only (`--font-sans`). No second family, no monospace. Weights: 300 text, 400 dense data, 500 headings and controls, 600 figures. Numbers use the `figure` class (tabular).
- **Colour:** neutral surfaces (`background`, `foreground`, `muted`, `muted-foreground`, `border`, `tile`, `raised`), one bronze accent (`brand`), meaning colours (`up`, `down`, `warning`) and six data colours (`chart-1` … `chart-6`, fixed order, never more than six). No hex values or Tailwind palette colours in components.
- **Surfaces:** `Card` (outlined, 22px radius) for standalone content, `Tile` (`components/ui/tile.tsx`, flat fill) for dashboard figures and charts, `hairline-grid` for bare 1px tables, `panel-texture` + `surface-glass` for the dark feature panel.
- **Controls:** every button is a pill (`components/ui/button.tsx` variants). Theme switch is `components/theme-toggle.tsx`; the wordmark is `components/logo.tsx`.
- **Icons:** Keyline Icons, rounded stroke, generated into `components/icons/` by `npm run icons` (add names in `scripts/generate-icons.mjs`). Import from `@/components/icons`; do not add another icon library.
- **Charts:** `components/charts/` (dependency-free). Dashboard views are composed from `DashboardPage`, `PageHeader` and `Region` in `components/features/dashboard-layout.tsx`.
- **Motion:** `components/motion/` wraps the transitions in `app/styles/transitions.css`; tokens are in `app/styles/motion-tokens.css`. Name transitioned properties (never `transition-all`), press scale is 0.96, movement respects `prefers-reduced-motion`.

### Analytics & Consent

PostHog is integrated via `app/providers/ph-provider.tsx` with a consent banner (`components/posthog-consent-banner.tsx`). All `posthog.capture()` calls should respect the existing consent flow — check `lib/posthog-privacy.ts` for the helpers. Vercel Analytics and Speed Insights are also loaded in the root layout.

### Security Constraints

Per `.docs/security.md`: all financial data stays in memory only — no `localStorage`, `sessionStorage`, or server persistence. File uploads max 5 MB, CSV only, parsed client-side via PapaParse.
