import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FITTED, fittedSize, kept, MOST_ZOOM, zoomedAt } from './zoom.ts'

const frame = { width: 1000, height: 500 }
const fitted = fittedSize(frame, 1)

test('a picture fits into its frame by the side that is short of room', () => {
  assert.deepEqual(fitted, { width: 500, height: 500 })
  assert.deepEqual(fittedSize(frame, 4), { width: 1000, height: 250 })
})

test('what lies below the pointer stays there', () => {
  const point = { x: 60, y: -40 }
  const view = zoomedAt(FITTED, 4, point, frame, fitted)
  assert.equal((point.x - view.x) / view.zoom, point.x)
  assert.equal((point.y - view.y) / view.zoom, point.y)
})

test('the picture never leaves its frame, and zooming out brings it back to the middle', () => {
  assert.deepEqual(kept({ zoom: 4, x: 9999, y: -9999 }, frame, fitted), { zoom: 4, x: 500, y: -750 })
  const far = zoomedAt(FITTED, 99, { x: 200, y: 200 }, frame, fitted)
  assert.equal(far.zoom, MOST_ZOOM)
  assert.deepEqual(zoomedAt(far, 0.2, { x: -300, y: 0 }, frame, fitted), FITTED)
})
