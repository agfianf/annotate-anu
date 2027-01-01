/** Every filter of the gallery: the sidebar's, the toolbar's and those the analytics panels set. */

import { useCallback, useMemo, useState } from 'react';
import { useExploreFilters } from '@/hooks/useExploreFilters';
import {
    buildImageFilterContract,
    contractToExploreFiltersState,
    filterContractKey,
    hasAnyFilter,
    type ImageFilterContract,
    type ToolbarFilterState,
} from '@/lib/explore-filter-contract';
import type { ChartFilters } from '@/types/analytics';
import type { ExploreFilterChipKey } from '../toolbar';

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
    setSizeRange: setSidebarSizeRange,
    // Clearing a range is not the same as widening it: a range set to sentinel bounds is still a
    // constraint, still encoded into the URL and the export snapshot, and still excludes whatever
    // falls outside the sentinels. These set the range back to undefined.
    clearWidthRange,
    clearHeightRange,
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

  const handlePanelFilterUpdate = useCallback(
    (change: ChartFilters) => {
      setFilters((prev) => ({ ...prev, ...contractToExploreFiltersState({ ...buildImageFilterContract(prev), ...change }) }));
      // This one belongs to the toolbar, where it can be seen as well
      if ('is_annotated' in change) setIsAnnotatedFilter(change.is_annotated);
    },
    [setFilters]
  );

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
        case 'fileSize': clearFileSizeRange(); break;
        case 'filepath': setSidebarFilepathFilter(''); setSidebarFilepathPaths([]); break;
        case 'imageUids': setImageUids([]); break;
        case 'issues':
        case 'formats':
        case 'channels':
        case 'labels_together':
        case 'box_region':
        case 'polygon_region': setFilters(p => ({ ...p, [key]: undefined })); break;
        default: setFilters(p => ({ ...p, [`${key}_min`]: undefined, [`${key}_max`]: undefined }));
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
