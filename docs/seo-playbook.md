# SEO and AI-visibility playbook

How the site is set up for search engines and AI assistants, and the rules for writing articles.

## Indexing fixes (November 2026)

1. **Canonical host.** Vercel redirects `vizvest.cc` → `www.vizvest.cc`, but canonical tags, `og:url`, sitemap `<loc>` entries and the robots `Sitemap:` line all used `https://vizvest.cc`. Each www page pointed its canonical at a URL that redirects back to it, which stops Google indexing it. Everything now uses `https://www.vizvest.cc` from `lib/site.ts`.
2. **Inherited canonical.** The root layout set `canonical: '/'`. `/articles`, `/dashboard` and `/privacy` didn't override it, so all three declared themselves duplicates of the home page. Every page now sets its own canonical through `pageMetadata()` in `lib/metadata.ts`.
3. **Hero hidden until JavaScript loaded.** The home `<h1>` was in a framer-motion `Reveal`, server-rendered at `opacity: 0`, which delayed Largest Contentful Paint. It now uses the CSS-only `t-rise-in` animation.
4. **Render-blocking CSS.** `experimental.inlineCss` inlines the stylesheet.

## What's in the code

| Area | Where |
|---|---|
| Canonical host and site identity | `lib/site.ts` (`NEXT_PUBLIC_SITE_URL` is no longer read) |
| Per-page metadata, canonical, Open Graph | `lib/metadata.ts` |
| Sitemaps (XML and text) with real `lastmod` dates | `lib/sitemap-entries.ts`, served by `app/sitemap.ts` and `app/sitemap.txt/route.ts` |
| Favicon and touch icon | `app/favicon.ico`, `app/icon.png`, `app/apple-icon.png` |
| robots.txt with search and AI crawlers named | `app/robots.ts` |
| llms.txt and llms-full.txt (full article text as Markdown, figures as images) | `app/llms.txt`, `app/llms-full.txt`, `lib/llms.ts` |
| Social share images | `app/opengraph-image.tsx`, `app/articles/[slug]/opengraph-image.tsx` |
| Structured data | Organization + WebSite (layout), WebApplication + FAQPage (home), BlogPosting + BreadcrumbList + FAQPage (articles), CollectionPage (articles index), AboutPage + Person (about) |
| Scheduled articles | `lib/articles.ts` `isLive()`: an article with a future `date` goes live on that day (pages revalidate hourly) |
| Internal links | "Guides" on the home page (export guide and portfolio tracker pinned, then the four newest: `getHomeGuides()` in `lib/articles.ts`), "Guides" column in the footer, "Keep reading" and "On this page" on every article |
| Entity links | `sameAs` on the Organization in `app/layout.tsx`. Add every new public Vizvest profile there |
| Security headers | `headers()` in `next.config.mjs`: nosniff, Referrer-Policy, X-Frame-Options, Permissions-Policy and a report-only Content-Security-Policy |
| E-E-A-T and legal | `/about` (first person: who makes Vizvest, why, privacy first, how the guides are written, independence from Trading 212), `/terms` (no advice, privacy first and what it means for the figures, no warranty, limitation of liability), footer line (not advice, not affiliated, terms link) |

When a static page changes in a way Google counts as significant (its main content, structured data or links), update its date constant in `lib/sitemap-entries.ts`. A `lastmod` that moves on every deploy teaches Google to ignore it.

## Content rules

- **No tax content.** The site does not write about tax: no rates, allowances, capital gains, reporting, or ISA tax treatment. Withholding tax may be mentioned only as data in the export. If tax comes up, use at most one line: "Vizvest doesn't cover tax. For anything tax-related, speak to a qualified tax adviser." Exception: transaction charges that appear on trades and in the export (UK stamp duty, French FTT, the PTM levy) may be stated with their rates and a help-centre source, as the fees guide does. They are costs, not tax advice. A guide may also say where Trading 212's documents are (annual statement, monthly statement, costs and charges statement) and what they contain, as the statements guide does, but never how to use them for tax (owner decision, 31 Dec 2026).
- Comparison pages that name competitors are allowed (owner decision, 31 Dec 2026): facts from the competitor's own site with the date checked and a link, where the competitor is better stated plainly, no ratings, no invented figures.
- Only claim features listed in the README and present in the code. Vizvest does not show unrealised P&L, market value, live prices or yield on cost.
- Check Trading 212 facts against helpcentre.trading212.com and link the source. Never invent statistics or quotes; label worked examples as examples.
- Answer the title's question in the first paragraph (AI assistants quote it), use question-style H2s, and add 4 to 6 FAQs in the frontmatter.
- British English, no em or en dashes as punctuation, plain Markdown (GFM tables are fine).
- Link freely between guides, including to a scheduled one: a link to an article that is not live yet renders as plain text and becomes a link on its publish day (`isPendingArticleLink()` in `lib/article-links.ts`). Write the sentence so it reads well either way.
- Only move an article's `lastModified` for a content change a reader would notice: it is also the visible "Updated" date, so a fresh date with nothing new is a false freshness signal. Adding a link is not one. (Google's sitemap guidance counts link changes as significant, so a static page's sitemap date may move for them; articles keep the stricter rule because the date is shown.)
- Guides are bylined "TRIP", linking to `/about`. That is a deliberate choice; keep the byline and the `/about` Person the same.
- **Humanizer before publishing.** Every guide goes through the `humanizer` skill (`.claude/skills/humanizer/`, vendored from blader/humanizer, MIT) before its `date` arrives, and again after any rewrite. Then run `seo-content` for the rules above. A phrasing pass alone does not move `lastModified`.

## Publishing schedule

| Date | Article |
|---|---|
| Live | Export guide, dividend tracker, portfolio tracker, fees explained, trading history, pie performance, profit and loss, currency |
| 5 Jan 2027 | Trading 212 rate of return explained |
| 12 Jan 2027 | Trading 212 statements |
| 19 Jan 2027 | Trading 212 CSV to Excel or Google Sheets |
| 26 Jan 2027 | Vizvest vs Sharesight |
| 2 Feb 2027 | Vizvest vs Snowball Analytics |
| 9 Feb 2027 | Vizvest vs Getquin |

One guide a week, on Tuesdays (owner decision, 31 Dec 2026). The IndexNow workflow runs at 01:00 UTC every Tuesday, an hour after a guide goes live.

To schedule an article, give it a future `date`. It stays hidden (404, not in sitemap, RSS or llms.txt) until 00:00 UTC that day, then appears within the hour.

## Search Console

- **Sitemap shows "Couldn't fetch".** Check `https://www.vizvest.cc/sitemap.xml` first: if it loads, the status is stale (Search Console keeps the result of its first attempt and does not retry). Remove the entry and submit `https://www.vizvest.cc/sitemap.xml?v=2`; a new address forces a new fetch of the same file. Confirm with URL inspection → Test live URL on the sitemap address.
- **"Page with redirect" for `http://vizvest.cc/` or `https://vizvest.cc/...`** is expected. Those addresses redirect to `www`, so they should not be indexed and their validation will always "fail". Do not re-validate.
- **Impressions on `vizvest.cc/...` URLs** move to the `www` versions as Google recrawls. No action needed.
- **Favicon.** `app/favicon.ico` (16, 32, 48), `app/icon.png` (480, a multiple of 48 as Google asks) and `app/apple-icon.png` (180). Regenerate all three from the same square source if the mark changes.
- **Titles and descriptions.** Keep titles to 60 characters and descriptions to 155, or Google cuts them. Lead with the phrase people search (Performance → Queries), not with the brand.
- **Sitemap still "Couldn't fetch" (12 Dec 2026).** The Domain property shows the www sitemap submitted 28 Nov, never read, 0 pages. The file is valid XML, returns 200 as `application/xml` and is served normally to a Googlebot user agent, so the fault is not in the site. Steps: URL inspection, paste `https://www.vizvest.cc/sitemap.xml`, Test live URL. If the live test passes, remove the entry and submit `https://www.vizvest.cc/sitemap.xml?v=2`. Google also finds the sitemap through the `Sitemap:` line in robots.txt, so check Indexing, Pages for indexed URLs rather than waiting on this status.
- **AI Overview impressions.** Filter the Generative AI report to the `www` URL, not the old apex URL, which stopped receiving impressions when the move to `www` completed.
- **Generative AI report, 15 Dec 2026 (last 3 months, web).** 10 clicks, 1,540 impressions, CTR 0.7%. Daily impressions were 2 to 24 until 29 Nov, then 20 to 88 from 30 Nov. By page: export guide 797 (657 on the old apex URL, 140 on `www`; the "fewer impressions, down 100%" card is the apex URL handing over to `www`, not a loss), fees 310, trading history 294, dividend tracker 93, portfolio tracker 31, home 21. Pie performance, profit and loss and currency (published 1, 8 and 15 Dec) had none yet. 62% of impressions were from the UK; desktop 65%, but mobile had the higher CTR (1.1% against 0.4%). The report has no queries, so for the zero-click steps in `seo-aeo` export Performance, Search results, Queries filtered to one page at a time. Next look: mid January 2027, when the three December guides have had a month.

- **Performance, 31 Dec 2026 (last 3 months, web).** 9,062 impressions, 33 clicks, CTR 0.36%. Impressions per day grew from about 37 in October to about 337 in late December; UK 64%, mobile 55%. Fees guide 2,661 impressions (position 11.4) but its head terms rank 25 to 48 ("trading 212 charges" 45, "spread fee" 25, "isa fees" 48); export guide 2,911 across apex and www URLs; trading history 1,424. Conversational queries such as "there is no history button" and "i am on the desktop" are Google AI Mode follow-ups that cite the export guide. Edits made on 31 Dec answer those queries in the fees, profit and loss, currency, export and dividend guides. Goal: about 3,000 impressions a day.

### Impressions log

Add a row from each monthly Search Console export (Performance, Search results, last 3 months).

| Export date | Impressions (3 months) | Clicks | CTR | Impressions per day, last week |
|---|---|---|---|---|
| 31 Dec 2026 | 9,062 | 33 | 0.36% | about 337 |

## Bing and IndexNow

Bing's index feeds ChatGPT search, Microsoft Copilot and DuckDuckGo, so being in Bing matters for AI answers as much as for Bing itself.

- **Bing Webmaster Tools (owner):** sign in at bing.com/webmasters, choose Import from Google Search Console, then submit `https://www.vizvest.cc/sitemap.xml`.
- **IndexNow:** the key file is `public/55bde4f07d6d9f265d3a4ceb90c9e09a.txt`. `npm run indexnow` posts every URL in `/sitemap.txt` to api.indexnow.org (Bing, Yandex, Seznam, Naver share submissions); pass URLs as arguments to submit only those. `.github/workflows/indexnow.yml` runs it every Tuesday at 01:00 UTC and on demand. It needs the key file deployed first. 200 or 202 means accepted.

## AI search (GEO)

Google says optimising for its AI features is ordinary SEO: crawlable server HTML, clear answers, accurate facts. Other assistants use their own crawlers. Audit method taken from the claude-seo `seo-geo` skill (github.com/AgriciDaniel/claude-seo; it has no separate AEO skill).

| Claim | Crawler that decides it | Allowed in robots.txt |
|---|---|---|
| Eligible for Google Search and AI Overviews | `Googlebot` | Yes |
| Citable in ChatGPT search | `OAI-SearchBot` | Yes |
| Citable in Claude's search | `Claude-SearchBot` | Yes |
| Citable in Perplexity | `PerplexityBot` | Yes |
| Model training (not search) | `GPTBot`, `ClaudeBot`, `Google-Extended`, `CCBot`, `Applebot-Extended` | Yes, by choice |

- **Server HTML.** Article text is in the HTML without JavaScript. The opening answer starts about 110 KB into a 500 KB page, after the inlined stylesheet. That is well inside what crawlers read, so `inlineCss` stays.
- **llms.txt** carries no weight with Google and no AI provider has confirmed using it. Keep it accurate; do not treat it as a lever.
- **FAQPage schema.** Google stopped showing FAQ rich results in May 2026. The existing markup is harmless; do not add more for that reason.
- **Never** add hidden text or instructions aimed at AI systems in pages, JSON-LD or llms.txt.

### Search visibility check

Run the same six searches every 30 days and log whether Vizvest is named or vizvest.cc is cited. These are web results standing in for AI citations, not assistant answers; a handful of searches is a snapshot, not a ranking, and different search tools give different results, so name the tool. Try the same questions in ChatGPT, Claude and Perplexity by hand for the real picture.

| Query | Type | 12 Dec 2026, built-in web search | 12 Dec 2026, Firecrawl web search |
|---|---|---|---|
| Vizvest Trading 212 | Brand | Not found | #1 (trading history guide) and #5 (`/articles`) |
| vizvest.cc review | Brand | Not found | Not in the top 10 (vest reviews) |
| trading 212 charges commission fx fee | Category | Not cited (help centre, Wise, forums) | Not cited (community, Reddit, YouTube, BrokerChooser) |
| trading 212 csv export | Category | Not cited (help centre, community, Sharesight, Snowball) | Not cited (help centre, Reddit, Chrome Web Store, comparison sites) |
| best free trading 212 portfolio tracker | Use case | Not cited (Sharesight, Tracker 212, community) | Not cited (Reddit, Openbook, Stock Unlock, Portseido) |
| how to track trading 212 dividends by month | Use case | Not cited (community, GitHub tools, Digrin) | #10 (dividend tracker guide) |

Next check: 11 Jan 2027. Both tools may be US-only, so UK results may differ. No snippet stated anything false about Vizvest.

The brand is findable by name but absent from the category searches people actually make. What changes that is off-site: answering questions in the Trading 212 community and on Reddit where Vizvest genuinely helps, a Product Hunt listing (a competitor has one), and listings on comparison sites. Add each profile to `sameAs`.

## Project SEO skills

`.claude/skills/` holds nine skills adapted from AgriciDaniel/claude-seo (MIT, licence in `.claude/skills/LICENSE-claude-seo.txt`) and tailored to this site: `seo-audit` (entry point, writes `docs/seo-audit.md`), `seo-technical`, `seo-sitemap`, `seo-schema`, `seo-content`, `seo-geo`, `seo-aeo` (built for this project; the source has no AEO skill), `seo-cluster` and `seo-agentic`. They fetch live pages with Firecrawl and follow the rules in this file. None of the source repo's scripts, paid-data sections or promotional text were carried over.

