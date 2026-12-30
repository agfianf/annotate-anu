import assert from 'node:assert/strict'
import { test } from 'node:test'
import { boxPath, outlinePath } from './shape-paths.ts'

test('an outline runs the way of the boxes, whichever way it was drawn', () => {
  const clockwise = 'M0 0L1 0L1 1L0 1Z'
  assert.equal(boxPath({ x_min: 0, y_min: 0, x_max: 1, y_max: 1 }), 'M0 0H1V1H0Z')
  assert.equal(outlinePath([[0, 0], [1, 0], [1, 1], [0, 1]]), clockwise)
  assert.equal(outlinePath([[0, 1], [1, 1], [1, 0], [0, 0]]), clockwise)
})

test('an outline without points draws nothing', () => {
  assert.equal(outlinePath([]), '')
  assert.equal(outlinePath(undefined), '')
})
