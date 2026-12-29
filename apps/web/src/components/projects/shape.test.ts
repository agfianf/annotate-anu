import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PATTERN_NAMES, shapeOf } from './shape.ts'

const IDS = Array.from({ length: 200 }, (_, index) => index + 1)

test('a project always has the same picture', () => {
  assert.deepEqual(shapeOf(7), shapeOf(7))
})

test('no two of many projects have the same picture', () => {
  assert.equal(new Set(IDS.map((id) => JSON.stringify(shapeOf(id)))).size, IDS.length)
})

test('projects made one after another differ in pattern and color, and every pattern is used', () => {
  for (const id of IDS) {
    assert.notEqual(shapeOf(id).pattern, shapeOf(id + 1).pattern)
    assert.notEqual(shapeOf(id).ground, shapeOf(id + 1).ground)
  }
  assert.equal(new Set(IDS.map((id) => shapeOf(id).pattern)).size, PATTERN_NAMES.length)
})

test('every picture is complete, and its front moves slowly', () => {
  for (const { back, front, motion, duration } of IDS.map(shapeOf)) {
    assert.ok(back && front)
    assert.doesNotMatch(back + front, /NaN|undefined|Infinity/)
    assert.ok(duration >= (motion === 'turn' ? 24 : 5))
  }
})
