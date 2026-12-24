/** Keeps the loaded pages of Explore up to date after a change of tags, without reading them all again. */

import type { InfiniteData } from '@tanstack/react-query';
import type { ExploreResponse, SharedImage } from './data-management-client';

export const EXPLORE_QUERY_KEY = 'project-explore-infinite';

/** For more changed images than fit into one request, the loaded pages themselves are read again. */
export const MOST_IMAGES_TO_REFRESH = 100;

/** The loaded pages with other tags on some images. Everything that stays the same keeps its object, so that only the changed images are drawn again. */
export function withTags(
  data: InfiniteData<ExploreResponse> | undefined,
  tagsById: ReadonlyMap<string, SharedImage['tags']>
): InfiniteData<ExploreResponse> | undefined {
  if (!data?.pages.some((page) => page.images.some((image) => tagsById.has(image.id)))) return data;
  return {
    ...data,
    pages: data.pages.map((page) =>
      page.images.some((image) => tagsById.has(image.id))
        ? {
            ...page,
            images: page.images.map((image) => {
              const tags = tagsById.get(image.id);
              return tags ? { ...image, tags } : image;
            }),
          }
        : page
    ),
  };
}

/**
 * Whether new tags on some images mean that the loaded pages have to be read again.
 *
 * They do when the filter asks for tags, because other images may match now. And while a page is on its way: it is added to the pages as they were when it was asked for, which would bring the old tags back.
 */
export function needsPagesAgain(query: { queryKey: readonly unknown[]; state: { fetchStatus: string } }): boolean {
  return String(query.queryKey[2]).includes('tag_ids') || query.state.fetchStatus !== 'idle';
}

/**
 * Whether tags can be written into a query. Writing makes it count as fresh, so one that waits to be read again is left alone: it may hold the wrong images, not only old tags. After a failed next page the loaded pages are still in use, and nothing else would bring them the new tags.
 */
export function canTakeTags(query: { isActive: () => boolean; state: { isInvalidated: boolean; fetchStatus: string } }): boolean {
  return !query.state.isInvalidated || (query.isActive() && query.state.fetchStatus === 'idle');
}

/** Whether the next page is on its way. It will be added to the pages as they are now, without what is written into them until it arrives. */
export function isLoadingMore({ state }: { state: { fetchStatus: string; fetchMeta?: { fetchMore?: unknown } | null } }): boolean {
  return state.fetchStatus !== 'idle' && !!state.fetchMeta?.fetchMore;
}
