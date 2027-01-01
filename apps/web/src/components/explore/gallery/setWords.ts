/** What a set is called: the filters that found its images, in the words of the chips above the gallery. */

import type { ExploreFiltersState } from '@/hooks/useExploreFilters';
import type { Tag } from '@/lib/data-management-client';
import { filterChips, type ToolbarFilterValues } from '../toolbar/filterChips';

/** A filter about single boxes and polygons, whose objects the server names as matches. How many an image has is not about one of them. */
const isAboutObjects = (key: string) => /^(box|polygon|object)_/.test(key) && !key.endsWith('_count');

interface SetWords {
  /** All filters. Empty when there is none. */
  name: string;
  /** Those about objects: what the matches on an image have in common. */
  why: string;
}

export function setWords(filters: ExploreFiltersState, toolbar: ToolbarFilterValues, labels: { id: string; name: string }[], tags: Tag[]): SetWords {
  const chips = filterChips(filters, toolbar, labels).map(({ key, label, value }) => ({ key, text: value ? `${label} ${value}` : label }));
  const taggedAs = (mode: 'include' | 'exclude') => tags.filter(({ id }) => filters.tagFilters[id] === mode).map(({ name }) => name);
  const [wanted, unwanted] = [taggedAs('include'), taggedAs('exclude')];
  const shown = Object.entries(filters.labelRanges).map(([id, { min, max }]) => {
    const name = labels.find((label) => label.id === id)?.name ?? 'a deleted label';
    return min > 0 || max < 100 ? `${name} ${min} to ${max}%` : name;
  });
  const about = [...(shown.length > 0 ? [shown.join(' or ')] : []), ...chips.filter(({ key }) => isAboutObjects(key)).map(({ text }) => text)];
  const others = [
    ...(wanted.length > 0 ? [`with ${wanted.join(filters.includeMatchMode === 'AND' ? ' and ' : ' or ')}`] : []),
    ...(unwanted.length > 0 ? [`without ${unwanted.join(', ')}`] : []),
    ...chips.filter(({ key }) => !isAboutObjects(key)).map(({ text }) => text),
  ];
  return { name: [...about, ...others].join(', '), why: about.join(', ') };
}
