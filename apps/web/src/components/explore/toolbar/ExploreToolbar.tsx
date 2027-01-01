/** The bar above the gallery. First row: find images and change the view. Second row: the result. */

import type { ComponentProps } from 'react';
import { PanelLibrary } from '@/components/analytics/PanelLibrary';
import { Button } from '@/components/ui/button';
import { Choice } from '@/components/ui/Choice';
import { Download, SlidersHorizontal } from '@/components/ui/icons';
import { Toolbar } from '@/components/ui/Toolbar';
import { cn } from '@/lib/utils';
import { ReviewIcon } from '../explore-icons';
import { HighlightButton } from '../HighlightButton';
import type { ExploreFilterState } from '../gallery/useExploreFilterState';
import { MultiTaskSelect } from '../MultiTaskSelect';
import { FilterBar } from './FilterBar';
import { filterChips } from './filterChips';
import { GridSlider } from './GridSlider';
import type { GridSize } from './gridSize';
import { SearchField } from './SearchField';

interface ExploreToolbarProps extends Omit<ComponentProps<typeof FilterBar>, 'chips' | 'filters' | 'onRemoveFilter' | 'onRemoveTag' | 'onRemoveLabel' | 'onClearAll'> {
  filterState: ExploreFilterState;
  tasks: { id: number; name: string }[];
  gridSize: GridSize;
  onGridSizeChange: (size: GridSize) => void;
  isPanelOpen: boolean;
  onTogglePanel: () => void;
  /** For the button that darkens all but the annotations. */
  highlight: Pick<ComponentProps<typeof HighlightButton>, 'display' | 'onToggle' | 'onDimLevel'>;
  onExport: () => void;
  /** Only for those who may review. */
  onToggleReview?: () => void;
}

const pressed = 'border-brand-600 bg-brand-50 text-brand-800';

export function ExploreToolbar({
  filterState, tasks, gridSize, onGridSizeChange, isPanelOpen, onTogglePanel, highlight, onExport, onToggleReview, isReviewing, ...bar
}: ExploreToolbarProps) {
  const {
    search, setSearch, selectedTaskIds, setSelectedTaskIds, selectedJobId, isAnnotatedFilter, setIsAnnotatedFilter,
    sidebarFilters, handleRemoveFilter, removeSidebarTag, toggleLabel, handleClearAllFilters,
  } = filterState;

  return (
    <div className="relative z-20">
      <Toolbar>
        <SearchField value={search} onChange={setSearch} label="Search by file name" placeholder="File name" className="min-w-40 flex-1 sm:max-w-xs" />
        <Button
          variant="outline"
          size="sm"
          onClick={onTogglePanel}
          aria-expanded={isPanelOpen}
          title={isPanelOpen ? 'Close the filters (F)' : 'Filter by tag, label, verdict, size or folder, and choose what is drawn on the images (F)'}
          className={cn(isPanelOpen && pressed)}
        >
          <SlidersHorizontal />
          Filters
        </Button>
        <MultiTaskSelect tasks={tasks} selectedTaskIds={selectedTaskIds} onChange={setSelectedTaskIds} />
        <Choice label="Annotated or not" value={isAnnotatedFilter === undefined ? '' : String(isAnnotatedFilter)} onChange={(value) => setIsAnnotatedFilter(value === '' ? undefined : value === 'true')}>
          <option value="">Any status</option>
          <option value="true">Annotated</option>
          <option value="false">Not annotated</option>
        </Choice>

        <div className="flex items-center gap-2 sm:ml-auto">
          {/* A phone shows one image a row and has no room for charts beside them. */}
          <div className="hidden items-center gap-2 sm:flex">
            <GridSlider value={gridSize} onChange={onGridSizeChange} />
            <PanelLibrary />
          </div>
          {!bar.objects && <HighlightButton {...highlight} levelsClassName="left-0 sm:left-auto sm:right-0" />}
          <Button variant="outline" size="sm" onClick={onExport} aria-label="Export" title="Export" className="w-9 px-0">
            <Download />
          </Button>
          {onToggleReview && (
            <Button variant={isReviewing ? 'outline' : 'default'} size="sm" onClick={onToggleReview} aria-pressed={isReviewing} title={isReviewing ? 'Leave the review (Esc)' : 'Mark the images that need a fix and approve the rest (R)'} className={cn(isReviewing && pressed)}>
              <ReviewIcon />
              Review
            </Button>
          )}
        </div>
      </Toolbar>

      <FilterBar
        {...bar}
        isReviewing={isReviewing}
        filters={sidebarFilters}
        chips={filterChips(sidebarFilters, { search, selectedTaskIds, selectedJobId, isAnnotated: isAnnotatedFilter }, bar.labels)}
        onRemoveFilter={handleRemoveFilter}
        onRemoveTag={removeSidebarTag}
        onRemoveLabel={toggleLabel}
        onClearAll={handleClearAllFilters}
      />
    </div>
  );
}
