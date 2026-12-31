import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Job } from '../../lib/api-client'
import { NOBODY } from '../tasks/task-list.ts'
import { findJobs, ofAssignee, sortJobs, stepOf } from './job-list.ts'

const job = (id: number, change: Partial<Job> = {}) =>
  ({ id, status: 'in_progress', assignee_id: null, assignee: null, total_images: 10, annotated_images: 5, updated_at: `2026-01-0${id}T00:00:00Z`, ...change }) as Job
const ids = (jobs: Job[]) => jobs.map(({ id }) => id)
const mira = { assignee_id: 'u1', assignee: { id: 'u1', username: 'mira', full_name: 'Mira Lund' } }

const JOBS = [job(3, { status: 'approved', annotated_images: 1 }), job(1, mira), job(2, { status: 'pending', annotated_images: 0 })]

test('a job is found by its number or its person', () => {
  assert.deepEqual(ids(findJobs(JOBS, '#2')), [2])
  assert.deepEqual(ids(findJobs(JOBS, ' LUND')), [1])
  assert.equal(findJobs(JOBS, ' '), JOBS)
})

test('a person or nobody', () => {
  assert.deepEqual(ids(ofAssignee(JOBS, 'u1')), [1])
  assert.deepEqual(ids(ofAssignee(JOBS, NOBODY)), [3, 2])
  assert.equal(ofAssignee(JOBS, undefined), JOBS)
})

test('jobs go by number, last change, step or how much is done', () => {
  assert.deepEqual(ids(sortJobs(JOBS, 'first')), [1, 2, 3])
  assert.deepEqual(ids(sortJobs(JOBS, 'last')), [3, 2, 1])
  assert.deepEqual(ids(sortJobs(JOBS, 'changed')), [3, 2, 1])
  assert.deepEqual(ids(sortJobs(JOBS, 'status')), [2, 1, 3])
  // An approved job is done, however few of its images had something to mark.
  assert.deepEqual(ids(sortJobs(JOBS, 'least')), [2, 1, 3])
  assert.deepEqual(ids(JOBS), [3, 1, 2])
})

test('the way into a job names what this user does there', () => {
  assert.equal(stepOf(job(1, mira), 'u1', false), 'Continue')
  assert.equal(stepOf(job(1, { ...mira, status: 'assigned' }), 'u1', false), 'Start')
  assert.equal(stepOf(job(1, { ...mira, rejection_reason: 'Two boxes are missing' }), 'u1', false), 'Fix')
  assert.equal(stepOf(job(1, mira), 'u2', true), 'Open')
  assert.equal(stepOf(job(1, mira), undefined, false), 'Open')
  assert.equal(stepOf(job(1, { ...mira, status: 'completed' }), 'u1', false), 'Open')
  assert.equal(stepOf(job(1, { ...mira, status: 'completed' }), 'u2', true), 'Review')
  assert.equal(stepOf(job(1, { ...mira, status: 'approved' }), 'u2', true), 'Open')
})
