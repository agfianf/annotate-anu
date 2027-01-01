/** The verdict of a review on images of Explore: what it is called, and how it is written into the pages that are loaded already. */

import type { InfiniteData } from '@tanstack/react-query'
import type { ExploreResponse, ReviewState, ReviewVerdict, SharedImage } from './data-management-client'

export const REVIEW_WORDS: Record<ReviewState, string> = { needs_fix: 'Needs a fix', good: 'Good', unreviewed: 'Not reviewed' }
/** In the order in which they matter. */
export const REVIEW_STATES = Object.keys(REVIEW_WORDS) as ReviewState[]

/** The most ids that one request takes. */
const MOST_IDS = 500

export const inRequests = (ids: readonly string[]): string[][] =>
  Array.from({ length: Math.ceil(ids.length / MOST_IDS) }, (_, index) => ids.slice(index * MOST_IDS, (index + 1) * MOST_IDS))

export type Verdicts = ReadonlyMap<string, ReviewVerdict | null>

const isNews = (verdicts: Verdicts, { id, review_state = null }: SharedImage) => verdicts.has(id) && verdicts.get(id) !== review_state

/** The loaded pages with these verdicts. Whatever stays the same keeps its object, so that only the changed images are drawn again. */
export function withVerdicts(data: InfiniteData<ExploreResponse> | undefined, verdicts: Verdicts): InfiniteData<ExploreResponse> | undefined {
  if (!data?.pages.some(({ images }) => images.some((image) => isNews(verdicts, image)))) return data
  return {
    ...data,
    pages: data.pages.map((page) =>
      page.images.some((image) => isNews(verdicts, image))
        ? { ...page, images: page.images.map((image) => (isNews(verdicts, image) ? { ...image, review_state: verdicts.get(image.id)!, reviewed_by_name: null } : image)) }
        : page
    ),
  }
}

/** What a sweep changed: the images that are marked now and were not, and the ones whose mark was taken away. Only the marks before and after it count, because an image that came meanwhile may have a verdict that the sweep never touched. */
export function sweptVerdicts(before: ReadonlySet<string>, now: ReadonlySet<string>): Map<string, ReviewVerdict | null> {
  const verdicts = new Map<string, ReviewVerdict | null>()
  for (const id of now) if (!before.has(id)) verdicts.set(id, 'needs_fix')
  for (const id of before) if (!now.has(id)) verdicts.set(id, null)
  return verdicts
}

/** The counts after these verdicts, until the server has counted again. */
export function withCounts(counts: Record<ReviewState, number>, images: readonly SharedImage[], verdicts: Verdicts): Record<ReviewState, number> {
  const next = { ...counts }
  for (const image of images) {
    if (!isNews(verdicts, image)) continue
    next[image.review_state ?? 'unreviewed']--
    next[verdicts.get(image.id) ?? 'unreviewed']++
  }
  return next
}
