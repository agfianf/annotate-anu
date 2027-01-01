/** Turns the active filters into chips. A filter without a chip here could be seen by nobody and removed by nobody. */

import type { ComponentType } from 'react';
import { AlertTriangle, Briefcase, FolderOpen, Image as ImageIcon, Lightbulb, Palette, Ratio, Ruler, Search } from '@/components/ui/icons';
import type { ExploreFiltersState } from '@/hooks/useExploreFilters';
import { plural } from '@/lib/format';
import { REVIEW_WORDS } from '@/lib/review';
import { ReviewIcon } from '../explore-icons';

/** Identifies one removable filter. Removing a chip clears only this one. */
export type ExploreFilterChipKey =
  | 'search' | 'tags' | 'excludedTags' | 'tasks' | 'job' | 'annotated' | 'suggestions' | 'review'
  | 'width' | 'height' | 'fileSize' | 'aspectRatio'
  | 'longerSide'
  | 'objectCount' | 'bboxCount' | 'polygonCount'
  | 'quality' | 'sharpness' | 'brightness' | 'contrast' | 'uniqueness'
  | 'issues' | 'red' | 'green' | 'blue' | 'filepath' | 'imageUids';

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

/** The filters that are a plain pair of numbers in the state, `<field>_min` and `<field>_max`. */
const SCORES = [
  ['quality', 'quality', 'Quality', undefined],
  ['sharpness', 'sharpness', 'Sharpness', undefined],
  ['brightness', 'brightness', 'Brightness', undefined],
  ['contrast', 'contrast', 'Contrast', undefined],
  ['uniqueness', 'uniqueness', 'Uniqueness', undefined],
  ['red', 'red', 'Red', Palette],
  ['green', 'green', 'Green', Palette],
  ['blue', 'blue', 'Blue', Palette],
] as const;

const COUNTS = [
  ['objectCount', 'object_count', 'Objects'],
  ['bboxCount', 'bbox_count', 'Boxes'],
  ['polygonCount', 'polygon_count', 'Polygons'],
] as const;

const range = (min?: number, max?: number, format = (value: number) => String(value)) => {
  if (min === undefined) return `up to ${format(max!)}`;
  if (max === undefined) return `${format(min)} or more`;
  return format(min) === format(max) ? format(min) : `${format(min)} to ${format(max)}`;
};

export function filterChips(filters: ExploreFiltersState, toolbar: ToolbarFilterValues): FilterChip[] {
  const chips: FilterChip[] = [];
  const { search, selectedTaskIds, selectedJobId, isAnnotated } = toolbar;

  if (search) chips.push({ key: 'search', label: 'Name', value: search, title: `File name contains ${search}`, icon: Search });
  if (selectedTaskIds.length > 0) chips.push({ key: 'tasks', label: plural(selectedTaskIds.length, 'task') });
  if (selectedJobId !== undefined) chips.push({ key: 'job', label: 'Job', value: `#${selectedJobId}`, icon: Briefcase });
  if (isAnnotated !== undefined) chips.push({ key: 'annotated', label: isAnnotated ? 'Annotated' : 'Not annotated' });

  const { widthRange, heightRange, aspectRatioRange, sizeRange, filepathPattern, filepathPaths, imageId, issues, hasSuggestions, review } = filters;
  if (hasSuggestions !== undefined) chips.push({ key: 'suggestions', label: hasSuggestions ? 'Open suggestions' : 'No open suggestions', icon: Lightbulb });
  if (review?.length) chips.push({ key: 'review', label: review.map((state) => REVIEW_WORDS[state]).join(' or '), icon: ReviewIcon });
  if (widthRange) chips.push({ key: 'width', label: 'Width', value: `${range(widthRange.min, widthRange.max)} px`, icon: Ruler });
  if (heightRange) chips.push({ key: 'height', label: 'Height', value: `${range(heightRange.min, heightRange.max)} px`, icon: Ruler });
  const { longer_side_min, longer_side_max } = filters;
  if (longer_side_min !== undefined || longer_side_max !== undefined) {
    chips.push({ key: 'longerSide', label: 'Longer side', value: `${range(longer_side_min, longer_side_max)} px`, icon: Ruler });
  }
  if (aspectRatioRange) {
    chips.push({ key: 'aspectRatio', label: 'Aspect ratio', value: range(aspectRatioRange.min, aspectRatioRange.max, (value) => value.toFixed(2)), icon: Ratio });
  }
  if (sizeRange) {
    chips.push({ key: 'fileSize', label: 'File size', value: `${range(sizeRange.min, sizeRange.max, (value) => (value / MEGABYTE).toFixed(1))} MB` });
  }
  if (filepathPattern) chips.push({ key: 'filepath', label: 'Path', value: filepathPattern, title: `Path contains ${filepathPattern}`, icon: FolderOpen });
  if (filepathPaths?.length) {
    chips.push({ key: 'filepath', label: plural(filepathPaths.length, 'folder'), title: filepathPaths.join('\n'), icon: FolderOpen });
  }
  if (imageId?.length) chips.push({ key: 'imageUids', label: plural(imageId.length, 'chosen image'), icon: ImageIcon });

  for (const [key, field, label, icon] of SCORES) {
    const min = filters[`${field}_min`];
    const max = filters[`${field}_max`];
    if (min !== undefined || max !== undefined) chips.push({ key, label, value: range(min, max, (value) => value.toFixed(2)), icon });
  }
  if (issues?.length) {
    const names = issues.map((issue) => issue.replace(/_/g, ' ')).join(', ');
    chips.push({ key: 'issues', label: 'Quality issues', value: names, title: `Quality issues: ${names}`, icon: AlertTriangle });
  }
  for (const [key, field, label] of COUNTS) {
    const min = filters[`${field}_min`];
    const max = filters[`${field}_max`];
    if (min !== undefined || max !== undefined) chips.push({ key, label, value: range(min, max) });
  }
  return chips;
}
