/**
 * Internal links to articles that are not live yet. An article with a future
 * `date` 404s until that day, so a link to it renders as plain text until
 * then and becomes a link on its publish date (article pages revalidate
 * hourly). No Node APIs here: MDX components import it.
 */
const ARTICLE_LINK = /^\/articles\/([a-z0-9-]+)\/?(?:[?#].*)?$/

/** The article slug an internal href points at, or undefined for any other link. */
export function articleSlugFromHref(href: string | undefined): string | undefined {
  if (!href) return undefined
  return ARTICLE_LINK.exec(href)?.[1]
}

/** True when the href points at an article that is not in the live set. */
export function isPendingArticleLink(href: string | undefined, liveSlugs: ReadonlySet<string> | undefined): boolean {
  if (!liveSlugs) return false
  const slug = articleSlugFromHref(href)
  return slug !== undefined && !liveSlugs.has(slug)
}
