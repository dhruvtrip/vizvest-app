import { ChevronDown } from '@/components/icons'
import type { ArticleHeading } from '@/lib/articles'

interface TableOfContentsProps {
  headings: ArticleHeading[]
}

/**
 * "On this page": every section of the article as a jump link. Closed by
 * default so the answer-first opening paragraph stays at the top of the page;
 * the links are in the HTML either way, for readers and for search engines.
 */
export function TableOfContents({ headings }: TableOfContentsProps) {
  if (headings.length < 3) return null

  return (
    <nav aria-label="On this page" className="mt-8">
      <details className="group rounded-2xl bg-muted px-5 py-1">
        <summary className="flex h-11 cursor-pointer list-none items-center justify-between gap-3 text-sm font-medium text-foreground [&::-webkit-details-marker]:hidden">
          On this page
          <ChevronDown
            size={16}
            strokeWidth={2}
            aria-hidden="true"
            className="text-muted-foreground motion-safe:transition-transform motion-safe:duration-150 motion-safe:ease-ui group-open:rotate-180"
          />
        </summary>
        <ol className="space-y-2 pb-4 pt-1 text-sm font-normal leading-6">
          {headings.map((heading) => (
            <li key={heading.id}>
              <a
                href={`#${heading.id}`}
                className="rounded-sm text-muted-foreground underline-offset-4 transition-colors duration-150 ease-ui hover:text-foreground hover:underline"
              >
                {heading.text}
              </a>
            </li>
          ))}
        </ol>
      </details>
    </nav>
  )
}
