import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Job, Project, Task } from './api-client'
import { loadMyWork, nextStep, openJobs, type WorkReader } from './my-work.ts'

const ME = 'me'
const project = (id: number, owner = 'other') => ({ id, name: `Project ${id}`, owner_id: owner }) as Project
const task = (id: number, change: Partial<Task> = {}) =>
  ({ id, name: `Task ${id}`, status: 'in_progress', assignee_id: null, job_assignees: [], total_images: 10, annotated_images: 4, ...change }) as Task
const job = (id: number, change: Partial<Job> = {}) =>
  ({ id: String(id), status: 'assigned', assignee_id: ME, rejection_reason: null, updated_at: '2026-01-01T00:00:00Z', ...change }) as Job
const person = (id: string) => ({ id, username: id, full_name: null }) as NonNullable<Task['job_assignees']>[number]
const mine = { job_assignees: [person(ME)] }

/** Answers from these lists and keeps which tasks were read. */
const reader = (tasks: Record<number, Task[]>, jobs: Record<number, Job[]>) => {
  const readTasks: number[] = []
  const read: WorkReader = {
    tasks: async (projectId) => tasks[projectId] ?? [],
    jobs: async (taskId) => {
      readTasks.push(taskId)
      return jobs[taskId] ?? []
    },
  }
  return { read, readTasks }
}
const range = (count: number, from = 1) => Array.from({ length: count }, (_, index) => from + index)
const ids = (items: { job: Job }[]) => items.map((item) => item.job.id)

test('returned work comes first, then the job worked on last, then what was handed out', async () => {
  const { read } = reader(
    { 1: [task(1, mine)] },
    {
      1: [
        job(1),
        job(2, { status: 'in_progress', updated_at: '2026-01-02T00:00:00Z' }),
        job(3, { status: 'in_progress', updated_at: '2026-01-03T00:00:00Z' }),
        job(4, { status: 'in_progress', rejection_reason: 'Too loose' }),
        job(5, { status: 'pending' }),
        job(6),
      ],
    }
  )
  assert.deepEqual(ids((await loadMyWork(read, ME, [project(1)])).next), ['4', '3', '2', '1', '6', '5'])
})

test('finished jobs and the jobs of others are not mine to do', async () => {
  const { read } = reader({ 1: [task(1, mine)] }, { 1: [job(1, { status: 'completed' }), job(2, { assignee_id: 'other' }), job(3)] })
  const work = await loadMyWork(read, ME, [project(1)])
  assert.deepEqual(ids(work.next), ['3'])
  assert.deepEqual(ids(work.toReview), [])
})

test('only the owner of a project is asked to review', async () => {
  const lists = { 1: [task(1, mine)], 2: [task(2, mine)] }
  const { read } = reader(lists, { 1: [job(1, { status: 'completed' })], 2: [job(2, { status: 'review' }), job(3, { status: 'approved' })] })
  assert.deepEqual(ids((await loadMyWork(read, ME, [project(1), project(2, ME)])).toReview), ['2'])
})

test('returned work is found in the last of many tasks', async () => {
  const { read } = reader({ 1: range(20).map((id) => task(id, mine)) }, {
    ...Object.fromEntries(range(19).map((id) => [id, [job(id)]])),
    20: [job(20, { rejection_reason: 'Again, please' })],
  })
  const work = await loadMyWork(read, ME, [project(1)])
  assert.equal(work.next.length, 20)
  assert.equal(work.next[0].job.id, '20')
  assert.deepEqual(work.mayHaveMore, { next: false, toReview: false })
})

test('many finished tasks do not hide an open job in a later one', async () => {
  const finished = range(30).map((id) => task(id, { ...mine, status: 'completed' }))
  const { read } = reader({ 1: [...finished, task(31, mine)] }, { 31: [job(1)] })
  assert.deepEqual(ids((await loadMyWork(read, ME, [project(1)])).next), ['1'])
})

test('a task that holds nothing for this person is not read', async () => {
  const { read, readTasks } = reader({ 1: [task(1), task(2, mine), task(3, { ...mine, total_images: 0 }), task(4, { ...mine, status: 'approved' })] }, {})
  await loadMyWork(read, ME, [project(1)])
  assert.deepEqual(readTasks, [2])
})

test('a task without a list of people is read', async () => {
  const { read } = reader({ 1: [task(1, { job_assignees: undefined })] }, { 1: [job(1)] })
  assert.deepEqual(ids((await loadMyWork(read, ME, [project(1)])).next), ['1'])
})

test('says when there may be more to review than was read', async () => {
  const { read, readTasks } = reader(
    { 1: range(12).map((id) => task(id)) },
    Object.fromEntries(range(12).map((id) => [id, [job(id, { assignee_id: 'other', status: 'completed' })]]))
  )
  const work = await loadMyWork(read, ME, [project(1, ME)])
  assert.equal(readTasks.length, 6)
  assert.equal(work.toReview.length, 6)
  assert.deepEqual(work.mayHaveMore, { next: false, toReview: true })
})

test('says when there may be more jobs than were read', async () => {
  const { read, readTasks } = reader(
    { 1: range(30).map((id) => task(id, mine)) },
    Object.fromEntries(range(30).map((id) => [id, [job(id)]]))
  )
  const work = await loadMyWork(read, ME, [project(1)])
  assert.equal(readTasks.length, 24)
  assert.equal(work.next.length, 24)
  assert.equal(work.mayHaveMore.next, true)
})

test('many jobs of my own do not hide what waits for my review', async () => {
  const tasks = [...range(30).map((id) => task(id, mine)), ...range(20, 31).map((id) => task(id)), task(51, { status: 'completed' })]
  const { read, readTasks } = reader({ 1: tasks }, { 1: [job(1)], 51: range(4, 510).map((id) => job(id, { assignee_id: 'other', status: 'completed' })) })
  const work = await loadMyWork(read, ME, [project(1, ME)])
  assert.deepEqual(ids(work.toReview), ['510', '511', '512', '513'])
  assert.equal(readTasks[24], 51)
  assert.equal(readTasks.length, 30)
})

test('looks further back only while nothing was found', async () => {
  const projects = range(45).map((id) => project(id))
  const late = reader({ 25: [task(1, mine)], 45: [task(2, mine)] }, { 1: [job(1)], 2: [job(2)] })
  const work = await loadMyWork(late.read, ME, projects)
  assert.deepEqual(ids(work.next), ['1'])
  assert.equal(work.scannedProjects, 40)
  assert.equal(work.mayHaveMore.next, true)
  assert.equal((await loadMyWork(reader({}, {}).read, ME, projects)).scannedProjects, 45)
})

test('counts open tasks and images, approved tasks included in the images', async () => {
  const { read } = reader({ 1: [task(1), task(2, { status: 'approved', annotated_images: 10 })], 2: [task(3)] }, {})
  const { openTasks, annotatedImages, totalImages } = await loadMyWork(read, ME, [project(1), project(2)])
  assert.deepEqual([openTasks, annotatedImages, totalImages], [2, 18, 30])
})

test('without projects there is nothing to do and nothing more to find', async () => {
  const work = await loadMyWork(reader({}, {}).read, ME, [])
  assert.deepEqual([work.next, work.toReview, work.scannedProjects], [[], [], 0])
  assert.deepEqual(work.mayHaveMore, { next: false, toReview: false })
})

test('the open jobs of one task are in the same order', () => {
  const jobs = [job(1, { status: 'in_progress' }), job(2, { status: 'approved' }), job(3, { status: 'in_progress', rejection_reason: 'Too loose' }), job(4, { status: 'rejected', rejection_reason: 'Again' })]
  assert.deepEqual(openJobs(jobs).map(({ id }) => id), ['3', '4', '1'])
})

test('names the step after the state of the job', () => {
  assert.equal(nextStep({ status: 'in_progress', rejection_reason: 'Too loose' }), 'Fix')
  assert.equal(nextStep({ status: 'rejected', rejection_reason: 'Too loose' }), 'Fix')
  assert.equal(nextStep({ status: 'in_progress', rejection_reason: null }), 'Continue')
  assert.equal(nextStep({ status: 'assigned', rejection_reason: null }), 'Start')
})
