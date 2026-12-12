import { isValidElement, type ReactNode } from 'react'

/**
 * Anchor id for a heading, shared by the article table of contents and the
 * rendered h2 so the links always land. "How much is the FX fee?" becomes
 * "how-much-is-the-fx-fee". No Node APIs here: MDX components import it.
 */
export function headingId(text: string): string {
  return text
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

/** The text inside rendered heading children (strings, code, links, emphasis). */
export function nodeText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(nodeText).join('')
  if (isValidElement<{ children?: ReactNode }>(node)) return nodeText(node.props.children)
  return ''
}
