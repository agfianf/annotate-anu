/** What of Explore is out of date after a verdict or a tag. */

import type { QueryClient } from '@tanstack/react-query';

export const EXPLORE_QUERY_KEY = 'project-explore-infinite';
export const OBJECTS_QUERY_KEY = 'project-explore-objects';
export const COUNTS_QUERY_KEY = 'sidebar-aggregations';

/** For more changed images than fit into one request, the loaded pages themselves are read again. */
export const MOST_IMAGES_TO_REFRESH = 100;

/** Whether an image that changed can be written into a query. Writing makes it count as fresh, so a list that nobody looks at and that waits to be read again is left alone: it may miss images. The one on the screen always takes it, because the change has to show at once. */
export function canTakeChanges(query: { isActive: () => boolean; state: { isInvalidated: boolean } }): boolean {
  return !query.state.isInvalidated || query.isActive();
}

export type ChangedField = 'review' | 'tag_ids';
const asksFor = (queryKey: readonly unknown[], field: ChangedField) => String(queryKey[2]).includes(field);
/** Whether a verdict or a tag can take something out of a list. */
export const canBeOutdated = (queryKey: readonly unknown[]) => asksFor(queryKey, 'review') || asksFor(queryKey, 'tag_ids');

/**
 * After new verdicts or tags: the lists of objects that were filtered by them may hold objects that do not match any more. The server counts the places of the next page without these, so the pages are read again before the next one. Those of the images that changed here are out of it already.
 *
 * A list that is being read right now starts again at once, because its answer would count as up to date.
 */
export function outdateObjects(queryClient: QueryClient, projectId: string, field: ChangedField): void {
  for (const isReading of [false, true]) {
    void queryClient.invalidateQueries({
      queryKey: [OBJECTS_QUERY_KEY, projectId],
      predicate: ({ queryKey, state }) => asksFor(queryKey, field) && (state.fetchStatus !== 'idle') === isReading,
      refetchType: isReading ? 'active' : 'none',
    });
  }
}

/** The same for the lists of images that nobody looks at. The one on the screen is kept true by `writeImages`. */
export function outdateImages(queryClient: QueryClient, projectId: string, field: ChangedField): void {
  void queryClient.invalidateQueries({
    queryKey: [EXPLORE_QUERY_KEY, projectId],
    predicate: (query) => asksFor(query.queryKey, field) && !query.isActive(),
    refetchType: 'none',
  });
}
