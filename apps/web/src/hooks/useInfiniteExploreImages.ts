/**
 * Infinite query hook for exploring project images
 * Uses TanStack Query's useInfiniteQuery for smooth infinite scroll
 */

import { useInfiniteQuery, keepPreviousData } from '@tanstack/react-query';
import { useEffect, useMemo, useRef } from 'react';
import type { ExploreFilters, SharedImage } from '../lib/data-management-client';
import { exploreImagesQuery, GALLERY_PAGE } from '../lib/explore-queries';

interface UseInfiniteExploreImagesOptions {
  projectId: string;
  filters: ExploreFilters;
  pageSize?: number;
  enabled?: boolean;
  /**
   * Request bbox geometry for the overlay. Counts are returned either way, so turning this off with overlays hidden shrinks the response without changing any badge. Defaults to true, matching the endpoint's default. Display-only: it is read at fetch time but is not part of the query key, so toggling it never discards loaded pages.
   */
  includeBboxes?: boolean;
  /** Request polygon geometry for the overlay. See `includeBboxes`. */
  includePolygons?: boolean;
}

interface UseInfiniteExploreImagesResult {
  /** Flattened array of all loaded images */
  images: SharedImage[];
  /** Total count of images matching filters */
  total: number;
  /** Whether initial data is loading */
  isLoading: boolean;
  /** The images are still those of the filters before. */
  isPlaceholderData: boolean;
  /** Whether data is being fetched (including refetches) */
  isFetching: boolean;
  /** Whether more pages are being fetched */
  isFetchingNextPage: boolean;
  /** Whether there are more pages to fetch */
  hasNextPage: boolean;
  /** Fetch the next page of images */
  fetchNextPage: () => void;
  /** Refetch all pages */
  refetch: () => Promise<{ isError: boolean }>;
  /** The last error the query saw, whichever fetch produced it. When `nextPageError` is set this holds the same error. */
  error: Error | null;
  /** Whether the query is in an error state. With loaded images present, check `nextPageError` before showing a gallery-level failure. */
  isError: boolean;
  /**
   * The error from a failed `fetchNextPage`, null otherwise. Distinct from `error` so the UI can tell "the gallery could not load" from "this page could not load": already-loaded pages are retained either way, so a next-page failure must not replace the grid with an error screen.
   */
  nextPageError: Error | null;
}

export function useInfiniteExploreImages({
  projectId,
  filters,
  pageSize = GALLERY_PAGE,
  enabled = true,
  includeBboxes = true,
  includePolygons = true,
}: UseInfiniteExploreImagesOptions): UseInfiniteExploreImagesResult {
  const query = useInfiniteQuery({
    ...exploreImagesQuery(projectId, filters, { includeBboxes, includePolygons }, pageSize),
    enabled: enabled && !!projectId,
    placeholderData: keepPreviousData, // Keep showing old images while filtering
  });

  // Geometry demand only ever grows within one cache entry: when a flag flips off, loaded pages keep
  // the geometry they already carry and later pages are fetched without it; when one flips on, the
  // loaded pages have to be re-read or the overlay would draw nothing for them.
  const { refetch } = query;
  const geometryRef = useRef({ includeBboxes, includePolygons });
  useEffect(() => {
    const previous = geometryRef.current;
    const expanded =
      (includeBboxes && !previous.includeBboxes) || (includePolygons && !previous.includePolygons);
    geometryRef.current = { includeBboxes, includePolygons };
    if (expanded) void refetch();
  }, [includeBboxes, includePolygons, refetch]);

  // Flatten all pages into a single array
  const pages = query.data?.pages;
  const images = useMemo(() => pages?.flatMap((page) => page.images) ?? [], [pages]);

  // The page that came last knows best
  const total = query.data?.pages.at(-1)?.total ?? 0;

  return {
    images,
    total,
    isLoading: query.isLoading,
    isPlaceholderData: query.isPlaceholderData,
    isFetching: query.isFetching,
    isFetchingNextPage: query.isFetchingNextPage,
    hasNextPage: query.hasNextPage ?? false,
    fetchNextPage: query.fetchNextPage,
    refetch: query.refetch,
    error: query.error,
    isError: query.isError,
    nextPageError: query.isFetchNextPageError ? query.error : null,
  };
}
