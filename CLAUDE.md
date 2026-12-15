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
3. **Portfolio build** (`lib/portfolio/index.ts`, `buildPortfolio(raw, forcedBaseCurrency?, splitDecisions?)`) — the only place figures are calculated. It detects the base currency, normalises rows, replays the share ledger and returns a `Portfolio` (`transactions`, `positions`, `quality`, `dateRange`)
4. **Views** (`app/dashboard/page.tsx`) — components read `store.portfolio` and the functions in `lib/portfolio/metrics/`; they format, they do not calculate

### Calculation Engine (`lib/portfolio/`)

Pure TypeScript, no React. **All money, share and date maths lives here; components must not add their own.**

| File | Role |
|------|------|
| `parse.ts` | Header mapping (`Time (UTC)`, `Total (EUR)` styles), explicit number parsing, fee columns found by name |
| `time.ts` | Timestamps as UTC wall-clock values (`dayKey`, `monthKey`, `weekday`, `sortKey`). Never build a `Date` from a transaction or use local-time getters |
| `normalize.ts` | Base currency, row classification, fees and withholding tax in base currency |
| `ledger.ts` | Average-cost ledger per listing (ISIN + price currency), checked against Trading 212's `Result`; applies, infers and suspects stock splits |
| `known-splits.ts` | Built-in table of splits that exports do not record (ISINs per security, current first; effective date; ratio; sources) |
| `positions.ts` | One position per company (ISIN), across tickers and listings; dividend share check |
| `metrics/` | `overview.ts`, `trading.ts`, `dividends.ts`: every figure the views show |

Rules the engine encodes (verified against real exports, see `scripts/verify/`):

- Trade rows: `Total = shares × price ÷ rate ± fees`, already in the account currency. Rows whose `Currency (Total)` is not the base currency are **excluded and reported**, never converted (the file has no rate between account currencies)
- `Result` is Trading 212's average-cost profit before fees: `Result = (Total + fees) − shares × average cost`. Every sell is replayed against it (tolerance `RESULT_TOLERANCE`)
- `Result adjustment` rows are their own kind (`adjustment`): counted in realised profit and in cash, tied to no stock
- Stock splits change share counts without a trade. Sources, in order of trust (`StockSplit.source`):
  1. `export`: `Stock split close` / `Stock split open` rows (exports have them from about December 2024). Rows of a company within a minute are one split; holdings before and after are paired by size. An older single `Stock split` row is read against the holding H just before it, its shares N as added ((H+N)/H) or as the holding after (N/H); a reading counts only with a whole ratio 2 to 100 either way or the table's ratio for that date. When both count, the table, the sells after it (worth `MIN_SPLIT_EVIDENCE`) and the prices either side (within a week, 10%) must pick one without disagreeing; otherwise the row is not applied, is counted in `unpairedSplitRows` and does not hide the table's split
  2. `known`: the built-in table, for a company traded on both sides of the split or still held at it. Never applied where it would stop a sale matching `Result`; around the effective date a trade's side is read from its price
  3. `confirmed`: a suspected split the user confirmed (see below)
  4. `inferred`: whole ratios 2 to 100 either way, only when the price jumps by the ratio between two trades, every sell of the listing then matches `Result`, the sells it explains are worth at least `MIN_SPLIT_EVIDENCE`, and no other ratio fits. 3:2 is never inferred (it produced false splits in partial files)
  A split belongs to the company: one found on a listing is carried to its other listings
- Share movements (`shares-in`, `shares-out`, `quality.shareMovements`) change the listing's share count without a trade and move no cash. A row with no price currency goes to the listing holding the most just before it, else that of the nearest trade. They have no price: never part of price jumps, inference or a known split's placement
  - Shares received (stock distribution, spin-off, transfer in) have no cost in the file: until the listing is sold out its sells are not checked against `Result`, and the position is `partial` (`corporate-action`)
  - `Transfer out` leaves at average cost: nothing realised, later sells still reconcile, not partial by itself
  - A sell at price 0 for a total of 0 is a takeover paid in shares: shares leave, nothing is realised or counted as a trade, and the position is `corporate-action` partial (the file does not link it to the shares received)
- Table splits marked `fractionsPaidOut` (Apple and Tesla, 2020-08-31): Trading 212 paid fractions out in cash, so a listing holding a fraction at the split is `partial` (`fraction`)
- **Nothing is assumed from price alone.** A price that changes `PRICE_JUMP_MIN_RATIO` times or more between two neighbouring trades at most `PRICE_JUMP_MAX_GAP_DAYS` apart, with shares held and no sale that rules a split out, makes the position `partial` (`jump`) and is listed in `quality.suspectedSplits`. The user confirms or rejects it in the split review; splits from the table or from inference can be switched off there (a switched-off split is not applied from either source). Those answers are `SplitDecisions`, passed back into `buildPortfolio`, and live in the store only
- A position is `partial` (cost basis and share count not presented as facts) when its own rows prove a gap: `shortfall`, `mismatch`, `dividend` (paid on more shares than the file shows held in the `DIVIDEND_LOOKBACK_DAYS` before), `jump`, `currency`, `untraded`; or when the rows are there but cannot settle a figure: `corporate-action` (cost basis unknown, count stands), `fraction` (count may be too high). The last two are not missing history and rank after the others. `Position.status` is `holding`, `closed` or `unknown` (partial with no countable shares; never for `corporate-action` or `fraction`)
- `quality.history` says whether the file can be shown to start after the account did: running cash below zero (`CASH_TOLERANCE`), or positions with missing history. A file can prove it is incomplete, never that it is complete, and no wording may claim the latter
- Dividend rows: `Total` and `Price / share` are net of withholding tax; tax in the share's currency is converted with the row's own factor `Total ÷ (shares × price)`
- Dividend rows that pay back capital (`isCapitalReturn`: Return of capital, Demerger, Interim liquidation and their variants) are cash but not income: in no dividend figure, reported as `capitalReturns` / `Position.capitalReturned`. `Dividend (Tax exempted)` stays income, with a note that the label also covers repayments of share premium
- Dividend reversals (`Dividend adjustment`, or a dividend row with `Total` < 0) count in the amounts, their tax negative, but are no payment: in no payment count, average divisor or last payment. Only a dividend with `Total` > 0 that is not an adjustment proves shares held in the dividend share check, capital returns included (`lib/portfolio/income.ts`)
- `Currency conversion` rows: their fee columns when filled; otherwise `|Total|` is the fee line `Currency conversion fee (cash conversions)` only when `Currency conversion from amount` and `… to amount` are both given, `Total` is in the currency converted to and is at most `CONVERSION_FEE_MAX_SHARE` (1%) of the amount received. Any other conversion is reported as unused. Any conversion row turns the cash check off
- Merging files keeps the first copy of an `ID`; copies that differ (action meaning, time, shares, price, Result, Total, currencies, fees, withholding tax) are reported as `conflictingDuplicates`. The two halves of a split sharing an `ID` are never compared
- An export can leave out orders, deposits and withdrawals, dividends or interest: `quality.categories` counts each, with the longest holding. Trades without a single deposit make a cash shortfall inconclusive: the wording says the file may lack the Transactions category and asks for an export with every category ticked
- Fees are every column whose name contains fee, tax, duty or levy, except `Withholding tax`
- User-facing wording about data limits (partial history, splits, excluded rows) lives in `lib/data-notes.ts`; number and date formatting in `lib/format.ts` (dates always formatted in UTC)

### Verification

- Unit tests use synthetic exports built with `lib/portfolio/__fixtures__/csv.ts`. Real exports contain personal data and must never be committed
- `scripts/verify/reference.py` is an independent Python calculation of every displayed figure (exact fractions). `scripts/verify/parity.test.ts` compares it with the engine field by field:
  `VIZVEST_VERIFY_CSVS="a.csv;b.csv,c.csv" npx vitest run scripts/verify` (`;` between datasets, `,` between files merged together). Each dataset is compared as uploaded and again with split decisions (suspected splits confirmed, rejected, applied splits switched off). Run it after any change to `lib/portfolio/` and change the reference in the same commit when a rule changes
- `scripts/verify/windows.test.ts` cuts windows out of one export that covers an account from its first day and uses the full history as the truth: no split that did not happen, no wrong share count without a caveat, and the truth once suspected splits are answered correctly.
  `VIZVEST_VERIFY_HISTORY="full.csv" npx vitest run scripts/verify/windows.test.ts`. Run it after any change to split or completeness rules
- Tests must pass identically under `TZ=UTC`, `TZ=America/Los_Angeles` and `TZ=Asia/Tokyo`

### State Management

Single Zustand store at `stores/useDashboardStore.ts`. Key state that drives which view renders:

| State | Effect |
|------|--------|
| `showUpload` | Shows `CSVUpload` (true until data loaded) |
| `portfolio` / `normalizedTransactions.length > 0` | Unlocks dashboard views |
| `selectedPositionId` | Shows `StockDetail` for that `Position.id` (an ISIN, or `ticker:<TICKER>`) |
| `answeredSplits` / `switchedOffSplits` | The user's split decisions; every change rebuilds the portfolio. Cleared on upload |
| `isSplitReviewOpen` / `isSplitToastDismissed` | `SplitReviewDialog` and `SplitReviewToast` (`components/features/split-review-*.tsx`) |
| `showDividendsDashboard` | Shows `DividendsDashboard` |
| `showTradingActivityDashboard` | Shows `TradingActivityDashboard` |

Navigation between dashboard views goes through `store.navigate(view)` and `store.setSelectedPositionId()`.

### Key Types

- `Trading212Transaction` (`types/trading212.ts`) — parsed CSV row (Action, Time, Ticker, Total, `fees`, …)
- `NormalizedTransaction` — adds `kind`, `when`, `positionId` (the security's current ISIN when the table lists several), `inBaseCurrency`, `totalInBaseCurrency`, `feesInBaseCurrency`, `withholdingTaxInBaseCurrency`, `adjustedShares`
- `Portfolio`, `Position`, `Listing`, `StockSplit`, `SuspectedSplit`, `SplitDecisions`, `HistoryCheck`, `DataQuality` (`lib/portfolio/types.ts`)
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
- **Motion:** `components/motion/` wraps the transitions in `app/styles/transitions.css`; tokens are in `app/styles/motion-tokens.css`. Name transitioned properties (never `transition-all`), press scale is 0.96, movement respects `prefers-reduced-motion`. framer-motion is for the dashboard only (`MotionProvider` in `app/dashboard/layout.tsx`); the marketing pages must not import it. Entrance fades start at opacity 0.01, never 0, so the content still counts for Largest Contentful Paint.

### Analytics & Consent

PostHog is initialised in `instrumentation-client.ts`, which loads posthog-js with a dynamic import after the `load` event and an idle moment, so it stays off the main thread while the page starts. Components never import posthog-js: they call `capture()` or `withPostHog()` from `lib/analytics.ts`, which queue until PostHog is ready (a visitor who leaves, or an error thrown, before then is not recorded). The consent banner is `components/posthog-consent-banner.tsx`; consent and the `before_send` scrubbing live in `lib/posthog-privacy.ts`. Vercel Analytics and Speed Insights are also loaded in the root layout.

### Writing

Every guide in `content/articles/` goes through the `humanizer` skill before it is published (rules in `docs/seo-playbook.md`). Copy on `/about` is first person, as the founder; other pages say "we".

### Security Constraints

Per `.docs/security.md`: all financial data stays in memory only — no `localStorage`, `sessionStorage`, or server persistence. File uploads max 5 MB, CSV only, parsed client-side via PapaParse.
