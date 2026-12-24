import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Project } from '@/lib/api-client'
import type { ProjectOverview } from '@/lib/previews'
import { findProjects, howManyFit, LABEL_GAP, MORE_WIDTH, NOTHING_SEEN, seeCards, sortProjects, toProjectOrder } from './projectList.ts'

const project = (id: number, name: string, day: number, description: string | null = null): Project => ({
  id, name, description, readme: null, owner_id: 'u1', is_archived: false, created_at: '2026-01-01T00:00:00Z', updated_at: `2026-01-${String(day).padStart(2, '0')}T00:00:00Z`,
})
const overview = (id: number, done: number, total: number): [number, ProjectOverview] => [
  id, { project_id: id, task_count: 1, total_images: total, annotated_images: done, labels: [], member_count: 0, members: [] },
]
const ids = (projects: Project[]) => projects.map(({ id }) => id)
const near = (...cards: number[]) => cards.map((id) => ({ id, isNear: true }))
const far = (...cards: number[]) => cards.map((id) => ({ id, isNear: false }))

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

test('pictures are asked for in groups that are never too large', () => {
  const { groups } = seeCards(NOTHING_SEEN, near(...Array.from({ length: 60 }, (_, index) => index + 1)), 24)
  assert.deepEqual(groups.map((group) => group.length), [24, 24, 12])
  assert.equal(new Set(groups.flat()).size, 60)
})

test('a project is asked for once, however often its card comes near', () => {
  const first = seeCards(NOTHING_SEEN, near(3, 1), 24)
  assert.deepEqual(first.groups, [[1, 3]])
  const scrolled = seeCards(first, [...far(1), ...near(5)], 24)
  assert.deepEqual([...scrolled.near], [3, 5])
  assert.deepEqual(scrolled.groups, [[1, 3], [5]])
  const back = seeCards(scrolled, [...near(1), ...far(5)], 24)
  assert.deepEqual([...back.near].sort(), [1, 3])
  assert.equal(back.groups, scrolled.groups)
})

test('labels keep room for the number of those that do not fit', () => {
  const two = 100 + LABEL_GAP
  assert.equal(howManyFit([50, 50, 80], two + LABEL_GAP + MORE_WIDTH, 3), 2)
  assert.equal(howManyFit([50, 50, 80], two + LABEL_GAP + MORE_WIDTH - 1, 3), 1)
  // The last one needs no such room.
  assert.equal(howManyFit([50, 50], two, 2), 2)
  assert.equal(howManyFit([50, 50], 1000, 40), 2)
  assert.equal(howManyFit([500, 50], 100, 2), 1)
  assert.equal(howManyFit([], 100, 0), 0)
})
