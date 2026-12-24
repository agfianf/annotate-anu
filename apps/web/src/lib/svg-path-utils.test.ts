import assert from 'node:assert/strict'
import { test } from 'node:test'
import { normalizedBboxToPixels, svgPathToPolygons } from './svg-path-utils.ts'

const unit = { x: 0, y: 0, width: 1, height: 1 }
const flat = (path: string, box = unit) => svgPathToPolygons(path, box).map(part => part.map(({ x, y }) => [x, y]))

test('a path is placed in its box, not in the image', () => {
  const box = normalizedBboxToPixels({ x_min: 0.1, y_min: 0.5, x_max: 0.3, y_max: 1 }, 1000, 200)
  assert.deepEqual(Object.values(box).map(Math.round), [100, 100, 200, 100])
  assert.deepEqual(flat('M 0 0 L 1 0 L 0.5 1 Z', { x: 100, y: 100, width: 200, height: 100 }), [[[100, 100], [300, 100], [200, 200]]])
})

test('absolute and relative commands, repeated steps and short numbers', () => {
  assert.deepEqual(flat('M0,0 4,0 4,3z'), [[[0, 0], [4, 0], [4, 3]]])
  assert.deepEqual(flat('m1 1 h2 v3 l-1-1 H.5 V1e1'), [[[1, 1], [3, 1], [3, 4], [2, 3], [0.5, 3], [0.5, 10]]])
  assert.deepEqual(flat('M0 0C1 1 2 2 3 3S4 4 5 5q1 1 2 2A1 1 0 0 1 9 9'), [[[0, 0], [3, 3], [5, 5], [7, 7], [9, 9]]])
})

test('separate parts stay separate, and a part may start where the last one closed', () => {
  assert.deepEqual(flat('M0 0L1 0L1 1Z m5 5 l1 0 l0 1z'), [[[0, 0], [1, 0], [1, 1]], [[5, 5], [6, 5], [6, 6]]])
  assert.deepEqual(flat(''), [])
  assert.deepEqual(flat('nothing useful'), [])
})
