import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ExploreFiltersState } from '@/hooks/useExploreFilters';
import type { Tag } from '@/lib/data-management-client';
import { setWords } from './setWords';

const filters = (given: Partial<ExploreFiltersState>) => ({ tagFilters: {}, labelRanges: {}, includeMatchMode: 'OR', excludeMatchMode: 'OR', ...given }) as ExploreFiltersState;
const toolbar = { search: '', selectedTaskIds: [] };
const labels = [{ id: 'c', name: 'car' }, { id: 'b', name: 'bus' }];
const tags = [{ id: 't', name: 'night' }, { id: 'u', name: 'rain' }] as Tag[];

test('a set is called after its filters, and its matches after those about objects', () => {
  assert.deepEqual(setWords(filters({ polygon_size_min: 23, polygon_size_max: 108, polygon_count_min: 2 }), { ...toolbar, search: 'road' }, labels, tags), {
    name: 'Polygon size 23 to 108 px, Name road, Polygons 2 or more',
    why: 'Polygon size 23 to 108 px',
  });
});

test('labels are about objects and tags are not', () => {
  const given = filters({ labelRanges: { c: { min: 0, max: 100 }, b: { min: 0, max: 50 } }, tagFilters: { t: 'include', u: 'exclude' } });
  assert.deepEqual(setWords(given, toolbar, labels, tags), { name: 'car or bus 0 to 50%, with night, without rain', why: 'car or bus 0 to 50%' });
});

test('without filters there is nothing to say', () => {
  assert.deepEqual(setWords(filters({}), toolbar, labels, tags), { name: '', why: '' });
});
