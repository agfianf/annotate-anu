import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PolygonAnnotation, RectangleAnnotation } from '../types/annotations'
import { asShare, detectionToRectangle, polygonToSegmentation, rectangleToDetection } from './annotation-converter.ts'
import type { DetectionCreate, DetectionResponse } from './api-client'
import { fromDetections } from './detections.ts'

const box = (x: number, y: number, width: number, height: number): RectangleAnnotation => ({ id: '1-a', imageId: 'i', labelId: 'l', type: 'rectangle', x, y, width, height, createdAt: 0, updatedAt: 0 })
const stored = (sent: DetectionCreate, attributes = {}) => ({ ...sent, id: 'row', image_id: 'i', created_at: '2026-01-01', updated_at: '2026-01-01', attributes: { ...sent.attributes, ...attributes } }) as unknown as DetectionResponse

test('a box on the edge can be saved, loaded, edited and saved again', () => {
  for (const [width, height] of [[640, 480], [1920, 1080], [3024, 4032], [1080, 1920]]) {
    for (let x = 0.1; x < width; x += width / 997) {
      const first = rectangleToDetection(box(x, x * height / width, width - x, height - x * height / width), width, height)
      const again = rectangleToDetection(detectionToRectangle(stored(first), width, height), width, height)
      for (const { x_max, y_max } of [first, again]) assert.ok(x_max <= 1 && y_max <= 1 && x_max > 0.999999 && y_max > 0.999999, `${x_max} ${y_max}`)
    }
  }
})

test('only rounding errors are put on the edge, for polygons too', () => {
  const polygon: PolygonAnnotation = { ...box(0, 0, 0, 0), type: 'polygon', points: [{ x: -1e-5, y: 0 }, { x: 100.00001, y: 50 }, { x: 101, y: -1 }] }
  assert.deepEqual(polygonToSegmentation(polygon, 100, 100).polygon, [[0, 0], [1, 0.5], [1.01, -0.01]])
  assert.equal(asShare(-0.5, 100), -0.005)
})

test('a photo whose stored size is not turned like its picture keeps its boxes where they are', () => {
  // Stored 400 x 300, shown 300 x 400: positions are pixels of the picture as shown, as shares of the stored size
  const row = stored({ label_id: 'l', x_min: 0.025, y_min: 0.8, x_max: 0.275, y_max: 0.95 } as DetectionCreate)
  const shown = detectionToRectangle(row, 400, 300)
  assert.deepEqual([shown.x, shown.y, shown.width, shown.height].map(v => Math.round(v * 1e6) / 1e6), [10, 240, 100, 45])
  const sent = rectangleToDetection(shown, 400, 300)
  for (const side of ['x_min', 'y_min', 'x_max', 'y_max'] as const) assert.ok(Math.abs(sent[side] - row[side]) < 1e-12, side)
  // Drawn below the stored height: clearly outside, so it is refused as before instead of being moved
  assert.equal(rectangleToDetection(box(10, 320, 100, 60), 400, 300).y_max, 380 / 300)
})

test('what a model found keeps its ID when it is loaded again', () => {
  const [found] = fromDetections({ boxes: [[1, 1, 20, 20]], masks: [], scores: [0.9], annotationType: 'bbox' }, 'i', 'l')
  assert.equal(detectionToRectangle(stored(rectangleToDetection(found as RectangleAnnotation, 100, 100)), 100, 100).id, found.id)
})

test('the key of a create is not an attribute of the annotation', () => {
  assert.equal(detectionToRectangle(stored(rectangleToDetection(box(1, 1, 2, 2), 10, 10), { createKey: 'k' }), 10, 10).attributes, undefined)
  assert.deepEqual(detectionToRectangle(stored(rectangleToDetection(box(1, 1, 2, 2), 10, 10), { createKey: 'k', plate: 'B 1' }), 10, 10).attributes, { plate: 'B 1' })
})
