import assert from 'node:assert/strict'
import { test } from 'node:test'
import { boxesIn, outlineIn } from './moondream.ts'

const bbox = { x_min: 0.1, y_min: 0.5, x_max: 0.3, y_max: 1 }
const rounded = (box: object) => Object.values(box).map(Math.round)

test('boxes are in pixels of the image', () => {
  assert.deepEqual(boxesIn({ objects: [bbox] }, 1000, 200).map(rounded), [[100, 100, 200, 100]])
  assert.deepEqual(boxesIn({ objects: [] }, 1000, 200), [])
})

test('an outline is placed in its box, without the specks beside the object', () => {
  const speck = 'M 0 0 L 0.01 0 L 0.01 0.01 Z'
  const found = outlineIn({ path: `${speck} M 0 0 L 1 0 L 1 1 L 0 1 Z`, bbox }, 1000, 200)
  assert.deepEqual(found?.points.map(rounded), [[100, 100], [300, 100], [300, 200], [100, 200]])
  assert.deepEqual(rounded(found!.box), [100, 100, 200, 100])
})

test('finding nothing is not an outline', () => {
  assert.equal(outlineIn({ path: '', bbox: null }, 1000, 200), null)
  assert.equal(outlineIn({ path: 'M 0 0 L 1 1 Z', bbox: null }, 1000, 200), null)
  assert.equal(outlineIn({ path: '', bbox }, 1000, 200), null)
  assert.equal(outlineIn({ path: 'M 0 0 L 1 1 Z', bbox }, 1000, 200), null)
})
