/**
 * Orders text by code unit, the same in every locale and browser. Used for
 * tie-breaks, so a result never depends on where the dashboard is opened.
 */
export function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}
