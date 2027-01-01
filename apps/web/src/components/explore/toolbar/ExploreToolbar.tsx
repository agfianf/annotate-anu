/** The bar above the gallery. First row: find images and change the view. Second row: the result. */

import { ChevronDown, Download, SlidersHorizontal } from '@/components/ui/icons';
import { Button } from '@/components/ui/button';
import { PanelLibrary } from '../../analytics/PanelLibrary';
import { MultiTaskSelect } from '../MultiTaskSelect';
import type { ExploreFilterState } from '../gallery/useExploreFilterState';
import { FilterBar, type GalleryResults } from './FilterBar';
import { filterChips } from './filterChips';
import { GridSlider, type GridSize } from './GridSlider';
import { SearchField } from './SearchField';
import type { ComponentProps } from 'react';

interface ExploreToolbarProps
  extends Pick<
    ComponentProps<typeof FilterBar>,
    'allTags' | 'labels' | 'selectedCount' | 'isAllMatchingSelected' | 'onSelectLoaded' | 'onSelectAllMatching' | 'onClearSelection' | 'onAutoLabel' | 'onCopyViewLink' | 'onRefresh' | 'resume' | 'isFullView' | 'onToggleFullView' | 'showOverlays' | 'onToggleOverlays'
  > {
  filterState: ExploreFilterState;
  results: GalleryResults;
  tasks: { id: number; name: string }[];
  gridSize: GridSize;
  onGridSizeChange: (size: GridSize) => void;
  isPanelOpen: boolean;
  onTogglePanel: () => void;
  onExport: () => void;
}

export function ExploreToolbar({
  filterState, results, tasks, gridSize, onGridSizeChange, isPanelOpen, onTogglePanel, onExport, ...bar
}: ExploreToolbarProps) {
  const {
    search, setSearch, selectedTaskIds, setSelectedTaskIds, selectedJobId, isAnnotatedFilter, setIsAnnotatedFilter,
    sidebarFilters, handleRemoveFilter, removeSidebarTag, toggleLabel, handleClearAllFilters,
  } = filterState;

  return (
    <div className="glass-strong relative z-20 rounded-xl shadow-lg">
      <div className="flex flex-wrap items-center gap-2 p-2">
        <SearchField value={search} onChange={setSearch} label="Search by file name" placeholder="File name" className="min-w-44 flex-1 sm:max-w-sm sm:basis-44" />
        <Button
          variant="outline"
          onClick={onTogglePanel}
          aria-expanded={isPanelOpen}
          title={isPanelOpen ? 'Close the filters (Esc)' : 'Filter by tag, label, size or folder, and choose what is drawn on the images'}
          className={isPanelOpen ? 'border-brand-600 bg-brand-50 text-brand-900' : ''}
        >
          <SlidersHorizontal />
          Filters
        </Button>
        <MultiTaskSelect tasks={tasks} selectedTaskIds={selectedTaskIds} onChange={setSelectedTaskIds} />
        <div className="relative">
          <select
            aria-label="Annotated or not"
            value={isAnnotatedFilter === undefined ? '' : String(isAnnotatedFilter)}
            onChange={(event) => setIsAnnotatedFilter(event.target.value === '' ? undefined : event.target.value === 'true')}
            className="field w-auto cursor-pointer text-sm appearance-none truncate pr-8 max-sm:w-28 max-sm:pl-2.5 max-sm:pr-6"
          >
            <option value="">Any status</option>
            <option value="true">Annotated</option>
            <option value="false">Not annotated</option>
          </select>
          <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
        </div>

        <div className="flex items-center gap-2 sm:ml-auto">
          {/* A phone shows one image a row and has no room for charts beside them. */}
          <div className="hidden items-center gap-2 sm:flex">
            <GridSlider value={gridSize} onChange={onGridSizeChange} className="px-1" />
            <PanelLibrary />
          </div>
          <Button variant="outline" onClick={onExport}>
            <Download />
            Export
          </Button>
        </div>
      </div>

      <FilterBar
        {...bar}
        results={results}
        filters={sidebarFilters}
        chips={filterChips(sidebarFilters, { search, selectedTaskIds, selectedJobId, isAnnotated: isAnnotatedFilter })}
        onRemoveFilter={handleRemoveFilter}
        onRemoveTag={removeSidebarTag}
        onRemoveLabel={toggleLabel}
        onClearAll={handleClearAllFilters}
      />
    </div>
  );
}
