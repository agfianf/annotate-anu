/** What the image gallery of a project reads, shared by the gallery and by what loads it ahead of a visit. */

import { infiniteQueryOptions, queryOptions, type InfiniteData, type QueryClient } from '@tanstack/react-query';
import { lastGridLayout } from '@/components/explore/toolbar/gridSize';
import { prefetchImage } from '@/hooks/useAuthenticatedImage';
import { loadVisibility } from '@/hooks/useExploreVisibility';
import { projectImagesApi, tagCategoriesApi, tagsApi, type ExploreFilters, type ExploreResponse, type SharedImage } from './data-management-client';
import { COUNTS_QUERY_KEY, EXPLORE_QUERY_KEY, OBJECTS_QUERY_KEY } from './explore-cache';
import { buildImageFilterContract, DEFAULT_FILTERS, filterContractKey, toFilterContract, type ImageFilterContract } from './explore-filter-contract';
import { layoutGallery } from './justified-layout';
import { mergePages, nextPage } from './live-images';
import { rowThumbnailUrls } from './thumbnail-tier';

export const GALLERY_PAGE = 100;
const HALF_A_MINUTE = 30_000;
const INITIAL_THUMBNAIL_WARM = 18;

/** Loads the thumbnails that the first rows will ask for. Their size follows from the last layout of the gallery, so before the first visit there is nothing to go by. */
function warmThumbnails(images: readonly SharedImage[]): void {
  const { rows } = layoutGallery(images, lastGridLayout());
  let next = 0;
  const urls = rows.flatMap((row) => rowThumbnailUrls(images.slice(next, (next += row.images.length)), row.height));
  urls.slice(0, INITIAL_THUMBNAIL_WARM).forEach((url) => prefetchImage(url));
}

/** The shapes to send with the images. Counts come either way. */
export interface Geometry {
  includeBboxes: boolean;
  includePolygons: boolean;
}

/**
 * The key leaves out the shapes, because they are a display preference: with them in it, somebody 30 pages down who hides the boxes would start again at page 1. They are read when a page is asked for, and the gallery asks again when they are turned back on.
 */
export const exploreImagesQuery = (projectId: string, filters: ExploreFilters, { includeBboxes, includePolygons }: Geometry, pageSize = GALLERY_PAGE) =>
  infiniteQueryOptions({
    queryKey: [EXPLORE_QUERY_KEY, projectId, filterContractKey(toFilterContract(filters)), pageSize],
    queryFn: ({ pageParam, signal }) =>
      projectImagesApi.explore(projectId, { ...filters, page: pageParam, page_size: pageSize, include_bboxes: includeBboxes, include_polygons: includePolygons }, signal),
    getNextPageParam: nextPage,
    structuralSharing: (before, arrived) => mergePages(projectId, filters, before as InfiniteData<ExploreResponse> | undefined, arrived as InfiniteData<ExploreResponse>),
    initialPageParam: 1,
    staleTime: HALF_A_MINUTE,
    gcTime: 5 * 60_000,
  });

const OBJECTS_PAGE = 200;

export const exploreObjectsQuery = (projectId: string, filters: ImageFilterContract) => {
  const contract = toFilterContract(filters);
  return infiniteQueryOptions({
    queryKey: [OBJECTS_QUERY_KEY, projectId, filterContractKey(contract)],
    queryFn: ({ pageParam, signal }) => projectImagesApi.objects(projectId, contract, pageParam, OBJECTS_PAGE, signal),
    getNextPageParam: ({ page, page_size, total }) => (page * page_size < total ? page + 1 : undefined),
    initialPageParam: 1,
    // Somebody who comes back from correcting an annotation wants to see the correction, at the place they left
    staleTime: 0,
    gcTime: 30 * 60_000,
  });
};

/** The key is the whole contract and not the ids of the tags: with those alone, a tag that turns from included to excluded would keep its old counts. */
export const sidebarCountsQuery = (projectId: string, contract: ImageFilterContract) =>
  queryOptions({
    queryKey: [COUNTS_QUERY_KEY, projectId, filterContractKey(contract)],
    queryFn: ({ signal }) => projectImagesApi.getSidebarAggregations(projectId, contract, signal),
    staleTime: HALF_A_MINUTE,
  });

export const tagsQuery = (projectId: string) =>
  queryOptions({
    queryKey: ['tags', projectId],
    queryFn: () => tagsApi.list(Number(projectId), { include_usage_count: true }),
  });

export const tagCategoriesQuery = (projectId: string) =>
  queryOptions({
    queryKey: ['tag-categories', projectId],
    queryFn: () => tagCategoriesApi.list(Number(projectId), { include_tags: true }),
  });

/** Starts the reads of the gallery as it opens without filters, and warms the first screen of thumbnails. */
export function prefetchExplore(client: QueryClient, projectId: string) {
  const everything = buildImageFilterContract(DEFAULT_FILTERS);
  const { showBboxes, showPolygons } = loadVisibility(projectId).annotationDisplay;
  const images = exploreImagesQuery(projectId, everything, { includeBboxes: showBboxes, includePolygons: showPolygons });
  // One that was scrolled through would be read again page by page. The gallery itself asks for news when it opens
  const existing = client.getQueryData(images.queryKey);
  if (!existing) {
    void client.prefetchInfiniteQuery(images).then(() => {
      const loaded = client.getQueryData(images.queryKey)?.pages[0]?.images;
      if (loaded?.length) warmThumbnails(loaded);
    });
  } else if (existing.pages[0]?.images.length) {
    warmThumbnails(existing.pages[0].images);
  }
  void client.prefetchQuery(sidebarCountsQuery(projectId, everything));
  void client.prefetchQuery(tagsQuery(projectId));
  void client.prefetchQuery(tagCategoriesQuery(projectId));
}
