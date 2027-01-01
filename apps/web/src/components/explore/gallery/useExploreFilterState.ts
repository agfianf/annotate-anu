/** Every filter of the gallery: the sidebar's, the toolbar's and those the analytics panels set. */

import { useCallback, useMemo, useState } from 'react';
import { useExploreFilters } from '@/hooks/useExploreFilters';
import type { ExploreFilters } from '@/lib/data-management-client';
import {
    buildImageFilterContract,
    filterContractKey,
    hasAnyFilter,
    type ImageFilterContract,
    type ToolbarFilterState,
} from '@/lib/explore-filter-contract';
import type { ExploreFilterChipKey } from '../toolbar';

/** Filters of the analytics panels that are stored as they come, as a pair of numbers. */
const RANGE_FIELDS = [
  'longer_side', 'object_count', 'bbox_count', 'polygon_count', 'quality', 'sharpness', 'brightness', 'contrast', 'uniqueness', 'red', 'green', 'blue',
] as const;

export function useExploreFilterState() {
  const [search, setSearch] = useState('');

  // Sidebar filters state
  const {
    filters: sidebarFilters,
    setFilters,
    toggleTag: toggleSidebarTag,
    setTagModes: setSidebarTagModes,
    removeTag: removeSidebarTag,
    toggleLabel,
    setLabelRange,
    toggleSuggestions,
    toggleReview,
    getIncludedTagIds,
    getExcludedTagIds,
    setIncludeMatchMode,
    setExcludeMatchMode,
    setWidthRange: setSidebarWidthRange,
    setHeightRange: setSidebarHeightRange,
    setAspectRatioRange: setSidebarAspectRatioRange,
    setSizeRange: setSidebarSizeRange,
    // Clearing a range is not the same as widening it: a range set to sentinel bounds is still a
    // constraint, still encoded into the URL and the export snapshot, and still excludes whatever
    // falls outside the sentinels. These set the range back to undefined.
    clearWidthRange,
    clearHeightRange,
    clearAspectRatioRange,
    clearFileSizeRange,
    setFilepathFilter: setSidebarFilepathFilter,
    setFilepathPaths: setSidebarFilepathPaths,
    setImageUids,
    clearFilters: clearSidebarFilters,
  } = useExploreFilters();

  const [selectedTaskIds, setSelectedTaskIds] = useState<number[]>([]);
  const [selectedJobId, setSelectedJobId] = useState<number | undefined>();
  const [isAnnotatedFilter, setIsAnnotatedFilter] = useState<boolean | undefined>();

  // The gallery query, the export snapshot, the saved-view URL, and the analytics panels are all
  // derived from one contract (G03). Assembling them separately is what let an export cover a
  // different image set from the one on screen: the old snapshot silently dropped search, aspect
  // ratio, quality metrics, RGB, issues, and the annotation-count filters.
  const toolbarFilters: ToolbarFilterState = useMemo(
    () => ({
      search: search || undefined,
      taskIds: selectedTaskIds.length > 0 ? selectedTaskIds : undefined,
      jobId: selectedJobId,
      isAnnotated: isAnnotatedFilter,
    }),
    [search, selectedTaskIds, selectedJobId, isAnnotatedFilter]
  );

  const filters: ImageFilterContract = useMemo(
    () => buildImageFilterContract(sidebarFilters, toolbarFilters),
    [sidebarFilters, toolbarFilters]
  );

  /** Identity of the committed filter set. Equal keys mean "the same images match". */
  const committedFilterKey = useMemo(() => filterContractKey(filters), [filters]);

  const isFiltered = useMemo(() => hasAnyFilter(filters), [filters]);

  // Handler for panel filter updates
  const handlePanelFilterUpdate = useCallback((panelFilters: Partial<ExploreFilters>) => {
    // Merge panel filters with existing filters
    // Panel filters can update: tag_ids, task_ids, job_id, etc.
    if (panelFilters.tag_ids !== undefined) {
      // Update tag filters - set all specified tags to 'include' mode
      setFilters(prev => {
        const newTagFilters: Record<string, 'include' | 'exclude'> = {};
        panelFilters.tag_ids?.forEach(tagId => {
          newTagFilters[tagId] = 'include';
        });
        return {
          ...prev,
          tagFilters: newTagFilters,
        };
      });
    }
    if (panelFilters.task_ids !== undefined) {
      setSelectedTaskIds(panelFilters.task_ids || []);
    }
    if (panelFilters.job_id !== undefined) {
      setSelectedJobId(panelFilters.job_id ?? undefined);
    }
    if (panelFilters.width_min !== undefined || panelFilters.width_max !== undefined) {
      setSidebarWidthRange(
        panelFilters.width_min ?? 0,
        panelFilters.width_max ?? 10000
      );
    }
    if (panelFilters.height_min !== undefined || panelFilters.height_max !== undefined) {
      setSidebarHeightRange(
        panelFilters.height_min ?? 0,
        panelFilters.height_max ?? 10000
      );
    }
    if (panelFilters.aspect_ratio_min !== undefined || panelFilters.aspect_ratio_max !== undefined) {
      setSidebarAspectRatioRange(
        panelFilters.aspect_ratio_min ?? 0,
        panelFilters.aspect_ratio_max ?? 10
      );
    }
    for (const field of RANGE_FIELDS) {
      const [min, max] = [`${field}_min`, `${field}_max`] as const;
      if (panelFilters[min] === undefined && panelFilters[max] === undefined) continue;
      setFilters(prev => ({ ...prev, [min]: panelFilters[min], [max]: panelFilters[max] }));
    }
    // Specific image filter (for flagged images)
    if (panelFilters.image_uids !== undefined) {
      setFilters(prev => ({
        ...prev,
        imageId: panelFilters.image_uids,
      }));
    }
    // Quality issues filter
    if (panelFilters.issues !== undefined) {
      setFilters(prev => ({
        ...prev,
        issues: panelFilters.issues,
      }));
    }
  }, [setFilters, setSidebarWidthRange, setSidebarHeightRange, setSidebarAspectRatioRange]);

  /**
   * Remove exactly one filter constraint (C5 / G13). Each chip clears only its own key.
   */
  const handleRemoveFilter = useCallback(
    (key: ExploreFilterChipKey) => {
      switch (key) {
        case 'search': setSearch(''); break;
        case 'tasks': setSelectedTaskIds([]); break;
        case 'job': setSelectedJobId(undefined); break;
        case 'annotated': setIsAnnotatedFilter(undefined); break;
        case 'review': setFilters(p => ({ ...p, review: undefined })); break;
        case 'suggestions': setFilters(p => ({ ...p, hasSuggestions: undefined })); break;
        case 'tags': getIncludedTagIds().forEach(removeSidebarTag); break;
        case 'excludedTags': getExcludedTagIds().forEach(removeSidebarTag); break;
        case 'width': clearWidthRange(); break;
        case 'height': clearHeightRange(); break;
        case 'longerSide': setFilters(p => ({ ...p, longer_side_min: undefined, longer_side_max: undefined })); break;
        case 'aspectRatio': clearAspectRatioRange(); break;
        case 'fileSize': clearFileSizeRange(); break;
        case 'filepath': setSidebarFilepathFilter(''); setSidebarFilepathPaths([]); break;
        case 'imageUids': setImageUids([]); break;
        case 'quality': setFilters(p => ({ ...p, quality_min: undefined, quality_max: undefined })); break;
        case 'sharpness': setFilters(p => ({ ...p, sharpness_min: undefined, sharpness_max: undefined })); break;
        case 'brightness': setFilters(p => ({ ...p, brightness_min: undefined, brightness_max: undefined })); break;
        case 'contrast': setFilters(p => ({ ...p, contrast_min: undefined, contrast_max: undefined })); break;
        case 'uniqueness': setFilters(p => ({ ...p, uniqueness_min: undefined, uniqueness_max: undefined })); break;
        case 'issues': setFilters(p => ({ ...p, issues: undefined })); break;
        case 'red': setFilters(p => ({ ...p, red_min: undefined, red_max: undefined })); break;
        case 'green': setFilters(p => ({ ...p, green_min: undefined, green_max: undefined })); break;
        case 'blue': setFilters(p => ({ ...p, blue_min: undefined, blue_max: undefined })); break;
        case 'objectCount': setFilters(p => ({ ...p, object_count_min: undefined, object_count_max: undefined })); break;
        case 'bboxCount': setFilters(p => ({ ...p, bbox_count_min: undefined, bbox_count_max: undefined })); break;
        case 'polygonCount': setFilters(p => ({ ...p, polygon_count_min: undefined, polygon_count_max: undefined })); break;
      }
    },
    [
      setFilters,
      setImageUids,
      getIncludedTagIds,
      getExcludedTagIds,
      removeSidebarTag,
      clearWidthRange,
      clearHeightRange,
      clearAspectRatioRange,
      clearFileSizeRange,
      setSidebarFilepathFilter,
      setSidebarFilepathPaths,
    ]
  );

  const handleClearAllFilters = useCallback(() => {
    clearSidebarFilters();
    setSearch('');
    setSelectedTaskIds([]);
    setIsAnnotatedFilter(undefined);
    // The job filter is applied from analytics panels and lives outside the sidebar state, so
    // clearing it has to be explicit: without this line Clear All left the gallery filtered.
    setSelectedJobId(undefined);
  }, [clearSidebarFilters]);

  return {
    sidebarFilters,
    setFilters,
    toggleSidebarTag,
    setSidebarTagModes,
    removeSidebarTag,
    toggleLabel,
    setLabelRange,
    toggleSuggestions,
    toggleReview,
    setIncludeMatchMode,
    setExcludeMatchMode,
    setSidebarWidthRange,
    setSidebarHeightRange,
    setSidebarSizeRange,
    clearWidthRange,
    clearHeightRange,
    clearAspectRatioRange,
    clearFileSizeRange,
    setSidebarFilepathFilter,
    setSidebarFilepathPaths,
    setImageUids,
    search,
    setSearch,
    selectedTaskIds,
    setSelectedTaskIds,
    selectedJobId,
    setSelectedJobId,
    isAnnotatedFilter,
    setIsAnnotatedFilter,
    toolbarFilters,
    filters,
    committedFilterKey,
    isFiltered,
    handlePanelFilterUpdate,
    handleRemoveFilter,
    handleClearAllFilters,
  };
}

export type ExploreFilterState = ReturnType<typeof useExploreFilterState>;
