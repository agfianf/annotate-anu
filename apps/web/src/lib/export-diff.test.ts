import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Export } from '../types/export'
import { describeChanges, withEarlier } from './export-diff.ts'

const summary = (images: number, splits: Record<string, number> = {}) => ({ image_count: images, annotation_count: 5, class_counts: {}, split_counts: splits })
const item = (id: number, change: Partial<Export> = {}) =>
  ({ id: String(id), status: 'completed', export_mode: 'detection', created_at: `2026-01-0${id}T00:00:00Z`, summary: summary(280), ...change }) as Export

test('an export is compared with the one before it that has numbers', () => {
  const failed = item(3, { status: 'failed', summary: undefined })
  const running = item(5, { status: 'processing', summary: undefined })
  const rows = withEarlier([item(1), item(2, { export_mode: 'segmentation' }), failed, item(4), running])
  assert.deepEqual(rows.map(({ item, before }) => [item.id, before?.id]), [['5', undefined], ['4', '1'], ['3', undefined], ['2', undefined], ['1', undefined]])
})

test('says what changed from the older export to the newer one', () => {
  assert.equal(describeChanges(item(1), item(2)), 'nothing changed')
  assert.equal(describeChanges(item(1, { summary: summary(1) }), item(2, { summary: summary(281) })), '280 more images')
  assert.equal(describeChanges(item(1, { summary: summary(281) }), item(2)), '1 fewer image')
})

test('images that moved between the splits are a change', () => {
  const older = item(1, { summary: summary(280, { train: 200, val: 80 }) })
  assert.equal(describeChanges(older, item(2, { summary: summary(280, { train: 150, val: 130 }) })), 'images moved between splits')
  assert.equal(describeChanges(older, item(2, { summary: summary(290, { train: 210, val: 80 }) })), '10 more images')
})
