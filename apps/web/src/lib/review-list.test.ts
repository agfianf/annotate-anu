import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ListedVerdict, QCSession, VerdictItem } from './qc-client'
import { batchesOf, countInTab, filterReviews, itemOf, labelsOn, leftText, progressOf, readResults, verdictText, type ResultsStart } from './review-list.ts'

const review = (change: Partial<QCSession> = {}): QCSession => ({
  id: 'a', project_id: 1, name: 'Batch 2 check', mode: 'instance', job_id: 110, config: { replicas: 1, agreement_threshold: 0.6, max_votes: 3 }, created_by: null, created_at: '2026-12-20T10:00:00Z',
  stats: { by_verdict: { good: 118, refine: 14, bad: 4, disputed: 4 }, reviewed: 140, settled: 140, disputed: 4, avg_agreement: 1 },
  total_items: 196, ...change,
})
const stats = (reviewed: number) => ({ ...review().stats!, reviewed })
const result = (key: string): VerdictItem => ({ item_key: key, verdict: 'refine', image_id: key, job_id: 1, filename: key, s3_key: key, crop_url: null })

test('how far a review is', () => {
  assert.deepEqual(progressOf(review()), { judged: 140, total: 196, left: 56, toSettle: 0, isFinished: false })
  assert.deepEqual(progressOf(review({ stats: stats(196) })), { judged: 196, total: 196, left: 0, toSettle: 0, isFinished: true })
  assert.deepEqual(progressOf(review({ stats: stats(200) })), { judged: 200, total: 200, left: 0, toSettle: 0, isFinished: true })
  assert.equal(progressOf(review({ stats: stats(0), total_items: 0 })).isFinished, false)
})

test('a review of crops never mixes crops and images', () => {
  const crops = review({ mode: 'roi' })
  assert.deepEqual(progressOf(crops), { judged: 140, total: null, left: null, toSettle: 0, isFinished: false })
  assert.deepEqual(progressOf(crops, 212), { judged: 140, total: 212, left: 72, toSettle: 0, isFinished: false })
  assert.equal(progressOf(crops, 140).isFinished, true)
  assert.deepEqual(progressOf({ ...crops, total_crops: 150 }), { judged: 140, total: 150, left: 10, toSettle: 0, isFinished: false })
  assert.equal(progressOf({ ...crops, total_crops: 0, stats: stats(0) }).isFinished, false)
})

test('a review is not finished while other reviewers are wanted', () => {
  const two = { replicas: 2, agreement_threshold: 0.6, max_votes: 3 }
  const waiting = progressOf(review({ config: two, stats: { ...stats(196), settled: 190 } }))
  assert.deepEqual([waiting.left, waiting.toSettle, waiting.isFinished, leftText(waiting)], [0, 6, false, '6 need another verdict'])
  assert.equal(leftText(progressOf(review({ config: two, stats: { ...stats(196), settled: 195 } }))), '1 needs another verdict')
  const done = progressOf(review({ config: two, stats: { ...stats(196), settled: 196 } }))
  assert.deepEqual([done.isFinished, leftText(done)], [true, 'All done'])
  // With one reviewer the first verdict is enough, also when a second one disagrees.
  assert.equal(progressOf(review({ stats: { ...stats(196), settled: 195 } })).isFinished, true)
  assert.equal(leftText(progressOf(review())), '56 left')
})

test('needs work holds everything but the good ones', () => {
  assert.equal(countInTab(review().stats, 'needs'), 22)
  assert.equal(countInTab(undefined, 'good'), 0)
})

test('reviews are found by their name, project and job', () => {
  const found = (text: string, project?: number) => filterReviews([review()], text, project, () => 'Street scenes').length
  assert.deepEqual([found(''), found('batch'), found(' STREET '), found('#110'), found('cells'), found('', 1), found('', 2)], [1, 1, 1, 1, 0, 1, 0])
})

test('pictures are asked for in batches', () => {
  const batches = batchesOf(['a', 'b', 'c'], 2)
  assert.deepEqual([batches.get('a'), batches.get('b'), batches.get('c')], [['a', 'b'], ['a', 'b'], ['c']])
})

test('verdict and reason in one line', () => {
  assert.equal(verdictText('Refine', 'Loose outline'), 'Refine: loose outline')
  assert.equal(verdictText('Bad', null), 'Bad')
})

test('labels on an image, the most frequent first', () => {
  const shape = (name: string | null) => ({ id: '1', type: 'bbox' as const, label_id: name, label_name: name, label_color: '#fff', confidence: null })
  const item = { ...itemOf({ ...result('a'), picture: { id: 'a', filename: 'a', width: 4, height: 3, thumbnail_url: null, annotation_summary: null } })!, shapes: [shape('Van'), shape('Car'), shape(null), shape('Car')] }
  assert.deepEqual(labelsOn(item).map(({ name, count }) => `${name} ${count}`), ['Car 2', 'No label 1', 'Van 1'])
})

async function readAll(read: Parameters<typeof readResults>[0], verdicts: ListedVerdict[]) {
  const keys: string[] = []
  for (let start: ResultsStart | undefined, first = true; first || start; first = false) {
    const page = await readResults(read, verdicts, start)
    keys.push(...page.items.map((item) => item.item_key))
    start = page.next
  }
  return keys
}
const LISTS: Record<ListedVerdict, string[]> = { refine: ['r1', 'r2', 'r3'], bad: [], disputed: ['d1'], good: ['g1', 'g2'] }

test('several verdicts in one list', async () => {
  const read = async (verdicts: ListedVerdict[], offset: number) => {
    const all = verdicts.flatMap((verdict) => LISTS[verdict])
    return { items: all.slice(offset, offset + 2).map(result), total: all.length, reasons: [] }
  }
  assert.deepEqual(await readAll(read, ['refine', 'bad', 'disputed']), ['r1', 'r2', 'r3', 'd1'])
})

test('an older server answers only for the last verdict it is asked for, so they are read one by one', async () => {
  const read = async (verdicts: ListedVerdict[], offset: number) => {
    const all = LISTS[verdicts.at(-1)!]
    return { items: all.slice(offset, offset + 2).map(result), total: all.length }
  }
  assert.deepEqual(await readAll(read, ['refine', 'bad', 'disputed']), ['r1', 'r2', 'r3', 'd1'])
  assert.deepEqual(await readAll(read, ['good']), ['g1', 'g2'])
  assert.deepEqual(await readAll(read, ['bad']), [])
})
