import assert from 'node:assert/strict'
import { test } from 'node:test'
import { clipOf, placeInTile, shapeOfObject, tileRatioOf, widthsOf, type ExploreObject } from './object-crops.ts'

const sized = (crop_width: number | null, crop_height: number | null, outline: [number, number][] = [[10, 10], [90, 10], [90, 90]]) => ({ crop_width, crop_height, outline })
const square = (side: number) => ({ width: side, height: side })

test('a tile has the shape of the object on black, and of the whole picture otherwise', () => {
  const object = sized(1000, 500, [[10, 10], [90, 10], [90, 90]])
  assert.equal(tileRatioOf(object, false), 2)
  assert.equal(tileRatioOf({ ...object, outline: [[25, 0], [75, 0], [75, 100]] }, true), 1)
  // Lines and points
  assert.equal(tileRatioOf(sized(3000, 2), true), 2.5)
  assert.equal(tileRatioOf(sized(2, 3000), true), 0.4)
  assert.equal(tileRatioOf(sized(1, 1, [[50, 50]]), true), 1)
  assert.equal(tileRatioOf(sized(null, null), false), 1)
})

test('what is seen reaches from edge to edge, however small it is', () => {
  // The picture is 125 px wide, and the object is the 80 % in its middle
  assert.deepEqual(placeInTile(sized(1000, 1000), square(100), true), { left: -12, top: -12, width: 125, height: 125 })
  // At the edge of an image there is nothing around one side
  assert.deepEqual(placeInTile(sized(1000, 1000, [[0, 10], [80, 10], [80, 90]]), square(100), true), { left: 0, top: -12, width: 125, height: 125 })
  assert.deepEqual(placeInTile(sized(10, 10), square(80), true), { left: -10, top: -10, width: 100, height: 100 })
  assert.deepEqual(placeInTile(sized(1000, 500), { width: 200, height: 100 }, false), { left: 0, top: 0, width: 200, height: 100 })
  // Whole pixels make the tile a little too wide, and then no black is left beside the object
  const { left, top, width, height } = placeInTile(sized(1000, 500), { width: 203, height: 100 }, false)
  assert.ok(left <= 0 && top <= 0 && left + width >= 203 && top + height >= 100)
  // A line stays visible in its tile
  assert.deepEqual(placeInTile(sized(3000, 2), { width: 250, height: 100 }, false), { left: 0, top: 50, width: 250, height: 1 })
})

test('the picture knows better than the size in the database', () => {
  const upright = { width: 160, height: 320 }
  for (const object of [sized(1000, 500), sized(null, null)]) assert.deepEqual(placeInTile(object, square(100), false, upright), { left: 25, top: 0, width: 50, height: 100 })
})

test('the tiles of a row end where the row ends', () => {
  const ratios = [0.713, 1.291, 1.07, 0.4, 2.5, 0.933]
  const exact = ratios.reduce((sum, ratio) => sum + ratio * 147.3, 0) + 5 * 6
  assert.equal(widthsOf(ratios, 147.3, 6).reduce((sum, width) => sum + width, 0) + 5 * 6, Math.round(exact))
})

test('the outline is cut out of the picture, and lies on the image where the object is', () => {
  const object = { frame: [0.5, 0.2, 0.7, 0.6], outline: [[10, 25], [90, 25], [50, 100]], label_id: null, label_name: null, label_color: '#000', confidence: null } as unknown as ExploreObject
  assert.equal(clipOf(object), 'polygon(10% 25%,90% 25%,50% 100%)')
  const { left, top, right, bottom } = shapeOfObject(object)
  assert.deepEqual([left, top, right, bottom].map((share) => share.toFixed(3)), ['0.520', '0.300', '0.680', '0.600'])
})
