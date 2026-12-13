import fs from 'fs'
import path from 'path'
import matter from 'gray-matter'
import readingTime from 'reading-time'
import type { ArticleMeta } from '@/types/article'
import { headingId } from '@/lib/heading-id'

const ARTICLES_DIR = path.join(process.cwd(), 'content', 'articles')

function getSlugFromFilename(filename: string): string {
  return filename.replace(/\.mdx$/, '')
}

/**
 * An article is live once it is marked published and its date has arrived.
 * A future `date` schedules it: pages that list articles revalidate hourly,
 * so it appears on the site, the sitemap, RSS and llms.txt on that day
 * without a redeploy.
 */
export function isLive(frontmatter: Record<string, unknown>, now: Date = new Date()): boolean {
  if (frontmatter.published !== true) return false
  const date = frontmatter.date
  if (typeof date !== 'string') return false
  const publishAt = new Date(`${date}T00:00:00Z`)
  if (Number.isNaN(publishAt.getTime())) return false
  return publishAt.getTime() <= now.getTime()
}

function toMeta(slug: string, data: Record<string, unknown>, content: string): ArticleMeta {
  return {
    slug,
    title: data.title as string,
    description: data.description as string,
    date: data.date as string,
    lastModified: data.lastModified as string | undefined,
    author: data.author as string | undefined,
    tags: (data.tags as string[]) ?? [],
    image: data.image as string | undefined,
    published: true,
    faqs: data.faqs as ArticleMeta['faqs'],
    readingTime: readingTime(content).text,
  }
}

function readArticle(slug: string): { data: Record<string, unknown>; content: string } | null {
  const filepath = path.join(ARTICLES_DIR, `${slug}.mdx`)
  if (!fs.existsSync(filepath)) return null
  const { data, content } = matter(fs.readFileSync(filepath, 'utf-8'))
  return { data: data as Record<string, unknown>, content }
}

function listSlugs(): string[] {
  if (!fs.existsSync(ARTICLES_DIR)) return []
  return fs
    .readdirSync(ARTICLES_DIR)
    .filter((f) => f.endsWith('.mdx'))
    .map(getSlugFromFilename)
}

/** Live articles, newest first. */
export function getArticles(now: Date = new Date()): ArticleMeta[] {
  const articles: ArticleMeta[] = []

  for (const slug of listSlugs()) {
    const article = readArticle(slug)
    if (!article || !isLive(article.data, now)) continue
    articles.push(toMeta(slug, article.data, article.content))
  }

  return articles.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
}

export function getArticleBySlug(
  slug: string,
  now: Date = new Date()
): { meta: ArticleMeta; content: string } | null {
  const article = readArticle(slug)
  if (!article || !isLive(article.data, now)) return null
  return { meta: toMeta(slug, article.data, article.content), content: article.content }
}

export function getAllSlugs(now: Date = new Date()): string[] {
  return getArticles(now).map((a) => a.slug)
}

// The guides people search for most. Pinned to the front of the home page so
// newer articles never push them off it.
const HOME_PINNED = ['how-to-export-trading-212-data', 'trading-212-portfolio-tracker']

/** Home page guides: the pinned guides first, then the newest of the rest. */
export function getHomeGuides(limit = 6, now: Date = new Date()): ArticleMeta[] {
  const articles = getArticles(now)
  const pinned = HOME_PINNED.map((slug) => articles.find((a) => a.slug === slug)).filter(
    (a): a is ArticleMeta => a !== undefined
  )
  const rest = articles.filter((a) => !HOME_PINNED.includes(a.slug))
  return [...pinned, ...rest].slice(0, limit)
}

export interface ArticleHeading {
  id: string
  text: string
}

/** Plain text of a Markdown heading: links, emphasis and code marks removed. */
function headingText(markdown: string): string {
  return markdown
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_`]/g, '')
    .trim()
}

/** The article's sections (its h2s, and h1s, which render as h2s), in order. Code blocks are skipped. */
export function getHeadings(content: string): ArticleHeading[] {
  const headings: ArticleHeading[] = []
  let inFence = false
  for (const line of content.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence
      continue
    }
    if (inFence) continue
    const match = /^#{1,2}\s+(.+?)\s*#*\s*$/.exec(line)
    if (!match) continue
    const text = headingText(match[1])
    headings.push({ id: headingId(text), text })
  }
  return headings
}

/** Up to `limit` other live articles, preferring ones that share tags. */
export function getRelatedArticles(slug: string, limit = 3, now: Date = new Date()): ArticleMeta[] {
  const articles = getArticles(now)
  const current = articles.find((a) => a.slug === slug)
  const generic = new Set(['trading-212'])
  const tags = new Set((current?.tags ?? []).filter((t) => !generic.has(t)))

  return articles
    .filter((a) => a.slug !== slug)
    .map((a, index) => ({ a, index, shared: a.tags.filter((t) => tags.has(t)).length }))
    .sort((x, y) => y.shared - x.shared || x.index - y.index)
    .slice(0, limit)
    .map(({ a }) => a)
}

/** Most recent date any live article was published or updated. */
export function getLatestArticleDate(now: Date = new Date()): Date | undefined {
  const times = getArticles(now).map((a) => new Date(a.lastModified ?? a.date).getTime())
  return times.length > 0 ? new Date(Math.max(...times)) : undefined
}

/**
 * Whether the article page must render the frontmatter FAQs itself. FAQPage
 * markup has to match questions the reader can see, so when the body has no
 * "Frequently asked questions" section of its own, the page shows them.
 */
export function needsRenderedFaqs(content: string, faqs: ArticleMeta['faqs']): boolean {
  if (!faqs || faqs.length === 0) return false
  return !/^#{1,2}\s+Frequently asked questions\s*$/im.test(content)
}

