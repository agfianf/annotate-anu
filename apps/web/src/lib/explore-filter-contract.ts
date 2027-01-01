/**
 * Canonical client-side image filter contract.
 *
 * One definition of which images a filter set selects, shared by the gallery query, the export snapshot, the saved-view URL, and the analytics panels. Before this existed each caller assembled its own subset of `ExploreFilters`, so an export or an analytics panel could describe a different image set from the one on screen.
 *
 * Membership fields only: paging (`page`, `page_size`) and display-only fields (`include_annotations`, and the `include_bboxes` / `include_polygons` geometry flags on `ExploreQueryOptions`) are deliberately outside the contract, because changing them must never change which images match.
 */

import type { ExploreFilters } from './data-management-client';
import type { ExploreFiltersState } from '@/hooks/useExploreFilters';
import type { FilterSnapshot } from '@/types/export';

/**
 * The filters that are a pair of numbers, `<name>_min` and `<name>_max`, both included and each free to be absent. The charts set most of them. Every place that handles filters goes through this list, so a new one needs a name here, in `RANGES` of the chips and in the names of the export, and nothing else.
 *
 * `box_*` and `polygon_*` are about one object: the same box has to meet all of its conditions.
 */
export const RANGE_NAMES = [
  'longer_side', 'aspect_ratio', 'object_count', 'bbox_count', 'polygon_count', 'quality', 'sharpness', 'laplacian', 'brightness', 'contrast', 'colorfulness', 'warmth',
  'uniqueness', 'red', 'green', 'blue', 'box_size', 'box_ratio', 'box_width', 'box_height', 'polygon_size', 'polygon_points', 'polygon_fill',
  'object_size', 'object_red', 'object_green', 'object_blue', 'object_brightness', 'object_contrast', 'object_laplacian', 'object_colorfulness', 'object_warmth',
] as const;

export type RangeName = (typeof RANGE_NAMES)[number];
export type RangeFields = Partial<Record<`${RangeName}_${'min' | 'max'}`, number>>;

export const RANGE_FIELDS = RANGE_NAMES.flatMap((name) => [`${name}_min`, `${name}_max`] as const);

/** Only the ranges, of a state or of a contract, which both keep them under the same names. */
const rangesOf = (source: RangeFields) => Object.fromEntries(RANGE_FIELDS.map((field) => [field, source[field]])) as RangeFields;

/** The filters of the sidebar as the gallery opens. */
export const DEFAULT_FILTERS: ExploreFiltersState = {
  tagFilters: {},
  includeMatchMode: 'OR',
  excludeMatchMode: 'OR',
  labelRanges: {},
  selectedAttributes: {},
  numericRanges: {},
  sizeFilter: [],
};

/** Filter fields that define which images match — excludes paging and display-only fields. */
export type ImageFilterContract = Omit<ExploreFilters, 'page' | 'page_size' | 'include_annotations'>;

/** Membership filters that live on the Explore toolbar rather than in the sidebar's `ExploreFiltersState`. */
export interface ToolbarFilterState {
  search?: string;
  taskIds?: number[];
  jobId?: number;
  isAnnotated?: boolean;
}

/**
 * Exhaustive map of the contract's fields. Typing it as a `Record` of them makes the compiler reject any field added to `ExploreFilters` until it is listed here, so the contract cannot silently fall behind the gallery query.
 */
const IMAGE_FILTER_FIELD_MAP: Record<Exclude<keyof ImageFilterContract, keyof RangeFields>, true> = {
  search: true,
  tag_ids: true,
  excluded_tag_ids: true,
  include_match_mode: true,
  exclude_match_mode: true,
  task_ids: true,
  job_id: true,
  is_annotated: true,
  has_suggestions: true,
  review: true,
  labels: true,
  labels_together: true,
  box_region: true,
  polygon_region: true,
  width_min: true,
  width_max: true,
  height_min: true,
  height_max: true,
  file_size_min: true,
  file_size_max: true,
  filepath_pattern: true,
  filepath_paths: true,
  image_uids: true,
  issues: true,
  formats: true,
  channels: true,
};

/** Every membership field, in a stable alphabetical order so serialisations and query keys are deterministic. */
export const IMAGE_FILTER_FIELDS = [
  ...(Object.keys(IMAGE_FILTER_FIELD_MAP) as (keyof typeof IMAGE_FILTER_FIELD_MAP)[]),
  ...RANGE_FIELDS,
].sort();

/** Fields the API declares as integers; float values from sliders are rounded before they are sent. */
const INTEGER_FIELDS = new Set<keyof ImageFilterContract>([
  'width_min',
  'width_max',
  'height_min',
  'height_max',
  'longer_side_min',
  'longer_side_max',
  'file_size_min',
  'file_size_max',
  'object_count_min',
  'object_count_max',
  'bbox_count_min',
  'bbox_count_max',
  'polygon_count_min',
  'polygon_count_max',
  'polygon_points_min',
  'polygon_points_max',
  'job_id',
]);

/** The state's percentages as the API reads them. A range that leaves nothing out is no range. */
const labelConditions = (labels: ExploreFiltersState['labelRanges']): string[] =>
  Object.entries(labels).map(([id, { min, max }]) => (min === 0 && max === 100 ? id : `${id}:${min / 100}:${max / 100}`));

function labelRanges(conditions: string[] = []): ExploreFiltersState['labelRanges'] {
  return Object.fromEntries(
    conditions.map((condition) => {
      const [id, min = 0, max = 1] = condition.split(':');
      return [id, { min: Math.round(Number(min) * 100), max: Math.round(Number(max) * 100) }];
    })
  );
}

function isEmptyValue(value: unknown): boolean {
  if (value === undefined || value === null || value === '') return true;
  if (Array.isArray(value)) return value.length === 0;
  return typeof value === 'number' && Number.isNaN(value);
}

/** Strip paging/display fields so gallery, export, and analytics describe the same image set. */
export function toFilterContract(filters: ExploreFilters): ImageFilterContract {
  const source = filters as Record<string, unknown>;
  const result: Record<string, unknown> = {};
  for (const field of IMAGE_FILTER_FIELDS) {
    const value = source[field];
    if (isEmptyValue(value)) continue;
    result[field] = value;
  }
  return result as ImageFilterContract;
}

/** Serialise the contract for an analytics or export request body. */
export function filterContractToQuery(filters: ImageFilterContract): Record<string, unknown> {
  const source = toFilterContract(filters) as Record<string, unknown>;
  const query: Record<string, unknown> = {};
  for (const field of IMAGE_FILTER_FIELDS) {
    const value = source[field];
    if (isEmptyValue(value)) continue;
    query[field] =
      typeof value === 'number' && INTEGER_FIELDS.has(field) ? Math.round(value) : value;
  }
  return query;
}

/**
 * Serialise the contract as a query string with repeated keys (`tag_ids=a&tag_ids=b`), which is what FastAPI binds list parameters from. Axios' default array serialisation (`tag_ids[]=a`) does not bind, so every GET that carries filters builds its params through this helper.
 */
export function filterContractToSearchParams(filters: ImageFilterContract): URLSearchParams {
  const params = new URLSearchParams();
  const query = filterContractToQuery(filters);
  for (const field of IMAGE_FILTER_FIELDS) {
    const value = query[field];
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      value.forEach((item) => params.append(field, String(item)));
    } else {
      params.append(field, String(value));
    }
  }
  return params;
}

/** Stable query-key fragment: deterministic ordering, undefined/empty fields dropped. */
export function filterContractKey(filters: ImageFilterContract): string {
  const source = toFilterContract(filters) as Record<string, unknown>;
  const normalised: Record<string, unknown> = {};
  for (const field of IMAGE_FILTER_FIELDS) {
    const value = source[field];
    if (isEmptyValue(value)) continue;
    // Order within a list does not change which images match, so sort it: a re-ordered tag list must reuse the cached result rather than refetch.
    normalised[field] = Array.isArray(value) ? [...value].map(String).sort() : value;
  }
  return JSON.stringify(normalised);
}

/** True when the contract selects a strict subset of the project, i.e. at least one filter is applied. */
export function hasAnyFilter(filters: ImageFilterContract): boolean {
  return Object.keys(toFilterContract(filters)).some(
    (field) => field !== 'include_match_mode' && field !== 'exclude_match_mode'
  );
}

/**
 * The sidebar's state keeps width, height and file size as a pair, so an open side is filled in with the least or the most there can be. Here it opens again: a filter says only what somebody chose. A width fits 4 bytes in the database.
 */
export const MOST_PIXELS = 100_000;
export const MOST_BYTES = Number.MAX_SAFE_INTEGER;
type Pair = { min: number; max: number } | undefined;
export const lowEnd = (pair: Pair) => pair?.min || undefined;
export const highEnd = (pair: Pair, most: number) => (pair && pair.max < most ? pair.max : undefined);

/**
 * Build the canonical contract from the Explore UI's two pieces of filter state. This is the single place gallery queries, the export snapshot, saved views, and analytics requests are derived from.
 *
 * A numeric range is applied or absent, never widened: `widthRange === undefined` emits neither `width_min` nor `width_max`, so clearing a chart removes the constraint from every surface at once. To remove a range, set it to `undefined`: a wide one such as `{ min: 0, max: 10000 }` keeps excluding wider images.
 */
export function buildImageFilterContract(
  state: ExploreFiltersState,
  toolbar: ToolbarFilterState = {}
): ImageFilterContract {
  const includedTagIds = Object.entries(state.tagFilters)
    .filter(([, mode]) => mode === 'include')
    .map(([id]) => id);
  const excludedTagIds = Object.entries(state.tagFilters)
    .filter(([, mode]) => mode === 'exclude')
    .map(([id]) => id);

  return toFilterContract({
    search: toolbar.search || undefined,
    tag_ids: includedTagIds,
    excluded_tag_ids: excludedTagIds,
    include_match_mode: state.includeMatchMode,
    exclude_match_mode: state.excludeMatchMode,
    task_ids: toolbar.taskIds,
    job_id: toolbar.jobId,
    is_annotated: toolbar.isAnnotated,
    has_suggestions: state.hasSuggestions,
    review: state.review,
    labels: labelConditions(state.labelRanges),
    labels_together: state.labels_together,
    box_region: state.box_region,
    polygon_region: state.polygon_region,
    width_min: lowEnd(state.widthRange),
    width_max: highEnd(state.widthRange, MOST_PIXELS),
    height_min: lowEnd(state.heightRange),
    height_max: highEnd(state.heightRange, MOST_PIXELS),
    file_size_min: lowEnd(state.sizeRange),
    file_size_max: highEnd(state.sizeRange, MOST_BYTES),
    filepath_pattern: state.filepathPattern,
    filepath_paths: state.filepathPaths,
    image_uids: state.imageId,
    issues: state.issues,
    formats: state.formats,
    channels: state.channels,
    ...rangesOf(state),
  });
}

/**
 * The export snapshot is the contract. Assigning one to the other here is also the compile-time parity check between `ImageFilterContract` and `FilterSnapshot`: if either side gains a field the other lacks, this stops compiling.
 */
export function filterContractToSnapshot(filters: ImageFilterContract): FilterSnapshot {
  return toFilterContract(filters);
}

/** Read an export/saved-filter snapshot back as the contract. */
export function filterSnapshotToContract(snapshot: FilterSnapshot): ImageFilterContract {
  return toFilterContract(snapshot);
}

/** Restore the sidebar's filter state from a contract (a saved view, a shared URL, an export snapshot). */
export function contractToExploreFiltersState(
  filters: ImageFilterContract
): Partial<ExploreFiltersState> {
  const tagFilters: Record<string, 'include' | 'exclude'> = {};
  filters.tag_ids?.forEach((id) => {
    tagFilters[id] = 'include';
  });
  filters.excluded_tag_ids?.forEach((id) => {
    tagFilters[id] = 'exclude';
  });

  const range = (min: number | undefined, max: number | undefined, most: number) => (min === undefined && max === undefined ? undefined : { min: min ?? 0, max: max ?? most });

  return {
    tagFilters,
    includeMatchMode: filters.include_match_mode ?? 'OR',
    excludeMatchMode: filters.exclude_match_mode ?? 'OR',
    labelRanges: labelRanges(filters.labels),
    hasSuggestions: filters.has_suggestions,
    review: filters.review,
    widthRange: range(filters.width_min, filters.width_max, MOST_PIXELS),
    heightRange: range(filters.height_min, filters.height_max, MOST_PIXELS),
    sizeRange: range(filters.file_size_min, filters.file_size_max, MOST_BYTES),
    filepathPattern: filters.filepath_pattern,
    filepathPaths: filters.filepath_paths,
    imageId: filters.image_uids,
    issues: filters.issues,
    formats: filters.formats,
    channels: filters.channels,
    labels_together: filters.labels_together,
    box_region: filters.box_region,
    polygon_region: filters.polygon_region,
    ...rangesOf(filters),
  };
}

/** Restore the toolbar-held half of the membership filters from a contract. */
export function contractToToolbarFilters(filters: ImageFilterContract): ToolbarFilterState {
  return {
    search: filters.search,
    taskIds: filters.task_ids,
    jobId: filters.job_id,
    isAnnotated: filters.is_annotated,
  };
}
