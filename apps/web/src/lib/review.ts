/** The verdict of a review on images of Explore: what it is called, and how many go together. */

import type { ReviewState, ReviewVerdict } from './data-management-client'

export const REVIEW_WORDS: Record<ReviewState, string> = { needs_fix: 'Needs a fix', good: 'Good', unreviewed: 'Not reviewed' }
/** In the order in which they matter. */
export const REVIEW_STATES = Object.keys(REVIEW_WORDS) as ReviewState[]

/** The most ids that one request takes. */
const MOST_IDS = 500

export const inRequests = (ids: readonly string[]): string[][] =>
  Array.from({ length: Math.ceil(ids.length / MOST_IDS) }, (_, index) => ids.slice(index * MOST_IDS, (index + 1) * MOST_IDS))

export type Verdicts = ReadonlyMap<string, ReviewVerdict | null>

/** What a sweep changed: the images that are marked now and were not, and the ones whose mark was taken away. Only the marks before and after it count, because an image that came meanwhile may have a verdict that the sweep never touched. */
export function sweptVerdicts(before: ReadonlySet<string>, now: ReadonlySet<string>): Map<string, ReviewVerdict | null> {
  const verdicts = new Map<string, ReviewVerdict | null>()
  for (const id of now) if (!before.has(id)) verdicts.set(id, 'needs_fix')
  for (const id of before) if (!now.has(id)) verdicts.set(id, null)
  return verdicts
}
