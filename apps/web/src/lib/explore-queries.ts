/** What the image gallery of a project reads, shared by the gallery and by what loads it ahead of a visit. */

import { infiniteQueryOptions, queryOptions, type QueryClient } from '@tanstack/react-query';
import { loadVisibility } from '@/hooks/useExploreVisibility';
import { projectImagesApi, tagCategoriesApi, tagsApi, type ExploreFilters } from './data-management-client';
import { buildImageFilterContract, DEFAULT_FILTERS, filterContractKey, toFilterContract, type ImageFilterContract } from './explore-filter-contract';

export const GALLERY_PAGE = 100;
const HALF_A_MINUTE = 30_000;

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
    queryKey: ['project-explore-infinite', projectId, filterContractKey(toFilterContract(filters)), pageSize],
    queryFn: ({ pageParam, signal }) =>
      projectImagesApi.explore(projectId, { ...filters, page: pageParam, page_size: pageSize, include_bboxes: includeBboxes, include_polygons: includePolygons }, signal),
    getNextPageParam: ({ page, page_size, total }) => (page * page_size < total ? page + 1 : undefined),
    initialPageParam: 1,
    staleTime: HALF_A_MINUTE,
    gcTime: 5 * 60_000,
  });

/** The key is the whole contract and not the ids of the tags: with those alone, a tag that turns from included to excluded would keep its old counts. */
export const sidebarCountsQuery = (projectId: string, contract: ImageFilterContract) =>
  queryOptions({
    queryKey: ['sidebar-aggregations', projectId, filterContractKey(contract)],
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

/** Starts the reads of the gallery as it opens without filters. */
export function prefetchExplore(client: QueryClient, projectId: string) {
  const everything = buildImageFilterContract(DEFAULT_FILTERS);
  const { showBboxes, showPolygons } = loadVisibility(projectId).annotationDisplay;
  const images = exploreImagesQuery(projectId, everything, { includeBboxes: showBboxes, includePolygons: showPolygons });
  // One that was scrolled through would be read again page by page. The gallery itself asks for news when it opens
  if (!client.getQueryData(images.queryKey)) void client.prefetchInfiniteQuery(images);
  void client.prefetchQuery(sidebarCountsQuery(projectId, everything));
  void client.prefetchQuery(tagsQuery(projectId));
  void client.prefetchQuery(tagCategoriesQuery(projectId));
}
