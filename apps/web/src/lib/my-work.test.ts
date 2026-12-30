import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Job } from './api-client'
import { nextStep, openJobs } from './my-work.ts'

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
