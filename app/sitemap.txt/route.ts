import { sitemapText } from '@/lib/sitemap-entries'

// Same hourly refresh as /sitemap.xml, so scheduled articles appear on their day.
export const revalidate = 3600

/**
 * A plain-text twin of /sitemap.xml. Search Console has failed to read the XML
 * sitemap of many Vercel-hosted sites since May 2026 even though it is valid
 * and returns 200; a text sitemap has been read in some of those cases. Both
 * are listed in robots.txt.
 */
export function GET(): Response {
  return new Response(sitemapText(), {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  })
}
