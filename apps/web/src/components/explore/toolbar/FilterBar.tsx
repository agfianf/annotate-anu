/** What the gallery shows: how many images, which filters are on, and what to do with the result. */

import { Link } from '@tanstack/react-router';
import { Bot, Edit3, Eye, EyeOff, Link as LinkIcon, Maximize2, Minimize2, RefreshCw, X } from '@/components/ui/icons';
import type { ExploreFiltersState } from '@/hooks/useExploreFilters';
import { ProgressBar } from '@/components/ui/ProgressBar';
import { daysLeftOf, MOST_IMAGES_IN_SET, nameOf } from '@/lib/annotate-set';
import type { ReviewState, Tag } from '@/lib/data-management-client';
import { plural } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { AnnotateSetActions } from '../gallery/useAnnotateSet';
import type { ExploreFilterChipKey, FilterChip } from './filterChips';
import { ViewSwitch } from './ViewSwitch';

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
  /** Opens what the filters found on the annotation page, or the set that was made last. Only for those who may annotate. */
  set?: AnnotateSetActions;
  onCopyViewLink: () => void;
  onRefresh: () => void;
  /** Without the title of the project, its tabs and the wide menu. */
  isFullView: boolean;
  onToggleFullView: () => void;
  /** Whether bounding boxes or polygons are currently drawn on thumbnails. */
  showOverlays?: boolean;
  onToggleOverlays?: () => void;
  resume?: { filename: string; onResume: () => void };
  isReviewing: boolean;
  /** Images or the single objects on them. Without it there is only the gallery. */
  view?: { isObjects: boolean; onChange: (isObjects: boolean) => void };
  /** Set while the objects are shown: then the numbers are theirs, and what is about a selection of images is gone. */
  objects?: { total: number; imageTotal: number; isBlack: boolean; onBlackChange: (isBlack: boolean) => void };
  reviewCounts?: Record<ReviewState, number>;
}

const VIEWS = [
  { value: 'images', name: 'Images', hint: 'The whole images (O)' },
  { value: 'objects', name: 'Objects', hint: 'Every box and polygon on its own (O)' },
] as const;
const GROUNDS = [
  { value: 'black', name: 'Black', hint: 'Everything outside of the object is black (H)' },
  { value: 'original', name: 'Original', hint: 'With what is around the object (H)' },
] as const;

const chipClass = 'inline-flex h-6 max-w-full items-center gap-1.5 rounded-xs border border-rule bg-white pl-2 text-xs text-gray-900';
const textButton =
  'inline-flex h-7 items-center gap-1.5 rounded-xs px-2 text-xs font-medium text-brand-700 transition-colors hover:bg-brand-50 disabled:pointer-events-none disabled:opacity-50';

function RemoveButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className="grid size-6 shrink-0 place-items-center rounded-xs text-gray-600 transition-colors hover:bg-band hover:text-gray-900"
    >
      <X className="size-3" />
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
          <span className="size-2 shrink-0 rounded-[2px]" style={{ backgroundColor: tag.color }} />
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
            <span className="size-2 shrink-0 rounded-[2px]" style={{ backgroundColor: color }} />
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

/** How much of what the filters found has a verdict. */
function ReviewProgress({ counts: { good, needs_fix, unreviewed } }: { counts: Record<ReviewState, number> }) {
  const done = good + needs_fix;
  return (
    <span className="flex items-center gap-3" title={`${good.toLocaleString()} good, ${needs_fix.toLocaleString()} ${needs_fix === 1 ? 'needs' : 'need'} a fix`}>
      <ProgressBar done={done} total={done + unreviewed} className="w-40" />
      <span className="type-figure text-gray-900">{done.toLocaleString()}</span>
      <span className="-ml-1.5 text-xs text-gray-600">reviewed, {unreviewed.toLocaleString()} to go</span>
    </span>
  );
}

export function FilterBar({
  results, chips, filters, allTags, labels, onRemoveFilter, onRemoveTag, onRemoveLabel, onClearAll, selectedCount, isAllMatchingSelected,
  onSelectLoaded, onSelectAllMatching, onClearSelection, onAutoLabel, set, onCopyViewLink, onRefresh, isFullView, onToggleFullView, showOverlays, onToggleOverlays, resume,
  isReviewing, view, objects, reviewCounts,
}: FilterBarProps) {
  const { matching, loaded, isLoading, isPending, isRefreshing } = results;
  const hasFilters = chips.length > 0 || Object.keys(filters.tagFilters).length > 0 || Object.keys(filters.labelRanges).length > 0;
  const noun = matching === 1 ? 'image' : 'images';
  const count = objects
    ? `${plural(objects.total, 'object')} in ${plural(objects.imageTotal, 'image')}`
    : `${matching.toLocaleString()} ${noun}${hasFilters ? (matching === 1 ? ' matches' : ' match') : ''}`;
  // With a selection, the bar over the gallery has it
  const canAnnotate = set && matching > 0 && !isLoading && !isReviewing && selectedCount === 0;
  const isTooMuch = matching > MOST_IMAGES_IN_SET;
  const isAllLoadedSelected = loaded > 0 && selectedCount >= loaded;

  return (
    <div className="flex min-h-10 flex-wrap items-center gap-x-3 gap-y-1 border-b border-rule bg-band px-4 py-1 sm:px-6">
      {view && <ViewSwitch label="What is shown" value={objects ? 'objects' : 'images'} choices={VIEWS} onChange={(value) => view.onChange(value === 'objects')} />}
      <span
        className={cn('text-sm font-medium tabular-nums', isPending ? 'text-gray-600' : 'text-gray-900')}
        title={objects ? undefined : `${loaded.toLocaleString()} loaded so far`}
      >
        {isLoading ? `Loading ${objects ? 'objects' : 'images'}` : isPending ? 'Updating' : count}
      </span>

      {isReviewing && reviewCounts && <ReviewProgress counts={reviewCounts} />}

      {matching > 0 && !isLoading && !isReviewing && !objects && (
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
              <Bot className="size-3.5" />
              Auto-label {(selectedCount || matching).toLocaleString()} {(selectedCount || matching) === 1 ? 'image' : 'images'}
            </button>
          )}
        </div>
      )}

      {canAnnotate && (
        <button
          type="button" className={`${textButton} ${objects ? '' : '-ml-3'}`} disabled={isPending || set.busy !== null} onPointerEnter={set.prepare} onFocus={set.prepare} onClick={() => void set.annotate()}
          title={`${isTooMuch ? `A set holds ${MOST_IMAGES_IN_SET.toLocaleString()} images at most, so these are the first of ${matching.toLocaleString()}. ` : ''}Open them together as a temporary set in a new tab, whatever jobs they are in${set.current ? '. This takes the place of the set before' : ''}`}
        >
          <Edit3 className="size-3.5" />
          Annotate {isTooMuch ? `the first ${MOST_IMAGES_IN_SET.toLocaleString()}` : plural(matching, 'image')}
        </button>
      )}

      {hasFilters && (
        <div className="flex min-w-0 flex-wrap items-center gap-1.5" role="group" aria-label="Active filters">
          <TagChips mode="include" filters={filters} allTags={allTags} onRemoveTag={onRemoveTag} />
          <TagChips mode="exclude" filters={filters} allTags={allTags} onRemoveTag={onRemoveTag} />
          <LabelChips filters={filters} labels={labels} onRemoveLabel={onRemoveLabel} />
          {chips.map(({ key, label, value, title, icon: Icon }) => (
            <span key={`${key}:${label}`} className={chipClass} title={title}>
              {Icon && <Icon className="size-3 shrink-0 text-gray-600" />}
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
        {/* Away while something is selected: the row would break in two and push the images down */}
        {set?.current && !isReviewing && selectedCount === 0 && (
          <Link
            to="/annotation" search={{ setId: set.current.id }} className={textButton}
            title={`The temporary set in its own tab: ${nameOf(set.current)}, ${plural(set.current.entries.length, 'image')}, kept for ${plural(daysLeftOf(set.current), 'more day')}`}
            onClick={event => {
              // With a key held down, the browser opens it the way that was asked for
              if (event.ctrlKey || event.metaKey || event.shiftKey || !set.current) return;
              event.preventDefault();
              set.open(set.current.id);
            }}
          >
            <Edit3 className="size-3.5" />
            Back to the set ({set.current.entries.length.toLocaleString()})
          </Link>
        )}
        {resume && (
          <button type="button" className={`${textButton} max-w-52`} onClick={resume.onResume} title={`Open ${resume.filename}, where you left off`}>
            <span className="truncate">Resume at {resume.filename}</span>
          </button>
        )}
        {objects && <ViewSwitch label="Around the object" value={objects.isBlack ? 'black' : 'original'} choices={GROUNDS} onChange={(value) => objects.onBlackChange(value === 'black')} />}
        {onToggleOverlays && !objects && (
          <button
            type="button"
            aria-pressed={showOverlays}
            className={`${textButton} ${showOverlays ? '' : 'text-gray-600'}`}
            onClick={onToggleOverlays}
            title={showOverlays ? 'Hide annotation overlays (A)' : 'Show annotation overlays (A)'}
          >
            {showOverlays ? <Eye className="size-3.5" /> : <EyeOff className="size-3.5" />}
            Overlays
          </button>
        )}
        <button type="button" className={textButton} onClick={onCopyViewLink} title="Copy a link that opens the gallery with these filters">
          <LinkIcon className="size-3.5" />
          Copy link
        </button>
        <button type="button" className={textButton} onClick={onRefresh} disabled={isRefreshing} aria-label="Refresh the gallery" title="Refresh the gallery">
          <RefreshCw className={`size-3.5 ${isRefreshing ? 'animate-spin motion-reduce:animate-none' : ''}`} />
        </button>
        <button type="button" className={textButton} onClick={onToggleFullView} title={isFullView ? 'Back to the project (Esc)' : 'More room for the images'}>
          {isFullView ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}
          {isFullView ? 'Leave full view' : 'Full view'}
        </button>
      </div>
    </div>
  );
}
