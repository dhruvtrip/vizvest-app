import { describe, expect, it } from 'vitest'
import { getArticles } from './articles'
import { getSitemapEntries, sitemapText } from './sitemap-entries'

describe('sitemaps', () => {
  const now = new Date('2026-12-12T12:00:00Z')

  it('lists the same URLs in the XML and text sitemaps, all on the canonical host', () => {
    const xmlUrls = getSitemapEntries(now).map((e) => e.url)
    const textUrls = sitemapText(now).trim().split('\n')
    expect(textUrls).toEqual(xmlUrls)
    expect(new Set(textUrls).size).toBe(textUrls.length)
    for (const url of textUrls) expect(url.startsWith('https://www.vizvest.cc/')).toBe(true)
  })

  it('lists every live article and no scheduled one', () => {
    const urls = new Set(getSitemapEntries(now).map((e) => e.url))
    for (const a of getArticles(now)) expect(urls.has(`https://www.vizvest.cc/articles/${a.slug}`)).toBe(true)
    const future = getArticles(new Date('2100-01-01T00:00:00Z')).filter(
      (a) => !getArticles(now).some((live) => live.slug === a.slug)
    )
    for (const a of future) expect(urls.has(`https://www.vizvest.cc/articles/${a.slug}`)).toBe(false)
  })

  it('adds a scheduled article on its publish date', () => {
    const before = sitemapText(new Date('2026-12-14T23:59:59Z'))
    const after = sitemapText(new Date('2026-12-15T00:00:00Z'))
    const slug = 'trading-212-currency-impact-on-returns'
    expect(before).not.toContain(slug)
    expect(after).toContain(slug)
  })
})
