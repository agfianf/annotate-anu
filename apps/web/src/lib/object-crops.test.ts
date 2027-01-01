import assert from 'node:assert/strict'
import { test } from 'node:test'
import { clipOf, pictureSize, shapeOfObject, type ExploreObject } from './object-crops.ts'

const sized = (crop_width: number | null, crop_height: number | null) => ({ crop_width, crop_height })

test('a large object fills its tile, and a small one is enlarged four times at most', () => {
  assert.deepEqual(pictureSize(sized(1000, 500), 114), { width: 100, height: 50 })
  assert.deepEqual(pictureSize(sized(10, 12), 314), { width: 40, height: 48 })
  // A line stays visible
  assert.deepEqual(pictureSize(sized(3000, 2), 114), { width: 100, height: 1 })
})

test('the picture knows better than the size in the database', () => {
  const upright = { width: 160, height: 320 }
  assert.deepEqual(pictureSize(sized(1000, 500), 114, upright), { width: 50, height: 100 })
  assert.deepEqual(pictureSize(sized(null, null), 114, upright), { width: 50, height: 100 })
})

test('the outline is cut out of the picture, and lies on the image where the object is', () => {
  const object = { frame: [0.5, 0.2, 0.7, 0.6], outline: [[10, 25], [90, 25], [50, 100]], label_id: null, label_name: null, label_color: '#000', confidence: null } as unknown as ExploreObject
  assert.equal(clipOf(object), 'polygon(10% 25%,90% 25%,50% 100%)')
  const { left, top, right, bottom } = shapeOfObject(object)
  assert.deepEqual([left, top, right, bottom].map((share) => share.toFixed(3)), ['0.520', '0.300', '0.680', '0.600'])
})
