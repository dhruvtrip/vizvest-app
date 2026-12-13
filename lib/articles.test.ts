import { describe, expect, it } from 'vitest'
import { getArticleBySlug, getArticles, getHeadings, getHomeGuides, isLive, needsRenderedFaqs } from './articles'

describe('isLive', () => {
  const now = new Date('2026-11-17T12:00:00Z')

  it('shows a published article dated today or earlier', () => {
    expect(isLive({ published: true, date: '2026-11-17' }, now)).toBe(true)
    expect(isLive({ published: true, date: '2026-04-04' }, now)).toBe(true)
  })

  it('holds back a published article dated in the future', () => {
    expect(isLive({ published: true, date: '2026-11-18' }, now)).toBe(false)
  })

  it('goes live at midnight UTC on its date', () => {
    expect(isLive({ published: true, date: '2026-11-18' }, new Date('2026-11-17T23:59:59Z'))).toBe(false)
    expect(isLive({ published: true, date: '2026-11-18' }, new Date('2026-11-18T00:00:00Z'))).toBe(true)
  })

  it('hides drafts and articles without a valid date', () => {
    expect(isLive({ published: false, date: '2026-01-01' }, now)).toBe(false)
    expect(isLive({ published: true }, now)).toBe(false)
    expect(isLive({ published: true, date: 'soon' }, now)).toBe(false)
  })
})

describe('getArticles', () => {
  it('only returns articles that are live on the given date', () => {
    const early = getArticles(new Date('2000-01-01T00:00:00Z'))
    const late = getArticles(new Date('2100-01-01T00:00:00Z'))
    expect(early).toHaveLength(0)
    expect(late.length).toBeGreaterThan(0)
  })

  it('sorts newest first', () => {
    const dates = getArticles(new Date('2100-01-01T00:00:00Z')).map((a) => new Date(a.date).getTime())
    expect(dates).toEqual([...dates].sort((a, b) => b - a))
  })
})

describe('getHomeGuides', () => {
  const late = new Date('2100-01-01T00:00:00Z')

  it('puts the export guide and the portfolio tracker first, then the newest', () => {
    const slugs = getHomeGuides(6, late).map((a) => a.slug)
    expect(slugs.slice(0, 2)).toEqual(['how-to-export-trading-212-data', 'trading-212-portfolio-tracker'])
    const rest = getArticles(late)
      .filter((a) => !slugs.slice(0, 2).includes(a.slug))
      .slice(0, 4)
      .map((a) => a.slug)
    expect(slugs.slice(2)).toEqual(rest)
    expect(new Set(slugs).size).toBe(slugs.length)
  })

  it('never lists an article that is not live yet', () => {
    const now = new Date('2026-12-12T12:00:00Z')
    const live = new Set(getArticles(now).map((a) => a.slug))
    for (const guide of getHomeGuides(6, now)) expect(live.has(guide.slug)).toBe(true)
  })
})

describe('getHeadings', () => {
  it('lists h2s with ids, skipping code blocks and stripping Markdown', () => {
    const content = [
      'Intro',
      '## How much is the **FX fee**?',
      '```',
      '## not a heading',
      '```',
      '## Fees & [charges](/x)',
      '### Not a section',
    ].join('\n')
    expect(getHeadings(content)).toEqual([
      { id: 'how-much-is-the-fx-fee', text: 'How much is the FX fee?' },
      { id: 'fees-and-charges', text: 'Fees & charges' },
    ])
  })

  it('gives every live article unique, non-empty section ids', () => {
    for (const article of getArticles(new Date('2100-01-01T00:00:00Z'))) {
      const result = getArticleBySlug(article.slug, new Date('2100-01-01T00:00:00Z'))
      const ids = getHeadings(result!.content).map((h) => h.id)
      expect(ids.length, article.slug).toBeGreaterThan(2)
      expect(ids.every(Boolean), article.slug).toBe(true)
      expect(new Set(ids).size, article.slug).toBe(ids.length)
    }
  })
})

describe('needsRenderedFaqs', () => {
  const faqs = [{ question: 'Q?', answer: 'A.' }]

  it('renders frontmatter FAQs when the body has no FAQ section', () => {
    expect(needsRenderedFaqs('## Summary\n\nText', faqs)).toBe(true)
  })

  it('leaves them to the body when it has its own section, and skips articles without FAQs', () => {
    expect(needsRenderedFaqs('## Frequently asked questions\n\n### Q?', faqs)).toBe(false)
    expect(needsRenderedFaqs('## Summary', undefined)).toBe(false)
  })

  it('makes every frontmatter question visible on every live article', () => {
    for (const article of getArticles(new Date('2100-01-01T00:00:00Z'))) {
      const { content, meta } = getArticleBySlug(article.slug, new Date('2100-01-01T00:00:00Z'))!
      if (needsRenderedFaqs(content, meta.faqs)) continue
      for (const faq of meta.faqs ?? []) expect(content, `${article.slug}: ${faq.question}`).toContain(faq.question)
    }
  })
})

describe('FAQ count', () => {
  it('gives every article 4 to 6 FAQs (playbook rule)', () => {
    for (const article of getArticles(new Date('2100-01-01T00:00:00Z'))) {
      const count = article.faqs?.length ?? 0
      expect(count, article.slug).toBeGreaterThanOrEqual(4)
      expect(count, article.slug).toBeLessThanOrEqual(6)
    }
  })
})
