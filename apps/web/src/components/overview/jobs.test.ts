import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { VersionsNow } from '@/lib/overview-client'
import { firstName, greetAnnotator, greetMaintainer, greetViewer, latestFirst, type FoundJob } from './jobs.ts'

const me = { id: 'me', name: 'Rina' }
const job = (id: number, change: Partial<FoundJob> = {}): FoundJob => ({
  id, number: 1, task: 'Night', status: 'in_progress', total_images: 50, annotated_images: 30, assignee: me, rejection_reason: null, completed_at: null,
  updated_at: '2027-01-01T00:00:00Z', worked_at: null, worked_by: null, ...change,
})

test('people are greeted by the first word of their name', () => {
  assert.equal(firstName({ full_name: 'Rina Dewi Sari', username: 'rina' }), 'Rina')
  assert.equal(firstName({ full_name: '  Rina ', username: 'rina' }), 'Rina')
  assert.equal(firstName({ full_name: '  ', username: 'rina' }), 'rina')
  assert.equal(firstName({ full_name: null, username: 'rina' }), 'rina')
})

test('a maintainer starts with the review that has waited longest', () => {
  const jobs = [job(1, { status: 'review', completed_at: '2027-01-02T00:00:00Z' }), job(2, { status: 'completed', completed_at: '2026-12-20T00:00:00Z' }), job(3)]
  assert.deepEqual(greetMaintainer(jobs, 'me'), { text: '2 jobs wait for your review.', next: { label: 'Review job 2', jobId: 2 } })
  assert.equal(greetMaintainer(jobs.slice(0, 1), 'me').text, 'Job 1, Night, waits for your review.')
})

test('a maintainer without a review goes on with their own job, or hears that all is well', () => {
  assert.equal(greetMaintainer([job(3)], 'me').next?.label, 'Continue job 3')
  assert.deepEqual(greetMaintainer([job(3)], 'somebody'), { text: 'Nothing waits for your review. Enjoy the quiet.' })
  assert.deepEqual(greetMaintainer([job(3, { status: 'approved' })], 'me'), { text: 'Every job is approved. Well done!' })
  assert.equal(greetMaintainer([], 'me').next, undefined)
})

test('an annotator fixes before going on, and goes on before starting', () => {
  const [given, begun, returned] = [job(1, { status: 'assigned', annotated_images: 0 }), job(2), job(3, { status: 'rejected', rejection_reason: 'The bus has two boxes' })]
  assert.deepEqual(greetAnnotator([given, begun, returned], 'me'), { text: 'Job 3 came back to you: “The bus has two boxes”', next: { label: 'Fix job 3', jobId: 3 } })
  assert.deepEqual(greetAnnotator([given, begun], 'me'), { text: 'Job 2, Night, has 20 images left.', next: { label: 'Continue job 2', jobId: 2 } })
  assert.deepEqual(greetAnnotator([given], 'me'), { text: 'Job 1, Night, is yours: 50 images.', next: { label: 'Start job 1', jobId: 1 } })
  assert.equal(greetAnnotator([job(2, { annotated_images: 50 })], 'me').text, 'Every image of job 2 is annotated. It only has to be sent.')
})

test('a job that came back stays one to fix after it was opened, and the jobs of others are not offered', () => {
  assert.equal(greetAnnotator([job(3, { rejection_reason: 'Too loose' })], 'me').next?.label, 'Fix job 3')
  const others = [job(1, { assignee: null }), job(2, { assignee: { id: 'sam', name: 'Sam' } })]
  assert.equal(greetAnnotator(others, 'me').next, undefined)
  assert.equal(greetAnnotator(others, undefined).next, undefined)
  // Sent, and so no longer theirs to do
  assert.equal(greetAnnotator([job(4, { status: 'completed', rejection_reason: 'Too loose' })], 'me').next, undefined)
})

test('a viewer hears about the newest version', () => {
  const now = (newest: number | null, fresh: number): VersionsNow => ({ newest, since: { new: fresh, changed: 0, same: 9, gone: 0 }, drawn_twice: null })
  assert.equal(greetViewer(now(3, 238)).text, 'The newest version is 3, and 238 images are ready for the next one.')
  assert.equal(greetViewer(now(3, 1)).text, 'The newest version is 3, and 1 image is ready for the next one.')
  assert.equal(greetViewer(now(3, 0)).text, 'The newest version is 3, and it has everything that is approved.')
  assert.match(greetViewer(now(null, 4)).text, /no version yet, and 4 approved images/)
  assert.match(greetViewer(now(null, 0)).text, /first approved images/)
})

test('the last job is the one somebody worked on last, not the one that was renamed last', () => {
  const jobs = [
    job(1, { updated_at: '2027-01-02T10:00:00Z', annotated_images: 0 }),
    job(2, { updated_at: '2026-12-01T00:00:00Z' }),
    job(3, { worked_at: '2026-12-30T00:00:00Z' }),
    job(4, { worked_at: '2026-12-31T00:00:00Z', updated_at: '2026-12-31T00:00:00Z' }),
  ]
  assert.deepEqual(latestFirst(jobs).map(({ id }) => id), [4, 3, 2, 1])
  assert.deepEqual(latestFirst([]), [])
})
