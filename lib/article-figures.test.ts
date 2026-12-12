import fs from 'fs'
import path from 'path'
import { describe, expect, it } from 'vitest'
import { articleToMarkdown } from './llms'

const ARTICLES = path.join(process.cwd(), 'content', 'articles')
const figures = fs
  .readdirSync(ARTICLES)
  .filter((f) => f.endsWith('.mdx'))
  .flatMap((file) =>
    [...fs.readFileSync(path.join(ARTICLES, file), 'utf-8').matchAll(/<Figure\b[^>]*\/>/g)].map((m) => ({ file, tag: m[0] }))
  )
const attr = (tag: string, name: string) => new RegExp(`${name}="([^"]*)"`).exec(tag)?.[1]

describe('article figures', () => {
  it('exist', () => {
    expect(figures.length).toBeGreaterThan(0)
  })

  it.each(figures)('$file: file exists, has alt text, size and an example-data caption', ({ tag }) => {
    const src = attr(tag, 'src')!
    expect(fs.existsSync(path.join(process.cwd(), 'public', src))).toBe(true)
    expect(attr(tag, 'alt')!.length).toBeGreaterThan(20)
    // Strings, not {expressions}: next-mdx-remote strips JavaScript expressions.
    expect(tag).toMatch(/width="\d+"/)
    expect(tag).toMatch(/height="\d+"/)
    // Dashboard screenshots are made from a made-up export and must say so.
    if (src.includes('/dashboard-')) expect(attr(tag, 'caption')).toMatch(/^Example data/)
  })
})

describe('articleToMarkdown', () => {
  const live = new Set(['trading-212-fees-explained'])

  it('turns a figure into a Markdown image with its caption', () => {
    const md = articleToMarkdown('<Figure src="/assets/guides/x.webp" alt="A chart" caption="Example data: a chart." width="10" height="5" />', live)
    expect(md).toBe('![A chart](https://www.vizvest.cc/assets/guides/x.webp)\n\n*Example data: a chart.*')
  })

  it('makes site links absolute and unlinks articles that are not live', () => {
    const md = articleToMarkdown('See [fees](/articles/trading-212-fees-explained), [currency](/articles/trading-212-currency-impact-on-returns) and [the dashboard](/dashboard).', live)
    expect(md).toBe('See [fees](https://www.vizvest.cc/articles/trading-212-fees-explained), currency and [the dashboard](https://www.vizvest.cc/dashboard).')
  })
})
