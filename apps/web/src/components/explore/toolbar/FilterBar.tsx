/** What the gallery shows: how many images, which filters are on, and what to do with the result. */

import { Bot, Eye, EyeOff, Link as LinkIcon, Maximize2, Minimize2, RefreshCw, X } from '@/components/ui/icons';
import type { ExploreFiltersState } from '@/hooks/useExploreFilters';
import type { Tag } from '@/lib/data-management-client';
import type { ExploreFilterChipKey, FilterChip } from './filterChips';

export interface GalleryResults {
  /** Images that match the filters. */
  matching: number;
  /** How many of them are in the browser so far. */
  loaded: number;
  isLoading: boolean;
  /** The filters changed and the answer is still on its way: the numbers describe the old filters. */
  isPending: boolean;
  isRefreshing: boolean;
}

interface FilterBarProps {
  results: GalleryResults;
  chips: FilterChip[];
  filters: ExploreFiltersState;
  allTags: Tag[];
  labels: { id: string; name: string; color: string }[];
  onRemoveFilter: (key: ExploreFilterChipKey) => void;
  onRemoveTag: (tagId: string) => void;
  onRemoveLabel: (labelId: string) => void;
  onClearAll: () => void;
  selectedCount: number;
  isAllMatchingSelected: boolean;
  onSelectLoaded: () => void;
  onSelectAllMatching: () => void;
  onClearSelection: () => void;
  /** Sends a model over the selected images, or over all that match. Only for those who may start one. */
  onAutoLabel?: () => void;
  onCopyViewLink: () => void;
  onRefresh: () => void;
  /** Without the title of the project, its tabs and the wide menu. */
  isFullView: boolean;
  onToggleFullView: () => void;
  /** Whether bounding boxes or polygons are currently drawn on thumbnails. */
  showOverlays?: boolean;
  onToggleOverlays?: () => void;
  resume?: { filename: string; onResume: () => void };
}

const chipClass = 'inline-flex min-h-7 max-w-full items-center gap-1.5 rounded-full border border-gray-300 bg-white pl-2.5 pr-0.5 text-xs text-gray-800';
const textButton =
  'inline-flex min-h-7 items-center gap-1.5 rounded-md px-2 text-xs font-medium text-brand-800 transition-colors hover:bg-brand-50 disabled:pointer-events-none disabled:opacity-50';

function RemoveButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-900"
    >
      <X className="h-3 w-3" />
    </button>
  );
}

function TagChips({ mode, filters, allTags, onRemoveTag }: Pick<FilterBarProps, 'filters' | 'allTags' | 'onRemoveTag'> & { mode: 'include' | 'exclude' }) {
  const tags = allTags.filter((tag) => filters.tagFilters[tag.id] === mode);
  if (tags.length === 0) return null;
  const match = mode === 'include' ? filters.includeMatchMode : filters.excludeMatchMode;
  const lead = mode === 'include' ? 'With' : 'Without';
  return (
    <>
      <span className="text-xs text-gray-600">{tags.length > 1 ? `${lead} ${match === 'AND' ? 'all of' : 'any of'}` : lead}</span>
      {tags.map((tag) => (
        <span key={tag.id} className={chipClass}>
          <span className="h-2.5 w-2.5 shrink-0 rounded-full border border-black/10" style={{ backgroundColor: tag.color }} />
          <span className={`truncate font-medium ${mode === 'exclude' ? 'line-through decoration-gray-500' : ''}`}>{tag.name}</span>
          <RemoveButton label={`Remove the filter for ${tag.name}`} onClick={() => onRemoveTag(tag.id)} />
        </span>
      ))}
    </>
  );
}

function LabelChips({ filters, labels, onRemoveLabel }: Pick<FilterBarProps, 'filters' | 'labels' | 'onRemoveLabel'>) {
  const ranges = Object.entries(filters.labelRanges);
  if (ranges.length === 0) return null;
  return (
    <>
      <span className="text-xs text-gray-600">{ranges.length > 1 ? 'Shows any of' : 'Shows'}</span>
      {ranges.map(([id, { min, max }]) => {
        // A saved link can name a label that was deleted since.
        const { name, color } = labels.find((label) => label.id === id) ?? { name: 'a deleted label', color: undefined };
        return (
          <span key={id} className={chipClass}>
            <span className="h-2.5 w-2.5 shrink-0 rounded-sm border border-black/10" style={{ backgroundColor: color }} />
            <span className="truncate">
              <span className="font-medium">{name}</span>
              {(min > 0 || max < 100) && ` ${min} to ${max}%`}
            </span>
            <RemoveButton label={`Remove the filter for ${name}`} onClick={() => onRemoveLabel(id)} />
          </span>
        );
      })}
    </>
  );
}

export function FilterBar({
  results, chips, filters, allTags, labels, onRemoveFilter, onRemoveTag, onRemoveLabel, onClearAll, selectedCount, isAllMatchingSelected,
  onSelectLoaded, onSelectAllMatching, onClearSelection, onAutoLabel, onCopyViewLink, onRefresh, isFullView, onToggleFullView, showOverlays, onToggleOverlays, resume,
}: FilterBarProps) {
  const { matching, loaded, isLoading, isPending, isRefreshing } = results;
  const hasFilters = chips.length > 0 || Object.keys(filters.tagFilters).length > 0 || Object.keys(filters.labelRanges).length > 0;
  const noun = matching === 1 ? 'image' : 'images';
  const isAllLoadedSelected = loaded > 0 && selectedCount >= loaded;

  return (
    <div className="flex min-h-10 flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-gray-200 px-3 py-1.5">
      <span
        className={`text-sm font-medium tabular-nums transition-opacity ${isPending ? 'text-gray-600' : 'text-gray-900'}`}
        title={`${loaded.toLocaleString()} loaded so far`}
      >
        {isLoading ? 'Loading images' : isPending ? 'Updating' : `${matching.toLocaleString()} ${noun}${hasFilters ? (matching === 1 ? ' matches' : ' match') : ''}`}
      </span>

      {matching > 0 && !isLoading && (
        <div className="flex flex-wrap items-center">
          {selectedCount > 0 && (
            <button type="button" className={textButton} onClick={onClearSelection}>
              Clear selection
            </button>
          )}
          {!isAllLoadedSelected && (
            <button type="button" className={textButton} disabled={isPending} onClick={onSelectLoaded}>
              {matching > loaded ? `Select the ${loaded.toLocaleString()} loaded` : 'Select all'}
            </button>
          )}
          {matching > loaded && !isAllMatchingSelected && (
            <button type="button" className={textButton} disabled={isPending} onClick={onSelectAllMatching}>
              Select all {matching.toLocaleString()}
            </button>
          )}
          {onAutoLabel && (
            <button type="button" className={textButton} disabled={isPending} onClick={onAutoLabel} title={selectedCount > 0 ? 'Let a model label the selected images' : hasFilters ? 'Let a model label the images that match' : 'Let a model label all images'}>
              <Bot className="h-3.5 w-3.5" />
              Auto-label {(selectedCount || matching).toLocaleString()} {(selectedCount || matching) === 1 ? 'image' : 'images'}
            </button>
          )}
        </div>
      )}

      {hasFilters && (
        <div className="flex min-w-0 flex-wrap items-center gap-1.5" role="group" aria-label="Active filters">
          <TagChips mode="include" filters={filters} allTags={allTags} onRemoveTag={onRemoveTag} />
          <TagChips mode="exclude" filters={filters} allTags={allTags} onRemoveTag={onRemoveTag} />
          <LabelChips filters={filters} labels={labels} onRemoveLabel={onRemoveLabel} />
          {chips.map(({ key, label, value, title, icon: Icon }) => (
            <span key={`${key}:${label}`} className={chipClass} title={title}>
              {Icon && <Icon className="h-3 w-3 shrink-0 text-gray-500" />}
              <span className="max-w-60 truncate">
                <span className="font-medium">{label}</span>
                {value && ` ${value}`}
              </span>
              <RemoveButton label={`Remove the filter ${label}`} onClick={() => onRemoveFilter(key)} />
            </span>
          ))}
          <button type="button" className={textButton} onClick={onClearAll}>
            Clear filters
          </button>
        </div>
      )}

      <div className="ml-auto flex items-center">
        {resume && (
          <button type="button" className={`${textButton} max-w-52`} onClick={resume.onResume} title={`Open ${resume.filename}, where you left off`}>
            <span className="truncate">Resume at {resume.filename}</span>
          </button>
        )}
        {onToggleOverlays && (
          <button
            type="button"
            aria-pressed={showOverlays}
            className={`${textButton} ${showOverlays ? '' : 'text-gray-600'}`}
            onClick={onToggleOverlays}
            title={showOverlays ? 'Hide annotation overlays (A)' : 'Show annotation overlays (A)'}
          >
            {showOverlays ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
            Overlays
          </button>
        )}
        <button type="button" className={textButton} onClick={onCopyViewLink} title="Copy a link that opens the gallery with these filters">
          <LinkIcon className="h-3.5 w-3.5" />
          Copy link
        </button>
        <button type="button" className={textButton} onClick={onRefresh} disabled={isRefreshing} aria-label="Refresh the gallery" title="Refresh the gallery">
          <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin motion-reduce:animate-none' : ''}`} />
        </button>
        <button type="button" className={textButton} onClick={onToggleFullView} title={isFullView ? 'Back to the project (Esc)' : 'More room for the images'}>
          {isFullView ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
          {isFullView ? 'Leave full view' : 'Full view'}
        </button>
      </div>
    </div>
  );
}
