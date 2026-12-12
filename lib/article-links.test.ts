import { describe, expect, it } from 'vitest'
import { getArticles } from './articles'
import { articleSlugFromHref, isPendingArticleLink } from './article-links'

describe('article links', () => {
  it('reads the slug from internal article links only', () => {
    expect(articleSlugFromHref('/articles/trading-212-fees-explained')).toBe('trading-212-fees-explained')
    expect(articleSlugFromHref('/articles/trading-212-fees-explained#faqs')).toBe('trading-212-fees-explained')
    expect(articleSlugFromHref('/articles')).toBeUndefined()
    expect(articleSlugFromHref('/dashboard')).toBeUndefined()
    expect(articleSlugFromHref('https://helpcentre.trading212.com/hc/en-us/articles/1')).toBeUndefined()
  })

  it('holds back a link to the currency guide until its publish date', () => {
    const slug = '/articles/trading-212-currency-impact-on-returns'
    const before = new Set(getArticles(new Date('2026-12-14T23:59:59Z')).map((a) => a.slug))
    const on = new Set(getArticles(new Date('2026-12-15T00:00:00Z')).map((a) => a.slug))
    expect(isPendingArticleLink(slug, before)).toBe(true)
    expect(isPendingArticleLink(slug, on)).toBe(false)
  })

  it('never holds back live articles or other links', () => {
    const live = new Set(getArticles(new Date('2026-12-12T12:00:00Z')).map((a) => a.slug))
    expect(isPendingArticleLink('/articles/trading-212-fees-explained', live)).toBe(false)
    expect(isPendingArticleLink('/dashboard', live)).toBe(false)
    expect(isPendingArticleLink('/articles/anything', undefined)).toBe(false)
  })
})
