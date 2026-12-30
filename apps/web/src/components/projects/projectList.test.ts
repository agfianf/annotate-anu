import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Project } from '@/lib/api-client'
import type { ProjectOverview } from '@/lib/previews'
import { applyTagChanges, findProjects, readTags, sortProjects, tagsOf, tagsThatFit, toProjectOrder, withTags } from './projectList.ts'

const project = (id: number, name: string, day: number, description: string | null = null): Project => ({
  id, name, description, readme: null, owner_id: 'u1', is_archived: false, created_at: '2026-01-01T00:00:00Z', updated_at: `2026-01-${String(day).padStart(2, '0')}T00:00:00Z`,
})
const overview = (id: number, done: number, total: number): [number, ProjectOverview] => [
  id, { project_id: id, task_count: 1, total_images: total, annotated_images: done, labels: [], member_count: 0, members: [] },
]
const ids = (projects: Project[]) => projects.map(({ id }) => id)

const LIST = [project(1, 'Batch 10', 3), project(2, 'batch 2', 9), project(3, 'Atlas', 3), project(4, 'Birds', 5, 'Seen from above')]

test('the last changed project comes first, and the newer one of two that changed together', () => {
  assert.deepEqual(ids(sortProjects(LIST, 'changed')), [2, 4, 3, 1])
})

test('work in a project counts as a change to it', () => {
  const worked = overview(1, 1, 2)
  worked[1].changed_at = '2026-02-01T00:00:00Z'
  assert.deepEqual(ids(sortProjects(LIST, 'changed', new Map([worked]))), [1, 2, 4, 3])
})

test('names are ordered as people read them', () => {
  assert.deepEqual(ids(sortProjects(LIST, 'name')), [3, 2, 1, 4])
})

test('the most finished project comes first, those without images or numbers last', () => {
  const overviews = new Map([overview(1, 1, 2), overview(2, 0, 0), overview(3, 90, 100), overview(4, 0, 10)])
  assert.deepEqual(ids(sortProjects(LIST, 'progress', overviews)), [3, 1, 4, 2])
  overviews.delete(3)
  assert.deepEqual(ids(sortProjects(LIST, 'progress', overviews)), [1, 4, 2, 3])
})

test('without any numbers, progress falls back to the last change', () => {
  assert.deepEqual(sortProjects(LIST, 'progress'), sortProjects(LIST, 'changed'))
})

test('sorting leaves the cached list alone', () => {
  const before = ids(LIST)
  sortProjects(LIST, 'name')
  assert.deepEqual(ids(LIST), before)
})

test('an unknown order in the address is the usual one', () => {
  assert.equal(toProjectOrder('name'), 'name')
  assert.equal(toProjectOrder('size'), 'changed')
  assert.equal(toProjectOrder(undefined), 'changed')
})

test('a search looks at the number, the name and the description', () => {
  assert.deepEqual(ids(findProjects(LIST, ' BATCH ')), [1, 2])
  assert.deepEqual(ids(findProjects(LIST, '#3')), [3])
  assert.deepEqual(ids(findProjects(LIST, 'above')), [4])
  assert.equal(findProjects(LIST, '  '), LIST)
  assert.deepEqual(findProjects(LIST, 'null'), [])
})

const TAGGED: Project[] = [
  { ...LIST[0], tags: ['Night', 'client A'] },
  { ...LIST[1], tags: ['night'] },
  { ...LIST[2], tags: ['client A', 'Archive'] },
  LIST[3],
]

test('the most common tag comes first, and capitals do not make another tag', () => {
  assert.deepEqual(tagsOf(TAGGED), [{ tag: 'client A', count: 2 }, { tag: 'Night', count: 2 }, { tag: 'Archive', count: 1 }])
  assert.deepEqual(tagsOf(LIST), [])
})

test('a project needs all of the chosen tags', () => {
  assert.deepEqual(ids(withTags(TAGGED, ['NIGHT'])), [1, 2])
  assert.deepEqual(ids(withTags(TAGGED, ['night', 'client a'])), [1])
  assert.equal(withTags(TAGGED, []), TAGGED)
})

test('a search finds tags too', () => {
  assert.deepEqual(ids(findProjects(TAGGED, 'client')), [1, 3])
})

test('tags in the address can be one, several, or a number', () => {
  assert.deepEqual(readTags(['a', 2]), ['a', '2'])
  assert.deepEqual(readTags('a'), ['a'])
  assert.deepEqual(readTags(undefined), [])
  assert.deepEqual(readTags([{ x: 1 }]), [])
})

test('a card shows the tags that fit on one line, and at least one', () => {
  assert.equal(tagsThatFit([]), 0)
  assert.equal(tagsThatFit(['Night', 'Rain']), 2)
  assert.equal(tagsThatFit(['Client A', 'Traffic']), 1)
  assert.equal(tagsThatFit(['A very long name for a tag', 'B']), 1)
})

test('a change of tags leaves alone what others changed meanwhile', () => {
  // Rain was added and Fog taken away by somebody else
  assert.deepEqual(applyTagChanges(['Night', 'Fog'], ['Night', 'Fog', 'Snow'], ['Night', 'Rain']), ['Night', 'Rain', 'Snow'])
  assert.deepEqual(applyTagChanges(['Night', 'Fog'], ['Fog'], ['Night', 'Fog', 'Rain']), ['Fog', 'Rain'])
  assert.deepEqual(applyTagChanges(['night'], ['Night'], ['night', 'Rain']), ['Night', 'Rain'])
  assert.deepEqual(applyTagChanges([], ['Rain'], ['rain']), ['Rain'])
  assert.deepEqual(applyTagChanges(['Night'], [], ['Night']), [])
})
