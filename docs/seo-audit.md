# SEO audit, 12 December 2026

Scope: full site. Live target `https://www.vizvest.cc` (main branch); local target `http://localhost:3123` (production build of `claude/seo-geo-pass-2`, restarted mid-audit with the current working tree; every local check below was rerun against the restarted server). Also a pre-publish review of `content/articles/trading-212-currency-impact-on-returns.mdx` (goes live 15 December 2026).

Tools: Firecrawl scrape (10 pages: live home, live fees guide, seven Trading 212 help-centre articles, the GitHub repository), Firecrawl search (the six grounding-check queries), curl (server HTML, headers, redirects, robots, sitemaps, llms files, feed, every live and local page), Python scripts in the scratchpad for heading, JSON-LD, FAQ-visibility, anchor and image checks.

Not measured at audit time: Core Web Vitals (the keyless PageSpeed Insights API returned 429 "Quota exceeded"; lab figures were taken afterwards, see "Lab performance"), field data, Vercel Speed Insights figures, Search Console data of any kind, horizontal scroll at 360 px and touch-target sizes (no browser session), consent-banner focus behaviour, Lighthouse Agentic Browsing, Rich Results Test.

## After the audit: fixed on this branch the same day

| Finding | Fix |
|---|---|
| C1 currency wording | Home FAQ (`components/landing/faq-data.ts`), `lib/llms.ts`, `README.md` and the dividend guide now say rows in another account currency are left out and listed, matching the currency picker and the engine |
| H1 invisible FAQPage questions | The article page renders frontmatter FAQs when the body has no FAQ section (`needsRenderedFaqs()` in `lib/articles.ts`); a test checks every frontmatter question is visible on every guide |
| M1 security headers | `headers()` in `next.config.mjs`: `X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options`, `Permissions-Policy`. CSP still to do (needs a preview test) |
| M3 guides index | Title 54 characters, description 142 |
| L1 export screenshot size | Now a `<Figure>` with width and height |
| L7 currency guide openings | Both sections now open with their subject |
| Skill verification | Each correction in the last table applied to `.claude/skills/` |
| Grounding check | Playbook table now records both search tools' results |
| M2 seven FAQs | The ISA and Invest question merged into the export-button answer; six FAQs, and a test keeps every guide at 4 to 6 |
| L2 home title | "Free Trading 212 Portfolio Analyser & Tracker \| Vizvest" (`SITE_TITLE` in `lib/site.ts`) |
| L4 date rule | Written once in the playbook: static-page sitemap dates follow Google (link changes count); an article's visible "Updated" date moves only for content a reader would notice |
| L6 byline | Kept as "TRIP" by the owner's choice; recorded in the playbook and seo-content |
| L8 dividend image | Frontmatter `image` removed; JSON-LD and the share card now use the same generated image |
| M1 CSP | `Content-Security-Policy-Report-Only` added (logs, blocks nothing); switch to enforcing once production shows no violations |
| Tax rule | The playbook now allows transaction charges in the export (stamp duty, FTT, PTM levy) with rates and a help-centre source, as the owner decided |
| Agentic | Dashboard `<main>` has `id="main-content"`; `anthropic-ai` removed from robots.txt |

Still open, owner only: L3 (Vercel apex redirect), L5 (GitHub About text: this session's proxy refuses repository settings changes), and the owner actions below.

Status markers: **live and branch** means the issue is on www.vizvest.cc and still in this branch. **Fixed on branch, verified locally** means the live site has it but this branch fixes it and the fix was confirmed on localhost:3123.

## Critical

### C1. Home FAQ, llms.txt and README say Vizvest converts every currency; the engine leaves rows in other account currencies out
- Status: live and branch.
- Evidence:
  - `components/landing/faq-data.ts:19`: "If your files cover more than one base currency, Vizvest asks which one to convert everything to before it shows the dashboard." This text is on the home page, in the home `FAQPage` JSON-LD, and in `/llms.txt` and `/llms-full.txt` (curl, live and local).
  - `lib/llms.ts:27`: "Currency normalisation to one base currency using the FX rate in each CSV row".
  - `README.md:26`: "Vizvest detects your base currency and converts every row at the FX rate already in the CSV".
  - `content/articles/trading-212-dividend-tracker.mdx:90`: "All amounts are converted to your account's base currency at the exchange rate recorded in your CSV."
  - The code does the opposite: `lib/portfolio/normalize.ts:96-97` "Rows in another account currency are kept but flagged, and count for nothing in money terms: the export has no rate that would convert them exactly", and the picker the FAQ describes says so itself, `components/features/currency-picker-dialog.tsx:81` "Rows in the other currencies are left out".
- Fix:
  - `components/landing/faq-data.ts:19`: "If your files use more than one account currency, Vizvest asks which one to show. Rows in the other currencies are left out and counted for you, because the export holds no exchange rate between account currencies." (This also updates the home `FAQPage` and both llms files, which read `FAQS`.)
  - `lib/llms.ts:27`: "Totals in one account currency, taken from the Total column that Trading 212 already converted, pence-priced UK shares included. Rows in another account currency are left out and reported."
  - `app/page.tsx:54` (`featureList`): "Totals in one account currency, from the amounts Trading 212 already converted".
  - `README.md:26`: same wording as `lib/llms.ts`.
  - `trading-212-dividend-tracker.mdx:90`: "Amounts are shown in your account currency, as Trading 212 recorded them in the Total column." A factual correction is a real content change, so `lastModified` may move.
- How we'd know it worked: `grep -rn "convert everything\|converts every row\|using the FX rate in each CSV row" components lib README.md content` returns nothing; `curl -s http://localhost:3123/llms.txt | grep -c "left out"` is 1 or more; the home FAQ answer and the `FAQPage` answer are identical.
- Owner: Code

## High

### H1. Four guides publish FAQPage markup for questions the page does not show (five from 15 December)
- Status: live and branch.
- Evidence: with `<script>` blocks removed from the server HTML, the frontmatter FAQ questions that appear on the page are: fees 2 of 6, pie performance 0 of 6, profit and loss 1 of 6, trading history 0 of 6 (same counts on live via curl and on local). Missing examples: "Does Trading 212 charge ETF fees?" (fees), "How is Trading 212 pie return calculated?" (pie). The currency guide's body contains none of "Can I change my Trading 212 account currency?", "What does GBX mean in my Trading 212 export?", "Does Trading 212 charge an FX fee on dividends?", "Does Trading 212 have a multi-currency account?" or "How much is the Trading 212 currency conversion fee?".
- Cause: `app/articles/[slug]/page.tsx:109-136` builds `FAQPage` from frontmatter `faqs`, but the page renders no FAQ section. Only three guides repeat the FAQs by hand in a body section (`## Frequently asked questions` at `how-to-export-trading-212-data.mdx:221`, `trading-212-dividend-tracker.mdx:163`, `trading-212-portfolio-tracker.mdx:171`). Google's structured-data guidelines require marked-up content to be visible; FAQ rich results are retired, but markup for hidden content is still a policy problem.
- Fix: render `meta.faqs` as a visible "Frequently asked questions" section (an `h2`, then an `h3` and the answer text verbatim per entry) in `app/articles/[slug]/page.tsx`, after the body and before "Keep reading". Then delete the three hand-written FAQ sections so there is one source. That also removes the duplicate FAQ block those three guides get in `/llms-full.txt` (`app/llms-full.txt/route.ts:30-31` appends frontmatter FAQs after a body that already contains them). Ship before 15 December so the currency guide launches clean.
- How we'd know it worked: the visibility script (every `FAQPage` question and the first 120 characters of its answer found in script-free server HTML) reports 6 of 6 on every guide, locally and then live; `grep -c "### Can I export my Trading 212 portfolio" /llms-full.txt` is 1.
- Owner: Code

### H2. No text sitemap and an unsupported `Host:` line on live robots.txt
- Status: **fixed on branch, verified locally.**
- Evidence (live): `https://www.vizvest.cc/sitemap.txt` returns 404 (`text/html`, 369,988 bytes); `/robots.txt` has one `Sitemap:` line and `Host: https://www.vizvest.cc/`.
- Evidence (local): `/sitemap.txt` is 200 `text/plain; charset=utf-8`, 13 absolute URLs, no carriage returns, and `diff` against the `<loc>` list of `/sitemap.xml` is empty; robots.txt ends with `Sitemap: https://www.vizvest.cc/sitemap.xml` and `Sitemap: https://www.vizvest.cc/sitemap.txt`, no `Host:` line (`app/robots.ts`, `app/sitemap.txt/route.ts`, `lib/sitemap-entries.ts`).
- Fix: deploy this branch.
- How we'd know it worked: after deploy, `curl -sI https://www.vizvest.cc/sitemap.txt` is 200 `text/plain`; robots.txt shows two `Sitemap:` lines.
- Owner: Code (deploy), then Owner action 1.

## Medium

### M1. Only one security header
- Status: live and branch.
- Evidence: `curl -sI https://www.vizvest.cc/` returns `strict-transport-security: max-age=63072000` and no `Content-Security-Policy`, `X-Content-Type-Options`, `Referrer-Policy` or `Permissions-Policy`. `next.config.mjs` has no `headers()`. No `X-Powered-By` (good).
- Fix: add `headers()` to `next.config.mjs` for `/:path*`: `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`, and `Content-Security-Policy: frame-ancestors 'self'` to start. A full CSP must allow the same-origin `/ingest` proxy, Vercel Analytics and Speed Insights, inline JSON-LD and the inlined stylesheet; test it on a preview deployment first. Headers are a security matter, not a confirmed ranking signal.
- How we'd know it worked: `curl -sI https://www.vizvest.cc/` lists the four headers; the dashboard upload, analytics after consent and Speed Insights still work on the preview.
- Owner: Code

### M2. The export guide has seven FAQs
- Status: introduced on this branch (live has six).
- Evidence: `content/articles/how-to-export-trading-212-data.mdx` frontmatter has 7 `- question:` entries; the branch added "Can I export my Trading 212 portfolio or holdings?". The playbook rule is "add 4 to 6 FAQs in the frontmatter".
- Fix: remove or merge one entry, for example fold "Do I need to export my ISA and Invest accounts separately?" into the "Where is the export button" answer, in the frontmatter and in the body FAQ section (or only the frontmatter once H1 is done).
- How we'd know it worked: the FAQ count for every guide is between 4 and 6; the `FAQPage` on that page has the same count.
- Owner: Code

### M3. Guides index title and description may be truncated in results
- Status: live and branch.
- Evidence: `app/articles/page.tsx:9` renders `<title>Trading 212 Guides: Exports, Dividends, Fees &amp; Returns | Vizvest</title>` (64 characters); `app/articles/page.tsx:12` description is 156 characters and names "currency", whose guide is not live until 15 December.
- Fix: title "Trading 212 Guides: Exports, Dividends, Fees | Vizvest" (54); description "Plain-English guides for Trading 212 investors: exporting your CSV, tracking dividends, understanding fees and pies, and working out your real return." (150). Add currency back after 15 December if wanted, staying within 155.
- How we'd know it worked: local `/articles` title is 60 characters or fewer and the description 155 or fewer.
- Owner: Code

### M4. Live titles and descriptions over the length limits; old fees title
- Status: **fixed on branch, verified locally.**
- Evidence (live, curl): home title "Vizvest: Free Trading 212 Portfolio Analyser & Dividend Tracker" (63); fees guide title "Trading 212 Fees Explained: FX, Stamp Duty and Hidden Costs" with a 156-character description; descriptions of `/dashboard` 164, `/privacy` 167, `/terms` 162, trading history guide 158.
- Evidence (local): home title 54, fees guide title "Trading 212 Fees and Charges: Commission, FX Fee and More" (57) with a 155-character description; dashboard 146, privacy 149, terms 150, trading history 149. Every rendered article title is 60 or fewer (export 59, dividends 58, fees 57, pie 55, tracker 56, profit and loss 51, history 55).
- Fix: deploy this branch.
- How we'd know it worked: after deploy, rerun the title and description length script on live.
- Owner: Code (deploy)

## Low

### L1. Export guide screenshot has no width or height
- Status: live and branch.
- Evidence: `content/articles/how-to-export-trading-212-data.mdx:54` is a Markdown image; it renders as `<img src="/assets/trading212-export-guide.png" alt="Trading 212 export guide showing History screen and Export options" loading="lazy" ...>` with no dimensions. The file is 1024 x 1010.
- Fix: switch it to `<Figure src="/assets/trading212-export-guide.png" alt="..." caption="..." width="1024" height="1010" />` (string sizes, as the branch now requires), or give the Markdown `img` component in `components/articles/mdx-components.tsx` a way to set dimensions.
- How we'd know it worked: every `<img>` inside `<main>` on local article pages has `width` and `height`.
- Owner: Code

### L2. Home title leads with the brand
- Status: live and branch.
- Evidence: `lib/site.ts:13` `SITE_TITLE = 'Vizvest: Free Trading 212 Portfolio Analyser & Tracker'`. The playbook asks titles to lead with the searched phrase, not the brand.
- Fix: "Free Trading 212 Portfolio Analyser & Tracker | Vizvest" (55). `SITE_TITLE` is also used for `og:title`, so check the social card.
- How we'd know it worked: local home `<title>` starts with "Free Trading 212".
- Owner: Code

### L3. Two redirects from `http://vizvest.cc/`
- Status: live.
- Evidence: `http://vizvest.cc/` 308 to `https://vizvest.cc/`, then 308 to `https://www.vizvest.cc/`. `https://vizvest.cc/` and `http://www.vizvest.cc/` are one hop each.
- Fix: in Vercel domain settings, check whether the apex can redirect straight to `https://www.vizvest.cc`. If Vercel always upgrades to HTTPS on the same host first, accept it: two permanent hops are followed fine.
- How we'd know it worked: `curl -s -o /dev/null -w "%{http_code} %{redirect_url}" http://vizvest.cc/` shows `https://www.vizvest.cc/`.
- Owner: Owner action (Vercel)

### L4. Static-page lastmod moved for a description and footer-link change
- Status: branch (dates set in commit `406ef6e`, 28 November).
- Evidence: `lib/sitemap-entries.ts:13-17`: `PRIVACY_UPDATED` 2026-08-01 to 2026-11-28, `TERMS_UPDATED` and `DASHBOARD_UPDATED` 2026-11-17 to 2026-11-28. The only changes to those pages that day were the meta description (`app/privacy/page.tsx`, `app/terms/page.tsx`, `app/dashboard/layout.tsx`) and the new footer "Guides" column. Google's sitemap guidance counts link changes as significant, so this is defensible, but the playbook says "Adding a link is not one".
- Fix: none needed in code; settle which rule the project follows and write it once in the playbook (see Skill verification, seo-sitemap).
- Owner: Owner decision

### L5. GitHub profile description contradicts the site
- Status: off-site.
- Evidence: `https://github.com/dhruvtrip/vizvest-app` (the only `sameAs`) describes itself as "A privacy focused Trading212 portfolio analysis tool - track trades (PnL), transaction heatmap, trading stats, dividends and taxes". The site says "Vizvest doesn't cover tax" and spells the broker "Trading 212". It does link back to `https://www.vizvest.cc/` (good).
- Fix: edit the repository's About text to the site's one-liner, for example "Free, browser-based portfolio analyser for Trading 212: dividends, realised profit, fees and trading activity from your CSV export."
- Owner: Owner action (GitHub)

### L6. Author entity is a handle
- Status: live and branch.
- Evidence: `BlogPosting.author` and the `/about` `Person` are `"name": "TRIP"`. For finance (YMYL) guides a real name strengthens the "Who wrote it?" signal.
- Fix: owner decision; if a real name is used, change it in the `author` frontmatter and the `/about` Person together. Do not invent credentials.
- Owner: Owner decision

### L7. Currency guide: two sections open with a pronoun (pre-publish)
- Status: scheduled guide (15 December); `date` and `lastModified` can stay 2026-12-15 because it is unpublished.
- Evidence: `trading-212-currency-impact-on-returns.mdx:90` "Because your account reports everything in your primary currency..."; `:123` "It's a feature that lets you hold cash in more than one currency...".
- Fix: ":90" to "Your Trading 212 return on a US share differs in GBP because your account reports everything in your primary currency, while the share moves in its own." ":123" to "A Trading 212 multi-currency account is a feature that lets you hold cash in more than one currency and trade in it directly."
- Owner: Code

### L8. Dividend guide JSON-LD image differs from its share card
- Status: live and branch.
- Evidence: `BlogPosting.image` is `https://www.vizvest.cc/assets/dividends-chart-preview.png` (frontmatter `image`) while `og:image` is the generated `/articles/trading-212-dividend-tracker/opengraph-image`. Both resolve (200 `image/png`). Harmless.
- Fix: optional; drop `image` from the frontmatter so all guides use the generated card.
- Owner: Code

### L9. Fixed on branch, verified locally: smaller items
- Table of contents: live guides have none; local guides each have an "On this page" `<nav>` with 7 to 12 links, and every `href="#..."` matches a heading `id`, with no duplicate ids on any page.
- Figures: live guides have no screenshots; local dividend, fees, portfolio tracker and trading history guides each render one `<figure>` with alt text over 20 characters, `width="2000"` and heights 1560, 572, 1680 and 1420, which match the WebP headers; each returns 200 `image/webp` and has a caption starting "Example data". The sizes depend on commit `2c02fae` ("Write figure sizes as strings so they reach the page"), made during this audit; deploy it with the rest of the branch.
- llms-full.txt: local version turns each figure into `![alt](https://www.vizvest.cc/assets/guides/...)`, makes every internal link absolute on www, and has no `<Figure` tags left.
- Organization: live has no `sameAs` and a logo declared as 2008 x 2008; local has `sameAs: ["https://github.com/dhruvtrip/vizvest-app"]` and 480 x 480, matching `app/icon.png`.
- Home guides: live lists three; local lists six, export guide and portfolio tracker pinned first.

## Lab performance (added after the audit)

Lighthouse 13.8.0, mobile preset with simulated throttling (4x CPU slowdown), against local production builds on 12 December 2026. Lab figures only: INP needs real-user data (Vercel Speed Insights). The container's CPU inflates Total Blocking Time, so compare runs with each other, not with field thresholds.

| Page | Build | Score | LCP | TBT | CLS |
|---|---|---|---|---|---|
| `/articles/trading-212-fees-explained` | audit branch (now main) | 94 | 1.1 s | 290 ms | 0 |
| `/dashboard` | audit branch (now main) | 93 | 1.1 s | 310 ms | 0 |
| `/` | audit branch (now main), 3 runs | 62 to 66 | 5.9 to 6.0 s | 480 to 620 ms | 0 |
| `/` | main before the audit branch, 2 runs | 56 to 63 | 6.8 s | 530 to 890 ms | 0 |
| `/` | `claude/home-lcp`, 3 runs (see P1) | 90 to 94 | 1.1 s | 290 to 410 ms | 0 |

Production baseline for `/` before the P1 fix, from the owner's PageSpeed Insights mobile run: score 82, FCP 1.2 s, LCP 4.8 s, TBT 90 ms, CLS 0. Field TBT is far lower than the lab's, so LCP was the real problem.

### P1. Home page LCP about 6 s in the lab (fixed on `claude/home-lcp`, verify in production)
- Cause, confirmed from the Lighthouse traces: the entrance fades started at opacity 0. Chrome does not count anything painted at opacity 0 as a Largest Contentful Paint candidate, and does not check again when an animation reveals it. The hero's CSS `t-rise-in` started at opacity 0, so the H1 never became a candidate. The demo panel's framer-motion `Reveal` was server-rendered at opacity 0, so the only candidate was the panel's noise texture (`.panel-texture::before`), painted after hydration. Lighthouse's simulation then counted all the JavaScript before that paint, so LCP equalled Time to Interactive. (The earlier attempt to swap the panel's `Reveal` for `t-rise-in` changed nothing because that also started at opacity 0. The demo's auto-cycling was ruled out: switching it off left LCP at 6.0 s.)
- Change, in four steps, each measured:
  1. `t-rise-in` and `t-fade-in` start at opacity 0.01 (looks the same), and the demo panel rises with CSS 100 ms after the hero (`t-rise-in-after`) instead of the hydrated `Reveal`. The H1 is now LCP at first paint.
  2. PostHog loads with a dynamic import after the `load` event and an idle moment. Components call `capture()` and `withPostHog()` from `lib/analytics.ts`, which queue until it is ready. Consent and the `before_send` scrubbing are unchanged. Accepted trade-off: a visitor who leaves, or an error thrown, before PostHog loads is not recorded, and a visitor who navigates before then has the first pageview recorded for the page they are on.
  3. framer-motion is gone from the marketing pages: section reveals, the small-screen menu, the consent banner, counters, the orbit and the demo's in-view check use CSS transitions and `useOnScreen`. `MotionProvider` moved to `app/dashboard/layout.tsx`; the dashboard keeps framer-motion.
  4. Server components with small client islands (hero, CTA, FAQs, currencies, the scroll statement's logo field): tried and reverted, see below.
- Lab results for `/`, Lighthouse 13.8.0 mobile, local production builds with a placeholder PostHog key so PostHog is set up as in production, 3 runs each. "Initial scripts" is the gzipped JavaScript the HTML references.

| Build | Score | FCP | LCP | TBT | CLS | Initial scripts |
|---|---|---|---|---|---|---|
| main | 68 to 72 | 1.1 to 1.2 s | 6.0 s | 310 to 430 ms | 0 | 355 KiB |
| step 1: paint at 0.01 opacity | 84 to 89 | 1.1 to 1.3 s | 1.1 to 1.3 s | 460 to 650 ms | 0 | 355 KiB |
| step 2: PostHog after load | 83 to 92 | 1.1 to 1.3 s | 1.1 to 1.3 s | 340 to 670 ms | 0 | 300 KiB |
| step 3: no framer-motion on `/` | 90 to 95 | 1.1 s | 1.1 s | 250 to 420 ms | 0 | 255 KiB |

- TBT in this container swings by 300 ms between identical runs, so steps 1 and 2 are within noise; step 3 lowered it (median 500 ms to 270 ms). Step 2 moves PostHog's 53 KiB and its start-up work after Time to Interactive rather than removing it. Lighthouse's total JavaScript transfer rose from 423 to 451 KiB because the `/dashboard` prefetch after load now fetches framer-motion for the dashboard; none of it is on the path to first paint.
- The RSC payload (`self.__next_f.push` in the HTML) is 288 KB before and 290 KB after. About 200 KB of it is the inlined stylesheet, twice: `experimental.inlineCss` puts the 100 KB stylesheet in the HTML once as a `<style>` and twice more in the payload. The page tree itself is about 85 KB.
- Step 4 was measured and reverted. Turning hero, CTA, FAQs and currencies into server components with a small tracked-link island saved 2 KiB of gzipped JavaScript but added their markup to the payload (308 KB, 4 KB more gzipped HTML), and FCP and LCP moved from 1.1 s to 1.3 s in 6 of 6 runs (one more simulated round trip for the larger HTML). Adding the scroll statement's logo field made the payload 314 KB. Navbar, demo, snap rails, footer signup and the feature sketches need their state and effects, so they stay client components.
- Experiment, not committed: with `inlineCss` off, the same build gave score 96 to 99, FCP and LCP 0.9 s, TBT 140 to 230 ms, HTML 278 KB (39 KB gzipped, against 104 KB) and a payload of 87 KB. The lab server compresses with gzip, whose 32 KB window cannot shrink the repeated stylesheet; Vercel serves Brotli, which can (the HTML is about 44 KB in Brotli either way), so the production gain is smaller than the lab's. Worth a production A/B before changing: the stylesheet would become a render-blocking request again, which is why it was inlined.
- How we'd know it worked: home LCP under 2.5 s in the same Lighthouse setup (done: 1.1 s), and p75 LCP under 2.5 s for `/` in Vercel Speed Insights and PageSpeed Insights after deploy.
- Owner: Code (done on `claude/home-lcp`); owner to verify in production (owner action 9) and decide on `inlineCss` (owner action 10)

## Owner actions
1. Search Console, after this branch deploys: Sitemaps, add `https://www.vizvest.cc/sitemap.txt` next to the XML entry. URL Inspection on `https://www.vizvest.cc/sitemap.xml`, Test live URL; if it passes, remove the XML entry and submit `https://www.vizvest.cc/sitemap.xml?v=2`. Then check Indexing, Pages for indexed URLs rather than waiting on the sitemap status. (The XML sitemap returns 200 `application/xml` to a Googlebot user agent today.)
2. Search Console settings: confirm the "Search generative AI" setting is on include (the default).
3. After H1 ships: run one guide through the Rich Results Test and validator.schema.org and confirm the `FAQPage` lists only questions visible on the page.
4. Vercel: read p75 LCP, INP and CLS for `/` and `/dashboard` in Speed Insights (not measured in this audit). Check the apex redirect setting (L3).
5. GitHub: update the repository About text (L5).
6. Decide the author name (L6) and the lastmod rule for link-only changes (L4).
7. Record this audit's grounding results (below) in the playbook table and keep the next check on 11 January 2027.
8. Off-site: genuine answers in the Trading 212 community and on Reddit, a Product Hunt listing; add each real profile to `sameAs` in `app/layout.tsx`.
9. After `claude/home-lcp` deploys: run PageSpeed Insights mobile on `https://www.vizvest.cc/` (before: score 82, LCP 4.8 s) and, after a few days of traffic, read p75 LCP for `/` in Vercel Speed Insights. Both should be under 2.5 s.
10. Decide whether to test `experimental.inlineCss: false` in production (P1, last point): compare PageSpeed Insights and Speed Insights LCP for `/` before and after.

## Grounding check, 12 December 2026

Firecrawl web search (`sources: ["web"]`, top 10). These are web results, not AI-assistant answers; results vary by model, place and session, the tool may be US-only, and six queries are a snapshot, not a ranking.

| Query | Type | Vizvest named | vizvest.cc cited | Main sources |
|---|---|---|---|---|
| Vizvest Trading 212 | Brand | Yes | Yes: #1 trading history guide, #5 `/articles` | trading212.com pages, YouTube, TradesViz |
| vizvest.cc review | Brand | No (top 10 are hi-vis vest reviews) | Only in the tool's extra results, with the old home title "Vizvest - Free Trading 212 Portfolio Analysis & Dividend Tracker" | Walmart, TikTok, YouTube |
| trading 212 charges commission fx fee | Category | No | No | Trading 212 community, Reddit, YouTube, BrokerChooser, quantroutine |
| trading 212 csv export | Category | No | No | Help centre, Reddit, Chrome Web Store, Openbook, avexai, Simple Portfolio, AllInvestView |
| best free trading 212 portfolio tracker | Use case | No | No | Reddit, Openbook, Stock Unlock, community, Portseido, Simple Portfolio, DeskFi, AllInvestView |
| how to track trading 212 dividends by month | Use case | Yes | Yes: #10 dividend tracker guide (snippet quotes its export steps) | Portseido, Openbook, Reddit, Trading 212 Learn |

No factual errors about Vizvest were quoted in any snippet. The playbook's 12 December column says "Not found" for both brand queries; this run found the brand query answered by vizvest.cc.

## Currency guide (pre-publish review)

`content/articles/trading-212-currency-impact-on-returns.mdx`, live on 15 December 2026.

Facts checked against the help centre (Firecrawl, `maxAge: 0`), all matching:

| Claim in the guide | Help-centre article | Result |
|---|---|---|
| 0.15% FX fee; GBP/USD 1.4000/1.4100 example gives 1.3979 on a buy; shown on Review Order; charged in pies; not charged on dividends | 360018909758 What is the FX fee? | Matches ("spot exchange rate + 0.15% FX fee", "1.3979", "Review Order", pies "you will still pay the 0.15% fee", dividends "No") |
| Primary currency can't be changed; portfolio, orders, results and transactions shown in it | 360007308078 | Matches word for word |
| Multi-currency on Invest and SIPP only; 13 currencies listed; 0.15% on conversions; 100 requests per 24 hours; pies use the primary balance, dividend reinvestments included; dividends credited in primary currency fee-free; selling in the instrument's currency realises the market part without FX impact or fee | 11669719976093 | Matches |
| Default order currency under More, Settings, Trading preferences, Currency options; ISA and CFD use the primary currency | 34159237080861 | Matches (the older multi-currency article gives "☰, Settings, Currency options"; the guide follows the newer, linked one) |
| Return = Gain/Loss + FX impact; Gain/Loss uses the current FX rate | 11703149198237 | Matches |
| Steps: open position, Your investment, tap Return; FX and stock markets keep different hours | 360008141258 | Matches |
| "the only fee Trading 212 itself charges" on Invest, ISA and SIPP | 11471996799517 | Matches the help centre's wording ("The only fee Trading 212 can charge ... is the FX Fee"), though the fees guide also lists a 0.7% card deposit fee from another help-centre page; the two statements sit side by side without contradiction because one is about trading |

Other checks: every number in the worked example recomputes (3,000 ÷ 1.25 = 2,400; 3,240 ÷ 1.36 = 2,382.35; fees 3.60 and 3.57; loss 17.65 before and 24.82 after fees; Gain/Loss +176.47 and FX impact −194.12 sum to −17.65; table rows +17.4%, +8.0%, −0.7%). Vizvest claims match the code: base currency is the most common `Currency (Total)` (`lib/portfolio/normalize.ts:11-14`), other-currency rows are left out and reported, the currency picker exists (`components/features/currency-picker-dialog.tsx`), pence render with "p" (`lib/format.ts:36`), and the "Fees and taxes" tile has a breakdown (`components/features/portfolio-metrics.tsx:27,66`). No tax content, no em or en dashes, no invisible characters, British spelling, title 54 characters (rendered without the suffix), description 151, six FAQs, every internal link points at a live guide, examples labelled as examples.

AEO: the opening answers the title in its first two sentences (about 70 words in all), and all H2s except "Summary" are questions whose first sentence answers them, apart from the two in L7. The FAQ answers agree with the body figures. FAQ query sources could not be confirmed: there is no Search Console export, and Firecrawl search returns no People Also Ask data. The FAQs are not visible on the page (H1).

## Checked and fine
- robots.txt: 200 `text/plain`; both groups allow `/` and disallow only `/api/` and `/ingest/`; every crawler in the seo-geo table (Googlebot, Google-Extended, GPTBot, OAI-SearchBot, ChatGPT-User, ClaudeBot, Claude-SearchBot, Claude-User, PerplexityBot, Perplexity-User, Applebot, Applebot-Extended) is named and allowed, live and local.
- Redirects: `https://vizvest.cc/` and `http://www.vizvest.cc/` one 308 each to `https://www.vizvest.cc/`; `/articles/` 308 to `/articles`; `/index` 308 to `/`; `/ingest/` is not redirected (404 live, 500 locally because the proxy target is unreachable from the sandbox); unknown paths and the scheduled currency guide return a real 404.
- Sitemaps: `/sitemap.xml` 200 `application/xml`, valid XML in the sitemaps.org namespace, served the same to a Googlebot user agent; all 13 URLs on www, home with its slash, no apex, http or trailing-slash variants; every URL returns 200 with no redirect; exactly the seven live guides; no `/api/`, `/ingest/` or `noindex` pages; dates are valid W3C datetimes; home and `/articles` take the newest article date.
- Article lastmod: the 12 December bumps (dividend, fees, portfolio tracker, trading history) each add a captioned screenshot, a real content change; the export guide's 28 November date matches its new section.
- Canonical: every page's canonical is absolute, on www, self-referencing and equal to `og:url`, identical in server HTML and Firecrawl's rendered HTML. The home canonical renders as `https://www.vizvest.cc` without the slash (Next.js normalises the root URL); that is the same URL as `https://www.vizvest.cc/`, so no change is needed.
- Indexing: `index, follow` on every page; no `noindex`; `lang="en-GB"`, viewport and charset on every page.
- Headings: exactly one `<h1>` per page and no skipped levels inside `<main>` on all 13 pages.
- Server HTML: every guide's first paragraph and all its H2s are in curl output; first JSON-LD at about 107 KB and `<h1>` at about 123 KB of a 480 to 515 KB page (well inside 2 MB); home `<h1>` uses the CSS `t-rise-in` (`components/landing/hero.tsx:12`); the dashboard `#upload-heading` and `#csv-file-input` are server-rendered.
- Open Graph: `twitter:card` is `summary_large_image` everywhere; home and article share images return 200 `image/png`.
- JSON-LD: every block parses; `@context` `https://schema.org`; Organization and WebSite on every page; WebApplication and FAQPage on home; BlogPosting, BreadcrumbList and FAQPage on guides; CollectionPage and BreadcrumbList on `/articles`; AboutPage, Person and BreadcrumbList on `/about`. `headline` equals the `<h1>`, `dateModified` equals `article:modified_time` and the frontmatter, author links to `/about`, no ratings, placeholders or Microdata. Home FAQPage matches the visible FAQ (7 of 7). `featureList` claims nothing the README and code lack (apart from the wording in C1).
- Scheduled links: links to the currency guide render as plain text; its slug appears nowhere in local HTML, sitemaps, feed or llms files.
- llms.txt and llms-full.txt: 200 `text/plain; charset=utf-8`; only live guides; www links; "does not do" list current (no live prices, no tax, no storage, no advice).
- RSS: 200 `application/rss+xml`, valid XML, only live guides, www links.
- Content rules on all live guides: no em or en dashes, no invisible characters, no American spellings found, tax only as export data or the one-line disclaimer, rendered titles 60 or fewer and descriptions 155 or fewer on the branch.
- Agent readiness: one `<main>`, `<nav>` and `<footer>` per marketing page; no clickable `div`s; icon buttons named (`aria-label="Dark theme"`, "Vizvest home"); decorative `page-glow` is `aria-hidden`; the upload drop zone is `role="button"` with `tabindex="0"` and a name, `#csv-file-input` keeps `accept=".csv"`, `multiple` and its `aria-label`; per-file "Remove" buttons and an `aria-live="polite"` region exist in `csv-upload.tsx`.
- No hidden AI-directed text: the seo-agentic grep found nothing in `app`, `components`, `content` or `lib`; no `pushState` or `replaceState`.
- Entity: GitHub profile exists, is Vizvest's own and links back to `https://www.vizvest.cc/`.

## Skill verification

| Skill | Ran | What it checked | Wrong, out of date or unusable instruction (quoted) | Suggested correction |
|---|---|---|---|---|
| seo-audit | Yes | Orchestration, page inventory, single-URL checklist on 13 pages, priority, report format | (1) "The home page keeps its trailing slash." The rendered canonical and `og:url` are `https://www.vizvest.cc` (Next.js drops the root slash, live and local), so this check always fails although nothing is wrong. (2) "Firecrawl renders pages in a browser" does not warn that `rawHtml` is normalised: Firecrawl showed the home canonical as `https://www.vizvest.cc/` while curl showed no slash. (3) The single-URL list has no check that frontmatter FAQs are visible, which is how H1 was nearly missed. (4) Inline order (`seo-technical` first) is fine; the inventory paths all exist. | (1) "The home canonical renders as `https://www.vizvest.cc`; with or without the slash it is the same URL." (2) "Use curl for exact tag values; Firecrawl `rawHtml` can normalise URLs." (3) Add "Every `FAQPage` question appears in the visible text." |
| seo-technical | Yes | Robots groups and Sitemap lines, redirect table, canonical in server and rendered HTML, server HTML offsets, hero, upload heading, security headers, history hijack grep, 404s | (1) Code block uses `"$SCRATCH"` which is never defined. (2) "Field data: PageSpeed Insights (CrUX)" and "Lab data: Lighthouse or PageSpeed Insights, if available" give no route that works here: the keyless PSI API returned 429. (3) "`/ingest/...` not redirected" is right, but a local `next start` returns 500 there because the rewrite target is unreachable, which reads like a fault. (4) Mobile checks (360 px, 24 px targets) need a browser the skill does not provide. | (1) Define `SCRATCH` once at the top. (2) "If PSI is rate-limited, record 'not measured' and make reading Vercel Speed Insights an owner action." (3) "Locally `/ingest/` may return 500; check it on live only." (4) Mark mobile checks "browser only; otherwise not measured". |
| seo-sitemap | Yes | Both sitemaps, diff, content types, statuses, live set, lastmod against git history, Googlebot user agent | (1) "Static pages: the constant changed only when that page's content changed" and "Adding a link or fixing a typo is not one (playbook rule)" are stricter than Google, whose sitemap docs count changes to links as significant; the 28 November bump for footer links is valid by Google's rule and invalid by the skill's. (2) "since about May 2026 Search Console has failed to read the XML sitemap of many Vercel-hosted sites ... In some reported cases a plain-text sitemap was read" gives no source, against the audit's own "Evidence or nothing" rule. (3) "Record the date and result in `docs/seo-playbook.md`" conflicts with audit runs that may only write `docs/seo-audit.md`. | (1) State the project rule and note that Google counts link changes; apply one rule to articles and static pages alike. (2) Link the reports or label the claim "anecdotal, unsourced". (3) "When run inside an audit, put the record in the audit's owner actions." |
| seo-schema | Yes | Every JSON-LD block on 13 local pages and the live home and fees page, types, ids, dates, headline, images, FAQ match, featureList, sameAs | (1) The "What Vizvest ships" table omits `BreadcrumbList` on `/about` and `/articles` (both ship one). (2) FAQPage: "Rate at Info, never Critical", but the audit format has no Info level, and the same skill says "Markup for content the page does not show is a policy problem", leaving the severity of H1 unclear. (3) "articles: frontmatter `faqs`" assumes they are displayed; they are not unless the author repeats them in the body. | (1) Add BreadcrumbList to both rows. (2) "The retired rich result is Low; markup for invisible content is High." (3) "Frontmatter FAQs are only visible if the page renders them; check the visible text." |
| seo-content | Yes | Playbook rules on all live guides and the currency guide (dash and invisible-character greps, tax words, features against code, title and description lengths, dates), Who/How/Why, help-centre facts for the currency guide | (1) "No tax content. No rates, ..." read literally flags the live fees guide (Stamp Duty Reserve Tax 0.5%, French Financial Transaction Tax 0.4%, PTM levy) and the export guide's column table, which are transaction charges shown in the export, not tax advice. (2) "Binding playbook rules (any breach is Critical or High)" includes the 4 to 6 FAQ rule, so a seventh FAQ would be High here but only "trim or justify" in seo-aeo. (3) "how exports cap at 12 months" is fine; greps work as written. | (1) Add: "Transaction taxes and levies that appear as charges or export columns may be stated with their rates and a help-centre source." (2) Make FAQ count a Medium finding in both skills. |
| seo-aeo | Yes | Opening, H2 questions and first sentences, pronoun openings, definitions, tables, FAQ count and consistency, on the currency guide; FAQ counts on all guides | (1) "FAQs render on the page and feed `FAQPage` JSON-LD and llms-full.txt." Wrong: frontmatter FAQs feed JSON-LD and llms-full.txt but are not rendered; four live guides show them nowhere (H1). (2) "else ones seen in `mcp__Firecrawl__firecrawl_search` results" for People Also Ask: the tool returns web results only, no PAA or related searches. (3) "the export guide has 7: trim or justify" was wrong for live (6) and right for this branch, so it reads as a permanent fact. | (1) "Frontmatter FAQs feed JSON-LD and llms-full.txt; they are visible only if the page renders them (see H1 in the 12 December audit)." (2) "Firecrawl search gives no PAA; without a Search Console export, mark FAQ query sources as unconfirmed." (3) Drop the parenthesis and check the count each run. |
| seo-geo | Yes | Crawler table against live and local robots, server-rendered passages, llms files, entity matrix (site, JSON-LD, llms, GitHub), six grounding searches | (1) "Grounding check" with `firecrawl_search` measures web rankings, not whether an AI assistant names or cites Vizvest. (2) "Add a dated column to the playbook table" conflicts with audit runs that may only write the audit file. (3) Third-party figures ("SE Ranking's 300,000-domain study (November 2025)", "Ahrefs' study of 75,000 brands (published 12 December 2025)") and Google dates ("15 May 2026", "note added 15 June 2026", "since 31 August 2026") carry no links, against the skill's own rule "Keep a third-party figure only with its source and date"; I could not verify them within the scrape budget. (4) "`anthropic-ai` ... is not listed in Anthropic's current crawler documentation" was not verified. | (1) Rename to "search visibility check" or say "web results stand in for AI citations; check assistants by hand". (2) "Inside an audit, log results in the audit and list the playbook update as an owner action." (3) Add the URLs, or remove the figures. |
| seo-agentic | Partly | Landmarks, names, roles, decorative layers, upload control and its attributes, aria-live, robots for agent user agents, hidden-text grep | (1) "Manual check: Chrome DevTools, Accessibility pane" and the CLS and consent-banner checks need a browser; not available here. (2) "Lighthouse Agentic Browsing" skipped as the skill allows. (3) "one `<main id="main-content">`" is scoped to marketing pages; `/dashboard` has `<main>` without the id and no skip link, which the skill does not say whether to check. | (1) Mark browser-only checks as such. (3) Say whether the dashboard needs the same landmark id. |
| seo-cluster | No (read only, as instructed) | Not run: needs the owner's Search Console export | (1) Cluster by "the top 10 organic URLs" for each query, with a "Budget: about 10 to 15 searches per run": one search per query means at most about 15 queries can be clustered, which is thin. (2) Query sources `serp-paa` and `serp-related` cannot be produced with `mcp__Firecrawl__firecrawl_search`, which returned no People Also Ask or related searches in six runs. (3) The brief format, the no-tax and no-fake-feature limits and the cannibalisation check are clear and usable. | (1) Raise the budget to about 25 searches, or cluster only the owner's top queries. (2) Drop those two source labels or name a tool that returns them; otherwise label candidates `search-console` or `inferred`. |
