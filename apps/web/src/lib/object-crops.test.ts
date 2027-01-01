import assert from 'node:assert/strict'
import { test } from 'node:test'
import { clipOf, placeInTile, shapeOfObject, type ExploreObject } from './object-crops.ts'

const sized = (crop_width: number | null, crop_height: number | null, outline: [number, number][] = [[10, 10], [90, 10], [90, 90]]) => ({ crop_width, crop_height, outline })
const original = (...[object, tile, natural]: [ReturnType<typeof sized>, number, { width: number; height: number }?]) => placeInTile(object, tile, false, natural)

test('a large object fills its tile, and a small one is enlarged four times at most', () => {
  assert.deepEqual(original(sized(1000, 500), 114), { left: 7, top: 32, width: 100, height: 50 })
  assert.deepEqual(original(sized(10, 12), 314), { left: 137, top: 133, width: 40, height: 48 })
  // A line stays visible
  assert.deepEqual(original(sized(3000, 2), 114), { left: 7, top: 57, width: 100, height: 1 })
})

test('on black the object itself reaches from edge to edge', () => {
  // The picture is 125 px wide, and the object is the 80 % in its middle
  assert.deepEqual(placeInTile(sized(1000, 1000), 100, true), { left: -12, top: -12, width: 125, height: 125 })
  // At the edge of an image there is nothing around one side
  assert.deepEqual(placeInTile(sized(1000, 1000, [[0, 10], [80, 10], [80, 90]]), 100, true), { left: 0, top: -12, width: 125, height: 125 })
  assert.deepEqual(placeInTile(sized(10, 10), 314, true), { left: 137, top: 137, width: 40, height: 40 })
  // A single point has no extent
  assert.deepEqual(placeInTile(sized(1, 1, [[50, 50]]), 114, true), { left: 55, top: 55, width: 4, height: 4 })
})

test('the picture knows better than the size in the database', () => {
  const upright = { width: 160, height: 320 }
  assert.deepEqual(original(sized(1000, 500), 114, upright), { left: 32, top: 7, width: 50, height: 100 })
  assert.deepEqual(original(sized(null, null), 114, upright), { left: 32, top: 7, width: 50, height: 100 })
})

test('the outline is cut out of the picture, and lies on the image where the object is', () => {
  const object = { frame: [0.5, 0.2, 0.7, 0.6], outline: [[10, 25], [90, 25], [50, 100]], label_id: null, label_name: null, label_color: '#000', confidence: null } as unknown as ExploreObject
  assert.equal(clipOf(object), 'polygon(10% 25%,90% 25%,50% 100%)')
  const { left, top, right, bottom } = shapeOfObject(object)
  assert.deepEqual([left, top, right, bottom].map((share) => share.toFixed(3)), ['0.520', '0.300', '0.680', '0.600'])
})
