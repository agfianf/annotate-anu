import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Annotation, Label } from '../types/annotations'
import { AnnotationStore, invert } from './annotation-store.ts'
import { describeOutcome, together } from './detections.ts'
import { accepting, confidenceBars, countByPercent, decisionsOf, inListOrder, isAtLeast, nextAfter, percentOf, sumFrom, toPredictionItem, toSuggestion, type PredictionRow } from './suggestions.ts'

const row = (id: string, confidence: number | null = 0.9, extra: Partial<PredictionRow> = {}): PredictionRow => ({
  id, run_id: 'run', image_id: 'server', label_id: 'car', x_min: 0.1, y_min: 0.2, x_max: 0.3, y_max: 0.6, polygon: null, confidence, model_id: 'm', model_name: 'Model', created_at: '2026-12-25T00:00:00Z', ...extra,
})
const suggestion = (id: string, confidence: number | null = 0.9, labelId = 'car') => toSuggestion(row(id, confidence, { label_id: labelId }), 'a', 200, 100)
const label = (id: string) => ({ id, name: id, color: '#000000' }) as Label

test('a suggestion lies on the image where the server says, and goes back to the same place', () => {
  const box = suggestion('1')
  assert.equal(box.type, 'rectangle')
  if (box.type !== 'rectangle') return
  assert.deepEqual([box.x, box.y, Math.round(box.width), Math.round(box.height)], [20, 20, 40, 40])
  const item = toPredictionItem(box, 200, 100)!
  assert.ok('x_max' in item && Math.abs(item.x_max - 0.3) < 1e-9)
  const outline = toSuggestion(row('2', 0.5, { polygon: [[0, 0], [1, 0], [0.5, 1]] }), 'a', 200, 100)
  assert.deepEqual(outline.type === 'polygon' && outline.points[2], { x: 100, y: 100 })
})

test('what a model draws beyond the image is cut off', () => {
  const item = toPredictionItem({ ...suggestion('1'), type: 'rectangle', x: -5, y: 90, width: 20, height: 20, confidence: 1.0000001 } as Annotation, 200, 100)!
  assert.ok('x_min' in item)
  if ('x_min' in item) assert.deepEqual([item.x_min, item.y_max, item.confidence], [0, 1, 1])
})

test('percent is rounded down as on the server', () => {
  assert.equal(percentOf({ confidence: 0.799 }), 79)
  assert.equal(percentOf({ confidence: 0.29 }), 29, 'which times 100 is 28.999…')
  assert.equal(isAtLeast({ confidence: 0.8 }, 80), true)
  assert.equal(isAtLeast({}, 0), false, 'a model that does not say')
})

test('accepting makes labels, and one undo takes all of it back', () => {
  const store = new AnnotationStore()
  const list = [suggestion('1'), suggestion('2')]
  store.set('a', list)
  const applied = store.commit(accepting(list, 'truck'))
  const labels = store.get('a')
  assert.equal(labels.length, 2)
  assert.ok(labels.every(a => !a.isSuggestion && a.labelId === 'truck' && a.id !== a.predictionId && a.source === 'model:m'))
  assert.deepEqual([...decisionsOf(applied).values()], ['accepted', 'accepted'])
  assert.deepEqual([...decisionsOf(invert(applied)).values()], ['open', 'open'])
  store.commit(invert(applied))
  assert.deepEqual(store.get('a').map(a => a.id), ['1', '2'])
})

test('deleting a label that was a suggestion rejects it, editing it does not', () => {
  const [, { after }] = accepting([suggestion('1')])
  assert.deepEqual([...decisionsOf([{ before: after, after: null }])], [['1', 'rejected']])
  assert.equal(decisionsOf([{ before: after, after: { ...after!, labelId: 'bus' } }]).size, 0)
  assert.equal(decisionsOf([{ before: suggestion('1'), after: { ...suggestion('1'), isVisible: false } }]).size, 0, 'hiding is no decision')
})

test('the next suggestion is the one below, or the last one left', () => {
  const list = inListOrder([suggestion('1', 0.5), suggestion('2', 0.9, 'truck'), suggestion('3', 0.8), suggestion('4', null)], [label('car'), label('truck')])
  assert.deepEqual(list.map(a => a.id), ['3', '1', '4', '2'])
  assert.equal(nextAfter(list, ['1']), '4')
  assert.equal(nextAfter(list, ['2']), '4')
  assert.equal(nextAfter([list[0]], ['3']), undefined)
})

test('bars and sums count every suggestion once', () => {
  const counts = countByPercent([suggestion('1', 0.3), suggestion('2', 0.849), suggestion('3', 1), suggestion('4', null)])
  const { from, bars } = confidenceBars(counts)
  assert.equal(from, 30)
  assert.equal(bars.length, 14)
  assert.deepEqual([bars[0], bars[10], bars[13]], [1, 1, 1])
  assert.equal(sumFrom(counts, 84), 2)
  assert.equal(confidenceBars(countByPercent([suggestion('1', 0.1)])).bars.length, 20)
})

test('the message says what was new, known and rejected before', () => {
  const total = together([{ found: 5, added: 3, isSuggested: true, rejectedBefore: 1 }, { found: 2, added: 2, isSuggested: true, rejectedBefore: 0 }])
  assert.equal(describeOutcome(total), '5 suggestions, 1 already there, 1 rejected before')
  assert.equal(describeOutcome({ found: 1, added: 1, isSuggested: true }), '1 suggestion')
})
