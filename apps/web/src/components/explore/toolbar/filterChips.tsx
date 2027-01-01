/** Turns the active filters into chips. A filter without a chip here could be seen by nobody and removed by nobody. */

import type { ComponentType } from 'react';
import { AlertTriangle, Briefcase, File as FileIcon, FolderOpen, Image as ImageIcon, Lightbulb, Palette, Ratio, Ruler, Search } from '@/components/ui/icons';
import type { ExploreFiltersState } from '@/hooks/useExploreFilters';
import { highEnd, lowEnd, MOST_BYTES, MOST_PIXELS, RANGE_NAMES, type RangeName } from '@/lib/explore-filter-contract';
import { plural } from '@/lib/format';
import { REVIEW_WORDS } from '@/lib/review';
import { ReviewIcon } from '../explore-icons';

/** Identifies one removable filter. Removing a chip clears only this one. */
export type ExploreFilterChipKey =
  | 'search' | 'tags' | 'excludedTags' | 'tasks' | 'job' | 'annotated' | 'suggestions' | 'review'
  | 'width' | 'height' | 'fileSize' | 'issues' | 'formats' | 'channels' | 'filepath' | 'imageUids' | 'labels_together' | 'box_region' | 'polygon_region'
  | RangeName;

export interface FilterChip {
  key: ExploreFilterChipKey;
  label: string;
  value?: string;
  /** The full text, when `label` or `value` is shortened. */
  title?: string;
  icon?: ComponentType<{ className?: string }>;
}

export interface ToolbarFilterValues {
  search: string;
  selectedTaskIds: number[];
  selectedJobId?: number;
  isAnnotated?: boolean;
}

const MEGABYTE = 1024 * 1024;

function fileSizes(min?: number, max?: number): string {
  const [unit, by] = (max ?? min ?? 0) < MEGABYTE ? ['KB', 1024] : ['MB', MEGABYTE];
  return `${range(min, max, (value) => String(Number((value / by).toFixed(unit === 'KB' ? 0 : 2))))} ${unit}`;
}

interface RangeWords {
  name: string;
  format?: (value: number) => string;
  /** Said once, after the last number. */
  unit?: string;
  icon?: FilterChip['icon'];
}

/** An end of a bar is a hair below the next number, so it is rounded. */
const score = (value: number) => String(Number(value.toFixed(3)));
const pixels = (value: number) => Math.round(value).toLocaleString();
const share = (value: number) => String(Math.round(value * 100));

/** What each pair of numbers is called. */
export const RANGES: Record<RangeName, RangeWords> = {
  longer_side: { name: 'Longer side', unit: ' px', icon: Ruler },
  aspect_ratio: { name: 'Aspect ratio', format: score, icon: Ratio },
  quality: { name: 'Quality', format: score },
  sharpness: { name: 'Sharpness score', format: score },
  laplacian: { name: 'Sharpness', format: pixels },
  brightness: { name: 'Brightness', format: score },
  contrast: { name: 'Contrast', format: score },
  colorfulness: { name: 'Colorfulness', format: score },
  warmth: { name: 'Red minus blue', format: score, icon: Palette },
  uniqueness: { name: 'Uniqueness', format: score },
  red: { name: 'Red', format: score, icon: Palette },
  green: { name: 'Green', format: score, icon: Palette },
  blue: { name: 'Blue', format: score, icon: Palette },
  object_count: { name: 'Objects' },
  bbox_count: { name: 'Boxes' },
  polygon_count: { name: 'Polygons' },
  box_size: { name: 'Box size', format: pixels, unit: ' px' },
  box_ratio: { name: 'Box shape', format: score },
  box_width: { name: 'Box width', format: share, unit: '%' },
  box_height: { name: 'Box height', format: share, unit: '%' },
  polygon_size: { name: 'Polygon size', format: pixels, unit: ' px' },
  polygon_points: { name: 'Polygon points' },
  polygon_fill: { name: 'Polygon fill', format: share, unit: '%' },
  object_size: { name: 'Object size', format: pixels, unit: ' px' },
  object_red: { name: 'Object red', format: score, icon: Palette },
  object_green: { name: 'Object green', format: score, icon: Palette },
  object_blue: { name: 'Object blue', format: score, icon: Palette },
  object_brightness: { name: 'Object brightness', format: score },
  object_contrast: { name: 'Object contrast', format: score },
  object_laplacian: { name: 'Object sharpness', format: pixels },
  object_colorfulness: { name: 'Object colorfulness', format: score },
  object_warmth: { name: 'Object red minus blue', format: score, icon: Palette },
};

/** As the chart calls them. */
const CHANNELS: Record<string, string> = { 1: 'Grayscale', 2: 'Grayscale with transparency', 3: 'RGB', 4: 'RGB with transparency' };
const listed = (names: string[]) => names.join(' or ');

const range = (min?: number, max?: number, format = (value: number) => String(value)) => {
  if (min === undefined) return max === undefined ? 'any' : `up to ${format(max)}`;
  if (max === undefined) return `${format(min)} or more`;
  return format(min) === format(max) ? format(min) : `${format(min)} to ${format(max)}`;
};

export function filterChips(filters: ExploreFiltersState, toolbar: ToolbarFilterValues, labels: { id: string; name: string }[] = []): FilterChip[] {
  const chips: FilterChip[] = [];
  const { search, selectedTaskIds, selectedJobId, isAnnotated } = toolbar;

  if (search) chips.push({ key: 'search', label: 'Name', value: search, title: `File name contains ${search}`, icon: Search });
  if (selectedTaskIds.length > 0) chips.push({ key: 'tasks', label: plural(selectedTaskIds.length, 'task') });
  if (selectedJobId !== undefined) chips.push({ key: 'job', label: 'Job', value: `#${selectedJobId}`, icon: Briefcase });
  if (isAnnotated !== undefined) chips.push({ key: 'annotated', label: isAnnotated ? 'Annotated' : 'Not annotated' });

  const { widthRange, heightRange, sizeRange, filepathPattern, filepathPaths, imageId, issues, formats, channels, hasSuggestions, review, labels_together, box_region, polygon_region } = filters;
  if (hasSuggestions !== undefined) chips.push({ key: 'suggestions', label: hasSuggestions ? 'Open suggestions' : 'No open suggestions', icon: Lightbulb });
  if (review?.length) chips.push({ key: 'review', label: review.map((state) => REVIEW_WORDS[state]).join(' or '), icon: ReviewIcon });
  if (widthRange) chips.push({ key: 'width', label: 'Width', value: `${range(lowEnd(widthRange), highEnd(widthRange, MOST_PIXELS), pixels)} px`, icon: Ruler });
  if (heightRange) chips.push({ key: 'height', label: 'Height', value: `${range(lowEnd(heightRange), highEnd(heightRange, MOST_PIXELS), pixels)} px`, icon: Ruler });
  if (sizeRange) chips.push({ key: 'fileSize', label: 'File size', value: fileSizes(lowEnd(sizeRange), highEnd(sizeRange, MOST_BYTES)) });
  if (formats?.length) chips.push({ key: 'formats', label: 'Format', value: listed(formats), icon: FileIcon });
  if (channels?.length) chips.push({ key: 'channels', label: 'Channels', value: listed(channels.map((id) => CHANNELS[id] ?? id)), icon: Palette });
  if (filepathPattern) chips.push({ key: 'filepath', label: 'Path', value: filepathPattern, title: `Path contains ${filepathPattern}`, icon: FolderOpen });
  if (filepathPaths?.length) {
    chips.push({ key: 'filepath', label: plural(filepathPaths.length, 'folder'), title: filepathPaths.join('\n'), icon: FolderOpen });
  }
  if (imageId?.length) chips.push({ key: 'imageUids', label: plural(imageId.length, 'chosen image'), icon: ImageIcon });

  for (const name of RANGE_NAMES) {
    const [min, max] = [filters[`${name}_min`], filters[`${name}_max`]];
    if (min === undefined && max === undefined) continue;
    const { name: label, format, unit = '', icon } = RANGES[name];
    chips.push({ key: name, label, value: range(min, max, format) + unit, icon });
  }
  if (box_region) chips.push({ key: 'box_region', label: 'A box in the chosen area' });
  if (polygon_region) chips.push({ key: 'polygon_region', label: 'A polygon in the chosen area' });
  if (labels_together?.length) {
    const names = labels_together.map((id) => labels.find((label) => label.id === id)?.name ?? 'a deleted label');
    chips.push({ key: 'labels_together', label: names.join(' with '), title: `Images with ${names.join(' and ')}` });
  }
  if (issues?.length) {
    const names = issues.map((issue) => issue.replace(/_/g, ' ')).join(', ');
    chips.push({ key: 'issues', label: 'Quality issues', value: names, title: `Quality issues: ${names}`, icon: AlertTriangle });
  }
  return chips;
}
