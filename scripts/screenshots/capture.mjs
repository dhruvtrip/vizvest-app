// Captures the example screenshots used in the guides, from a running build.
//
//   VIZVEST_WRITE_EXAMPLE=1 npx vitest run scripts/screenshots/example-export.test.ts
//   RESEND_API_KEY=re_dummy_local npm run build && npx next start -p 3123 &
//   node scripts/screenshots/capture.mjs [http://localhost:3123]
//   python3 scripts/screenshots/to-webp.py   (PNG in out/ to WebP in public/assets/guides/)
//
// Every figure comes from scripts/screenshots/example-export.csv, a made-up
// export. Captions in the guides must say "Example data".
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

// Playwright may be installed globally rather than in this project, which ESM
// import does not search; require does.
const { chromium } = createRequire(import.meta.url)('playwright')

const here = path.dirname(fileURLToPath(import.meta.url))
const base = process.argv[2] ?? 'http://localhost:3123'
const csvPath = path.join(here, 'example-export.csv')
const outDir = process.env.VIZVEST_SHOTS_DIR ?? path.join(here, 'out')

// Regions in CSS pixels at a 1280px-wide viewport, right of the sidebar.
// Re-measure them if the dashboard layout changes.
const shots = [
  { view: 'Portfolio', file: 'dashboard-portfolio-overview', clip: { x: 260, y: 90, width: 1000, height: 840 } },
  { view: 'Portfolio', file: 'dashboard-fees-and-taxes', clip: { x: 260, y: 196, width: 1000, height: 286 } },
  { view: 'Trading activity', file: 'dashboard-trading-activity', clip: { x: 260, y: 90, width: 1000, height: 710 } },
  { view: 'Dividends', file: 'dashboard-dividends', clip: { x: 260, y: 90, width: 1000, height: 780 } },
]

/** Scrolls to the bottom and back so scroll-triggered sections render. */
async function revealAll(page) {
  const height = await page.evaluate(() => document.body.scrollHeight)
  for (let y = 0; y < height; y += 400) {
    await page.evaluate((top) => window.scrollTo(0, top), y)
    await page.waitForTimeout(120)
  }
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.waitForTimeout(800)
}

/** A fresh page with the example export loaded, so each view starts from a clean state. */
async function loadedPage(browser) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 2, colorScheme: 'light' })
  await page.goto(`${base}/dashboard`, { waitUntil: 'networkidle' })
  // Decline analytics so the consent banner does not cover the dashboard.
  const decline = page.getByRole('button', { name: 'Decline' })
  if (await decline.isVisible().catch(() => false)) await decline.click()
  await page.setInputFiles('#csv-file-input', csvPath)
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.waitForTimeout(3000)
  return page
}

const browser = await chromium.launch()
for (const view of [...new Set(shots.map((shot) => shot.view))]) {
  const page = await loadedPage(browser)
  await page.getByRole('button', { name: view, exact: true }).first().click()
  await page.waitForTimeout(1500)
  await revealAll(page)
  for (const shot of shots.filter((s) => s.view === view)) {
    await page.screenshot({ path: path.join(outDir, `${shot.file}.png`), clip: shot.clip, fullPage: true })
    console.log('captured', shot.file)
  }
  await page.close()
}
await browser.close()
