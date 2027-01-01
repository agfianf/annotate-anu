/** So that one image among ten thousand still leaves a mark. */
const LEAST = 0.01

/** How much of `of` a count is, from 0 to 1. Null while one of them is not known, and when there is nothing to have a share of. */
export function shareOf(count: number | undefined, of: number | undefined): number | null {
  if (count === undefined || !of) return null
  return count > 0 ? Math.min(Math.max(count / of, LEAST), 1) : 0
}

/** The same in words, for a title. */
export function shareWords(count: number | undefined, of: number | undefined): string | undefined {
  if (count === undefined || !of) return undefined
  const percent = (count / of) * 100
  return `${count.toLocaleString()} of ${of.toLocaleString()} ${of === 1 ? 'image' : 'images'}${count > 0 ? ` (${percent < 1 ? 'less than 1' : Math.min(Math.round(percent), 100)}%)` : ''}`
}
