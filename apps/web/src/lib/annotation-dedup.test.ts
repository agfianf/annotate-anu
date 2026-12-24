import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Annotation } from '../types/annotations'
import { withoutKnown } from './annotation-dedup.ts'

const shared = { imageId: 'image', labelId: 'person', createdAt: 0, updatedAt: 0 }
const box = (id: string, x: number, y: number, width: number, height: number, labelId = 'person'): Annotation => ({ ...shared, labelId, id, type: 'rectangle', x, y, width, height })
const outline = (id: string, points: Array<[number, number]>): Annotation => ({ ...shared, id, type: 'polygon', points: points.map(([x, y]) => ({ x, y })) })
const ids = (annotations: Annotation[]) => annotations.map(a => a.id)

test('a result that is there already is left out, also when it moved by a pixel', () => {
  assert.deepEqual(ids(withoutKnown([box('new', 101, 100, 200, 100), box('other', 500, 100, 200, 100)], [box('old', 100, 100, 200, 100)])), ['other'])
})

test('another label, another kind of shape and a small thing inside a big one are kept', () => {
  const known = [box('old', 100, 100, 200, 100)]
  assert.deepEqual(ids(withoutKnown([box('label', 100, 100, 200, 100, 'car'), outline('mask', [[100, 100], [300, 100], [300, 200], [100, 200]]), box('inside', 150, 120, 40, 40)], known)), ['label', 'mask', 'inside'])
})

test('outlines have to fill the same box to about the same part', () => {
  const known = [outline('old', [[0, 0], [100, 0], [100, 100], [0, 100]])]
  const nearly = outline('nearly', [[1, 0], [100, 1], [99, 100], [0, 99]])
  const triangle = outline('triangle', [[0, 0], [100, 0], [0, 100]])
  assert.deepEqual(ids(withoutKnown([nearly, triangle], known)), ['triangle'])
})
