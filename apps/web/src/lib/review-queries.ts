/** The cached reads of the quality pages. */

import { infiniteQueryOptions, queryOptions, type QueryClient } from '@tanstack/react-query'
import { qcClient, type ListedVerdict } from './qc-client'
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

/** How many crops a review of crops has, for an older server that does not say it with the review. */
export const cropCountQuery = (sessionId: string) =>
  queryOptions({
    queryKey: ['review-crops', sessionId],
    queryFn: () => inTurn(async () => (await qcClient.getROITiles(sessionId, null, 1)).classes.reduce((sum, { count }) => sum + count, 0)),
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
    // Coming back from the annotation page finds the list as it was, without reading every page of it again.
    staleTime: 60_000,
  })

/** After verdicts changed. The list on screen is read again where it is, the others start again from their first page. */
export function invalidateReview(client: QueryClient, sessionId: string) {
  void client.invalidateQueries({ queryKey: reviewsQuery.queryKey })
  void client.invalidateQueries({ queryKey: ['previews', 'reviews'] })
  void client.invalidateQueries({ queryKey: ['review-items', sessionId], type: 'active' })
  void client.resetQueries({ queryKey: ['review-items', sessionId], type: 'inactive' })
}
