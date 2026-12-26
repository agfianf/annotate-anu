import assert from 'node:assert/strict'
import { test } from 'node:test'
import { shapeOf } from './shape.ts'

const IDS = Array.from({ length: 200 }, (_, index) => index + 1)

test('a project always has the same shape', () => {
  assert.deepEqual(shapeOf(7), shapeOf(7))
})

test('no two of many projects have the same shape', () => {
  assert.equal(new Set(IDS.map((id) => JSON.stringify(shapeOf(id)))).size, IDS.length)
})

test('the planes of a shape differ, and the front one is seen to turn, slowly', () => {
  for (const { planes, duration } of IDS.map(shapeOf)) {
    assert.equal(new Set(planes.map(({ outline }) => outline)).size, 3)
    assert.ok(!planes[2].outline.startsWith('circle'))
    assert.ok(duration >= 14)
  }
})
