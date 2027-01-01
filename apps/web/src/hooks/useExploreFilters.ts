import type { ReviewState } from '../lib/data-management-client';
import type { SidebarAggregationResponse } from '@/lib/data-management-client';
import {
  buildImageFilterContract,
  DEFAULT_FILTERS,
  RANGE_FIELDS,
  type RangeFields,
  type ToolbarFilterState,
} from '@/lib/explore-filter-contract';
import { sidebarCountsQuery } from '@/lib/explore-queries';
import { keepWithin } from '@/lib/keep-within';
import { useQuery } from '@tanstack/react-query';
import { useCallback, useMemo, useState } from 'react';

export interface ExploreFiltersState extends RangeFields {
  tagFilters: Record<string, 'include' | 'exclude'>;
  includeMatchMode: 'AND' | 'OR';
  excludeMatchMode: 'AND' | 'OR';
  /** Labels an image must have a box or an outline of, by id, each with the confidence in percent. */
  labelRanges: Record<string, { min: number; max: number }>;
  /** Only images with an open suggestion of a model, or only images without one. */
  hasSuggestions?: boolean;
  review?: ReviewState[];
  selectedAttributes: Record<string, string[]>; // schema_id -> selected values
  numericRanges: Record<string, { min: number; max: number }>; // schema_id -> range
  sizeFilter: ('small' | 'medium' | 'large')[];
  widthRange?: { min: number; max: number };
  heightRange?: { min: number; max: number };
  sizeRange?: { min: number; max: number };
  filepathPattern?: string; // Deprecated - use filepathPaths
  filepathPaths?: string[]; // Filter by specific directory paths
  imageId?: string[]; // Filter by specific image UIDs
  issues?: string[];
  /** File formats and numbers of channels, set by a chart. */
  formats?: string[];
  channels?: string[];
  /** Images with an object of each of these labels, set by a chart. */
  labels_together?: string[];
  /** Images with a box or an outline in an area, as `ExploreFilters` has it. */
  box_region?: string;
  polygon_region?: string;
}

/**
 * Facet counts for the sidebar, scoped to the same filters as the gallery.
 *
 * Every facet counts the current results: it answers "how many of the images you are looking at have this value", so a count is always a share of `imageTotal`. Width, height and file size are not among them: their charts in Analytics count them, each without its own filter.
 *
 * The request is the canonical filter contract, and the query key is that contract's serialisation rather than a list of tag ids: keying on ids alone made flipping a tag from include to exclude reuse the previous entry, so the sidebar kept showing counts for a filter that was no longer applied.
 */
export function useSidebarAggregations(
  projectId: string,
  filters: ExploreFiltersState,
  toolbarFilters?: ToolbarFilterState
) {
  const contract = useMemo(
    () => buildImageFilterContract(filters, toolbarFilters),
    [filters, toolbarFilters]
  );

  const query = useQuery({ ...sidebarCountsQuery(projectId, contract), placeholderData: keepWithin(projectId) });

  // The answer to new filters takes a moment. Until then the sidebar keeps what it knew, or the section would vanish and come back with every filter.
  const [suggestedProjectId, setSuggestedProjectId] = useState<string | null>(null);
  const answer = query.data && (query.data.has_suggestions ? projectId : null);
  if (answer !== undefined && answer !== suggestedProjectId) setSuggestedProjectId(answer);

  return {
    ...query,
    /** How many images the filters found, for the same filters as the counts. */
    imageTotal: query.data?.filtered_images,
    labelCounts: query.data?.labels,
    tagCounts: query.data?.tags,
    hasSuggestions: suggestedProjectId === projectId,
    suggestionCount: query.data?.images_with_suggestions,
    reviewCounts: query.data?.review,
  };
}

export function useExploreFilters(initialFilters?: Partial<ExploreFiltersState>) {
  const [filters, setFilters] = useState<ExploreFiltersState>({
    ...DEFAULT_FILTERS,
    ...initialFilters,
  });

  const toggleTag = useCallback((tagId: string) => {
    setFilters((prev) => {
      const currentState = prev.tagFilters[tagId];
      const newFilters = { ...prev.tagFilters };

      if (!currentState) {
        newFilters[tagId] = 'include'; // Idle → Include
      } else if (currentState === 'include') {
        newFilters[tagId] = 'exclude'; // Include → Exclude
      } else {
        delete newFilters[tagId]; // Exclude → Idle
      }

      return { ...prev, tagFilters: newFilters };
    });
  }, []);

  // Category actions preserve global match modes, including AND for exclusive tags.
  // Such a conjunction may intentionally have no matches; never silently widen it.
  const setTagModes = useCallback((tagIds: string[], mode: 'include' | 'exclude' | 'idle') => {
    setFilters(prev => {
      const tagFilters = { ...prev.tagFilters };
      for (const id of tagIds) {
        if (mode === 'idle') delete tagFilters[id];
        else tagFilters[id] = mode;
      }
      return { ...prev, tagFilters };
    });
  }, []);

  const removeTag = useCallback((tagId: string) => {
    setFilters((prev) => {
      const newFilters = { ...prev.tagFilters };
      delete newFilters[tagId];
      return { ...prev, tagFilters: newFilters };
    });
  }, []);

  const toggleLabel = useCallback((labelId: string) => {
    setFilters(({ labelRanges: { [labelId]: chosen, ...others }, ...prev }) => ({
      ...prev,
      labelRanges: chosen ? others : { ...others, [labelId]: { min: 0, max: 100 } },
    }));
  }, []);

  const setLabelRange = useCallback((labelId: string, min: number, max: number) => {
    setFilters((prev) => ({ ...prev, labelRanges: { ...prev.labelRanges, [labelId]: { min: Math.round(min), max: Math.round(max) } } }));
  }, []);

  const toggleSuggestions = useCallback(() => {
    setFilters((prev) => ({ ...prev, hasSuggestions: prev.hasSuggestions ? undefined : true }));
  }, []);

  const toggleReview = useCallback((state: ReviewState) => {
    setFilters(({ review = [], ...prev }) => {
      const next = review.includes(state) ? review.filter((other) => other !== state) : [...review, state];
      return { ...prev, review: next.length > 0 ? next : undefined };
    });
  }, []);

  const getIncludedTagIds = useCallback(() => {
    return Object.entries(filters.tagFilters)
      .filter(([, mode]) => mode === 'include')
      .map(([id]) => id);
  }, [filters.tagFilters]);

  const getExcludedTagIds = useCallback(() => {
    return Object.entries(filters.tagFilters)
      .filter(([, mode]) => mode === 'exclude')
      .map(([id]) => id);
  }, [filters.tagFilters]);

  const setIncludeMatchMode = useCallback((mode: 'AND' | 'OR') => {
    setFilters((prev) => ({ ...prev, includeMatchMode: mode }));
  }, []);

  const setExcludeMatchMode = useCallback((mode: 'AND' | 'OR') => {
    setFilters((prev) => ({ ...prev, excludeMatchMode: mode }));
  }, []);

  const toggleAttributeValue = useCallback((schemaId: string, value: string) => {
    setFilters((prev) => {
      const current = prev.selectedAttributes[schemaId] || [];
      const updated = current.includes(value)
        ? current.filter((v) => v !== value)
        : [...current, value];

      return {
        ...prev,
        selectedAttributes: {
          ...prev.selectedAttributes,
          [schemaId]: updated,
        },
      };
    });
  }, []);

  const setNumericRange = useCallback((schemaId: string, min: number, max: number) => {
    setFilters((prev) => ({
      ...prev,
      numericRanges: {
        ...prev.numericRanges,
        [schemaId]: { min, max },
      },
    }));
  }, []);

  const toggleSizeFilter = useCallback((size: 'small' | 'medium' | 'large') => {
    setFilters((prev) => ({
      ...prev,
      sizeFilter: prev.sizeFilter.includes(size)
        ? prev.sizeFilter.filter((s) => s !== size)
        : [...prev.sizeFilter, size],
    }));
  }, []);

  const setWidthRange = useCallback((min: number, max: number) => {
    setFilters((prev) => ({ ...prev, widthRange: { min, max } }));
  }, []);

  const setHeightRange = useCallback((min: number, max: number) => {
    setFilters((prev) => ({ ...prev, heightRange: { min, max } }));
  }, []);

  const setSizeRange = useCallback((min: number, max: number) => {
    setFilters((prev) => ({ ...prev, sizeRange: { min, max } }));
  }, []);

  /*
   * Removing a numeric range means setting it to `undefined`, never widening it to sentinel bounds.
   * A widened range is still a range: it reaches `/explore`, `/explore/sidebar`, the saved-view URL
   * and the export snapshot as a real `width_min`/`width_max` pair, so an image outside the sentinel
   * stays excluded from an export the user believes is unfiltered.
   */
  const clearWidthRange = useCallback(() => {
    setFilters((prev) => ({ ...prev, widthRange: undefined }));
  }, []);

  const clearHeightRange = useCallback(() => {
    setFilters((prev) => ({ ...prev, heightRange: undefined }));
  }, []);

  /** Clears `sizeRange`, the file-size constraint in bytes. */
  const clearFileSizeRange = useCallback(() => {
    setFilters((prev) => ({ ...prev, sizeRange: undefined }));
  }, []);

  const setFilepathFilter = useCallback((pattern: string) => {
    setFilters((prev) => ({ ...prev, filepathPattern: pattern }));
  }, []);

  const setFilepathPaths = useCallback((paths: string[]) => {
    setFilters((prev) => ({ ...prev, filepathPaths: paths }));
  }, []);

  const setImageUids = useCallback((imageId: string[]) => {
    setFilters((prev) => ({ ...prev, imageId }));
  }, []);

  const clearFilters = useCallback(() => {
    setFilters(DEFAULT_FILTERS);
  }, []);

  const hasActiveFilters =
    Object.keys(filters.tagFilters).length > 0 ||
    Object.keys(filters.labelRanges).length > 0 ||
    filters.hasSuggestions !== undefined ||
    !!filters.review?.length ||
    Object.values(filters.selectedAttributes).some((arr) => arr.length > 0) ||
    Object.keys(filters.numericRanges).length > 0 ||
    filters.sizeFilter.length > 0 ||
    filters.widthRange !== undefined ||
    filters.heightRange !== undefined ||
    filters.sizeRange !== undefined ||
    filters.filepathPattern !== undefined ||
    (filters.filepathPaths && filters.filepathPaths.length > 0) ||
    (filters.imageId && filters.imageId.length > 0) ||
    !!filters.issues?.length ||
    !!filters.formats?.length ||
    !!filters.channels?.length ||
    !!filters.labels_together?.length ||
    filters.box_region !== undefined ||
    filters.polygon_region !== undefined ||
    RANGE_FIELDS.some((field) => filters[field] !== undefined);

  return {
    filters,
    setFilters,
    toggleTag,
    setTagModes,
    removeTag,
    toggleLabel,
    toggleSuggestions,
    toggleReview,
    setLabelRange,
    getIncludedTagIds,
    getExcludedTagIds,
    setIncludeMatchMode,
    setExcludeMatchMode,
    toggleAttributeValue,
    setNumericRange,
    toggleSizeFilter,
    clearFilters,
    hasActiveFilters,
    // New filters
    widthRange: filters.widthRange,
    heightRange: filters.heightRange,
    sizeRange: filters.sizeRange,
    filepathPattern: filters.filepathPattern,
    filepathPaths: filters.filepathPaths,
    imageId: filters.imageId,
    setWidthRange,
    setHeightRange,
    setSizeRange,
    clearWidthRange,
    clearHeightRange,
    clearFileSizeRange,
    setFilepathFilter,
    setFilepathPaths,
    setImageUids,
  };
}

export type { SidebarAggregationResponse };
