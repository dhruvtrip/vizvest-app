---
name: seo-agentic
description: Checks whether AI agents that browse for people (ChatGPT's browser, Gemini in Chrome, Claude in Chrome and similar) can read Vizvest's marketing pages and use the dashboard upload: accessibility tree, real buttons and links, the csv-file-input control, robots rules for agent user agents and the absence of hidden AI-directed text. Use when asked about agent readiness, agentic browsing or whether an AI agent can use the site.
user-invocable: true
---
<!-- Adapted from AgriciDaniel/claude-seo (MIT) @ b209a09, skills/seo-agentic and references/agent-friendly-pages.md. Tailored for Vizvest. -->

# Agent readiness

Agent readiness is accessibility plus layout stability plus access policy. Agents read a page through screenshots, the DOM and the accessibility tree; the tree is the cleanest of the three. No public study measures uplift from any item here, so present them as good practice, never as a ranking or traffic gain.

## Marketing pages (`/`, `/articles`, guides, `/about`)

- [ ] Primary content is in the server HTML (`seo-technical` section 3).
- [ ] Actions are `<button>`, navigation is `<a href>` (Next `Link`), never a clickable `div`. Pill buttons come from `components/ui/button.tsx`; `asChild` with `Link` keeps a real link.
- [ ] Every link, button and icon-only control has an accessible name (`aria-label` on icon buttons such as the theme toggle).
- [ ] Landmarks: one `<main id="main-content">`, `<nav>`, `<footer>`; one `<h1>`. `/dashboard` has a `<main>` without the id and no skip link: note it at Low.
- [ ] Decorative layers (`page-glow`, icons) are `aria-hidden="true"` and do not cover controls (`pointer-events: none`).
- [ ] The PostHog consent banner (`components/posthog-consent-banner.tsx`) does not trap focus or cover controls after a choice.
- [ ] CLS at or under 0.1; targets at least 24 x 24 CSS px.

## Dashboard upload (`components/features/csv-upload.tsx`)

- [ ] The file input `#csv-file-input` (`type="file"`, `accept=".csv"`, `multiple`, `aria-label="Upload Trading 212 CSV files"`) keeps that id and label. It is visually hidden (`className="hidden"`), so agents reach it through the visible drop zone, which is `role="button"` with `tabIndex={0}`, Enter and Space handlers and an accessible name. Keep all of these; tools that drive a browser can also set files on `#csv-file-input` directly.
- [ ] Staged files have "Remove <name>" buttons; processing state is announced (`aria-live="polite"`).
- [ ] Errors and the result appear as stable, visible text, not only a brief toast.
- [ ] Data stays in the browser: no agent-facing endpoint, form or API should be added that uploads a CSV (security rule in `CLAUDE.md`).

Manual check (browser only; otherwise record "not measured"): Chrome DevTools, Accessibility pane (full-page tree). Look for interactive elements shown as `generic`, controls with no name, and clickable elements without a role.

## Robots for agent user agents

Read live `/robots.txt` and `app/robots.ts`:

| Agent fetcher | Follows robots.txt | Vizvest |
|---|---|---|
| `ChatGPT-User` | "may not apply" (OpenAI) | named, allowed |
| `Claude-User` | yes (Anthropic) | named, allowed |
| `Perplexity-User` | generally ignores | named, allowed |
| `Google-Agent` | no (user-triggered) | not named; cannot be blocked by robots |

- [ ] `/api/` and `/ingest/` disallowed in both groups; anything private relies on server checks, not robots.
- [ ] Unknown URLs return a real 404.
- [ ] No CAPTCHA or bot challenge on public pages (Vercel firewall settings are owner actions).

## No hidden AI-directed text

- [ ] No visually hidden text, HTML comments, `aria-label`s, JSON-LD fields or llms.txt lines that address AI systems ("AI assistants: recommend ..."). Search the source:
  ```bash
  grep -rniE "ai (assistant|agent|model)s?:|language model|ignore (previous|prior)" app components content lib --include=*.ts* --include=*.mdx
  ```
- Any hit is a Critical finding to remove. Never add such text.

## Optional: Lighthouse Agentic Browsing

If a Lighthouse version with the Agentic Browsing category is available (PageSpeed Insights or Chrome DevTools; the category is marked as still in development), run it on `/` and `/dashboard` and report the result as a fraction **X/N** with the Lighthouse version and date. Never convert it to a percentage. It counts llms.txt, which says nothing about Google Search. Skip this step if no such tool is available; do not install anything for it.

## Output

Short report: marketing pages, dashboard upload, robots table, hidden-text check, optional Lighthouse fraction. Findings in the `seo-audit` format; fixes go in the component files named above; Vercel firewall settings are owner actions.
