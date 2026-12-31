import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Job } from './api-client'
import { byDay, daysWaited, findJobs, longestFirst, nextStep, oldestOf, openJobs, waitedText, waitingFinding, waitingJobs, type WorkItem } from './my-work.ts'

const job = (id: number, change: Partial<Job> = {}) =>
  ({ id: String(id), status: 'assigned', rejection_reason: null, updated_at: '2026-01-01T00:00:00Z', ...change }) as Job

test('returned work comes first, then the job worked on last, then what was handed out', () => {
  const jobs = [
    job(1),
    job(2, { status: 'in_progress', updated_at: '2026-01-02T00:00:00Z' }),
    job(3, { status: 'in_progress', updated_at: '2026-01-03T00:00:00Z' }),
    job(4, { status: 'in_progress', rejection_reason: 'Too loose' }),
    job(5, { status: 'pending' }),
    job(6),
    job(7, { status: 'completed' }),
  ]
  assert.deepEqual(openJobs(jobs).map(({ id }) => id), ['4', '3', '2', '1', '6', '5'])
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

const now = new Date(2026, 11, 31, 9, 0)
/** Changed this many days before `now`, in the zone of whoever runs the test. */
const item = (id: number, daysAgo: number, change: Partial<Job> = {}, project = 'Street scenes'): WorkItem => ({
  job: job(id, { updated_at: new Date(2026, 11, 31 - daysAgo, 8).toISOString(), ...change }),
  task: { id: 1, name: 'Night drive' },
  project: { id: 1, name: project },
})
const ids = (items: { job: Job }[]) => items.map(({ job: { id } }) => id)

test('counts days of the calendar, so a job of last night has waited one day', () => {
  const waited = (...at: [number, number, number, number, number]) => daysWaited({ updated_at: new Date(...at).toISOString() }, now)
  assert.equal(waited(2026, 11, 31, 0, 1), 0)
  assert.equal(waited(2026, 11, 30, 23, 59), 1)
  assert.equal(waited(2026, 11, 23, 23, 0), 8)
  assert.equal(waited(2026, 2, 1, 12, 0), 305)
  assert.equal(waited(2027, 0, 1, 1, 0), 0)
})

test('says how long a job has waited', () => {
  assert.deepEqual([0, 1, 12].map(waitedText), ['waiting since today', 'waiting 1 day', 'waiting 12 days'])
})

test('puts every job into the column of its day, returned work at the bottom', () => {
  const work = { next: [item(1, 2), item(2, 2, { rejection_reason: 'Too loose' }), item(3, 14)], to_review: [item(4, 2), item(5, 90)], has_more_next: false, has_more_to_review: false }
  const jobs = waitingJobs(work, now)
  const days = byDay(jobs)
  assert.equal(days.length, 15)
  assert.deepEqual(days[2].map(({ item, kind }) => [item.job.id, kind]), [['2', 'returned'], ['1', 'todo'], ['4', 'review']])
  assert.deepEqual(days[14].map(({ item }) => item.job.id), ['3', '5'])
  assert.equal(days.flat().length, 5)
  assert.equal(oldestOf(jobs)?.item.job.id, '5')
  assert.equal(oldestOf([]), undefined)
})

test('says how many jobs have waited more than a week, and seven days are not more', () => {
  const says = (days: number[], hasMore = false) => waitingFinding(days, hasMore)
  assert.equal(says([]), 'No job waits for you')
  assert.equal(says([7]), 'Your only job has waited 7 days')
  assert.equal(says([8]), 'Your only job has waited 8 days')
  assert.equal(says([1]), 'Your only job has waited 1 day')
  assert.equal(says([0]), 'Your only job is from today')
  assert.equal(says([0, 7]), 'None of your jobs has waited more than a week')
  assert.equal(says([0, 7, 8]), '1 of your 3 jobs has waited more than a week')
  assert.equal(says([0, 9, 8]), '2 of your 3 jobs have waited more than a week')
  assert.equal(says([9, 8]), 'Both of your jobs have waited more than a week')
  assert.equal(says([9, 8, 30]), 'All 3 of your jobs have waited more than a week')
})

test('does not claim to know about jobs that were not sent', () => {
  assert.equal(waitingFinding([...Array(99).fill(0), 8], true), 'At least 1 of your 100+ jobs has waited more than a week')
  assert.equal(waitingFinding(Array(100).fill(9), true), 'At least 100 of your 100+ jobs have waited more than a week')
  assert.equal(waitingFinding(Array(100).fill(0), true), 'None of the 100 jobs shown has waited more than a week')
})

test('lists returned work first, then what has waited longest', () => {
  assert.deepEqual(ids(longestFirst([item(1, 0), item(2, 5), item(3, 1, { rejection_reason: 'Too loose' }), item(4, 9)])), ['3', '4', '2', '1'])
})

test('finds a job by its number, its task and its project', () => {
  const items = [item(12, 0), item(3, 0, { name: 'Evening' }, 'Solar panels')]
  assert.deepEqual(ids(findJobs(items, '#12')), ['12'])
  assert.deepEqual(ids(findJobs(items, 'solar night')), ['3'])
  assert.deepEqual(ids(findJobs(items, 'evening')), ['3'])
  assert.deepEqual(ids(findJobs(items, ' ')), ['12', '3'])
})
