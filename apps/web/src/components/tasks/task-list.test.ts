import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Task } from '../../lib/api-client'
import { assigneesOf, doneImages, filterTasks, groupBySplit, NO_FILTER, NOBODY, peopleOf, pictureBatches, sortTasks, statsOf } from './task-list.ts'

const mira = { id: 'u1', username: 'mira', full_name: 'Mira Lund' }
const jon = { id: 'u2', username: 'jon', full_name: null }

const task = (id: number, change: Partial<Task> = {}): Task => ({
  id, name: `Batch ${id}`, description: null, status: 'in_progress', is_archived: false, assignee_id: null, assignee: null, job_assignees: [], project_id: 1, split: null,
  total_images: 10, annotated_images: 5, created_at: `2026-01-01T00:00:${String(id).padStart(2, '0')}Z`, updated_at: '2026-01-02T00:00:00Z', ...change,
})
const ids = (tasks: Task[]) => tasks.map(({ id }) => id)

test('a task is found by its name, its number and its description', () => {
  const tasks = [task(1, { name: 'Night drive' }), task(2, { description: 'Rain at NIGHT' }), task(3)]
  assert.deepEqual(ids(filterTasks(tasks, { ...NO_FILTER, text: ' night ' })), [1, 2])
  assert.deepEqual(ids(filterTasks(tasks, { ...NO_FILTER, text: '#3' })), [3])
  assert.deepEqual(ids(filterTasks(tasks, NO_FILTER)), [1, 2, 3])
})

test('a person is found through the task and through its jobs, and nobody means neither', () => {
  const tasks = [task(1, { assignee_id: 'u1', assignee: mira }), task(2, { job_assignees: [mira, jon] }), task(3), task(4, { assignee_id: 'u2', assignee: null })]
  assert.deepEqual(ids(filterTasks(tasks, { ...NO_FILTER, person: 'u1' })), [1, 2])
  // Just assigned: the id is there before the name.
  assert.deepEqual(ids(filterTasks(tasks, { ...NO_FILTER, person: 'u2' })), [2, 4])
  assert.deepEqual(ids(filterTasks(tasks, { ...NO_FILTER, person: NOBODY })), [3])
  assert.deepEqual(ids(filterTasks(tasks, { text: 'batch', status: 'approved', person: 'u1' })), [])
})

test('everyone is named once, the assignee first', () => {
  assert.deepEqual(peopleOf(task(1, { assignee: jon, job_assignees: [mira, jon] })), [jon, mira])
  assert.deepEqual(peopleOf(task(1, { job_assignees: undefined })), [])
})

test('a row says who works on a task, and how many more', () => {
  assert.equal(assigneesOf(task(1, { assignee_id: 'u1', assignee: mira, job_assignees: [jon] })), 'assigned to Mira Lund and 1 more')
  assert.equal(assigneesOf(task(1, { job_assignees: [jon] })), 'assigned to jon')
  assert.equal(assigneesOf(task(1)), 'nobody assigned yet')
  // Just assigned: the id is there before the name.
  assert.equal(assigneesOf(task(1, { assignee_id: 'u2' })), 'assigned')
})

test('names are ordered by their numbers, steps by how far they are, and equal ones newest first', () => {
  const tasks = [task(1, { name: 'Batch 10', status: 'approved' }), task(2, { name: 'Batch 9', status: 'assigned' }), task(3, { name: 'batch 9', status: 'in_progress' })]
  assert.deepEqual(ids(sortTasks(tasks, { field: 'name', order: 'asc' })), [3, 2, 1])
  assert.deepEqual(ids(sortTasks(tasks, { field: 'status', order: 'asc' })), [2, 3, 1])
  assert.deepEqual(ids(sortTasks(tasks, { field: 'created_at', order: 'desc' })), [3, 2, 1])
  assert.deepEqual(ids(sortTasks(tasks, { field: 'created_at', order: 'asc' })), [1, 2, 3])
  assert.deepEqual(ids(sortTasks(tasks, { field: 'updated_at', order: 'asc' })), [3, 2, 1])
  assert.deepEqual(ids(tasks), [1, 2, 3])
})

test('finished tasks have all images done, with annotations or not', () => {
  const finished = task(1, { status: 'approved', annotated_images: 3 })
  assert.equal(doneImages(finished), 10)
  assert.equal(doneImages(task(2)), 5)
  assert.deepEqual(ids(sortTasks([finished, task(2), task(3, { total_images: 0, annotated_images: 0 })], { field: 'progress', order: 'desc' })), [1, 2, 3])
  assert.deepEqual(statsOf([{ ...finished, job_count: 2 }, { ...task(2), job_count: 1 }]), { taskCount: 2, imageCount: 20, doneCount: 15, jobCount: 3 })
  assert.equal(statsOf([{ ...finished, job_count: 2 }, task(2)]).jobCount, undefined)
})

test('tasks go under their split, and those without one under null', () => {
  const groups = groupBySplit([task(1, { split: 'val' }), task(2), task(3, { split: 'val' })])
  assert.deepEqual(ids(groups.val), [1, 3])
  assert.deepEqual(ids(groups.null), [2])
  assert.deepEqual(ids(groups.train), [])
})

test('pictures are asked for in batches that do not depend on the order', () => {
  const tasks = [5, 1, 4, 2, 3].map((id) => task(id))
  const batches = pictureBatches(tasks, 2)
  assert.deepEqual(batches.get(1), [1, 2])
  assert.deepEqual(batches.get(4), [3, 4])
  assert.deepEqual(batches.get(5), [5])
  assert.deepEqual([...pictureBatches([...tasks].reverse(), 2)], [...batches])
  assert.equal(pictureBatches([], 2).size, 0)
})
