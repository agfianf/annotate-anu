import type { ResultTab } from '@/lib/review-list'

/** Where a review is, or one of its lists of results. The lists and the image are not in the schema of the route, which lets them through. */
export const reviewSearch = (sessionId: string, more: { show?: ResultTab; image?: string } = {}): { sessionId: string } => ({ sessionId, ...more })
