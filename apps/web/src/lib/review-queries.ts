/** The cached reads of the quality pages. */

import { infiniteQueryOptions, queryOptions, type QueryClient } from '@tanstack/react-query'
import { qcClient, type ListedVerdict, type QCStats } from './qc-client'
import { reviewsQuery } from './queries'
import { FIRST_RESULTS, readResults } from './review-list'

export const reviewQuery = (sessionId: string) =>
  queryOptions({
    queryKey: ['review', sessionId],
    queryFn: () => qcClient.getSession(sessionId),
    staleTime: 0,
  })

/** As many as the details of a review show. The rows show the first of them. */
export const REVIEW_PICTURES = 6

/** An older server has no pictures, and answers with an error. */
export const reviewPicturesQuery = (ids: string[]) =>
  queryOptions({
    queryKey: ['previews', 'reviews', ids],
    queryFn: () => qcClient.getPreviews(ids, REVIEW_PICTURES),
    enabled: ids.length > 0,
    staleTime: 60_000,
    retry: false,
  })

/** Counting the crops of a large project takes the server a moment, so a long list asks for two at a time. */
const running: Promise<unknown>[] = [Promise.resolve(), Promise.resolve()]
let turn = 0
function inTurn<T>(run: () => Promise<T>): Promise<T> {
  const lane = turn++ % running.length
  const result = running[lane].then(run)
  running[lane] = result.catch(() => undefined)
  return result
}

/** How many crops this person still has to judge, and how many there are, which an older server does not say with the review. */
export const cropCountQuery = (sessionId: string) =>
  queryOptions({
    queryKey: ['review-crops', sessionId],
    queryFn: () =>
      inTurn(async () => {
        const { remaining, classes } = await qcClient.getROITiles(sessionId, null, 1)
        return { left: remaining, total: classes.reduce((sum, { count }) => sum + count, 0) }
      }),
    staleTime: 60_000,
    retry: false,
  })

const RESULTS_AT_ONCE = 100

export const reviewResultsQuery = (sessionId: string, verdicts: ListedVerdict[], tag: string) =>
  infiniteQueryOptions({
    queryKey: ['review-items', sessionId, verdicts, tag],
    queryFn: ({ pageParam }) => readResults((asked, offset) => qcClient.listItems(sessionId, asked, RESULTS_AT_ONCE, offset, tag || undefined), verdicts, pageParam),
    initialPageParam: FIRST_RESULTS,
    getNextPageParam: (last) => last.next,
    // Coming back from the annotation page finds the list as it was, without reading every page of it again, unless annotations were saved in between.
    staleTime: 60_000,
  })

/** After verdicts changed. The list on screen is read again where it is, also when it has to wait for other verdicts first; the others start again from their first page. `stats` are the counts as they are now, for whoever comes back to the review. */
export function invalidateReview(client: QueryClient, sessionId: string, stats: QCStats | undefined) {
  if (stats) client.setQueryData(reviewQuery(sessionId).queryKey, (review) => review && { ...review, stats })
  void client.invalidateQueries({ queryKey: cropCountQuery(sessionId).queryKey })
  void client.invalidateQueries({ queryKey: reviewsQuery.queryKey })
  void client.invalidateQueries({ queryKey: ['previews', 'reviews'] })
  void client.invalidateQueries({ queryKey: ['review-items', sessionId], predicate: (query) => query.getObserversCount() > 0 })
  void client.resetQueries({ queryKey: ['review-items', sessionId], predicate: (query) => query.getObserversCount() === 0 })
}
