import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PolygonAnnotation, RectangleAnnotation } from '../../types/annotations'
import {
  annotationArea, annotationBounds, boxBetween, clipBox, distanceToSegment, insertionIndex, moveAnnotation, overlaps, pointsBounds, withoutRepeats,
} from './geometry.ts'

const image = { width: 100, height: 80 }
const base = { id: 'a', imageId: 'i', labelId: 'l', createdAt: 0, updatedAt: 0 }

test('bounds of points and of nothing', () => {
  assert.deepEqual(pointsBounds([{ x: 5, y: 9 }, { x: -1, y: 2 }, { x: 3, y: 20 }]), { x: -1, y: 2, width: 6, height: 18 })
  assert.deepEqual(pointsBounds([]), { x: 0, y: 0, width: 0, height: 0 })
})

test('area of boxes, polygons in either direction and points', () => {
  assert.equal(annotationArea({ ...base, type: 'rectangle', x: 1, y: 2, width: 5, height: 5 }), 25)
  const points = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 10 }]
  assert.equal(annotationArea({ ...base, type: 'polygon', points }), 50)
  assert.equal(annotationArea({ ...base, type: 'polygon', points: [...points].reverse() }), 50)
  assert.equal(annotationArea({ ...base, type: 'point', x: 1, y: 1 }), 0)
})

test('a box is the same whichever corner it starts from', () => {
  assert.deepEqual(boxBetween({ x: 10, y: 30 }, { x: 4, y: 5 }), { x: 4, y: 5, width: 6, height: 25 })
})

test('touching areas overlap', () => {
  assert.ok(overlaps({ x: 0, y: 0, width: 5, height: 5 }, { x: 5, y: 5, width: 1, height: 1 }))
  assert.ok(!overlaps({ x: 0, y: 0, width: 5, height: 5 }, { x: 5.1, y: 0, width: 1, height: 1 }))
})

test('what lies outside the image is cut off, but at least a pixel stays', () => {
  assert.deepEqual(clipBox({ x: -10, y: 70, width: 30, height: 30 }, image), { x: 0, y: 70, width: 20, height: 10 })
  assert.deepEqual(clipBox({ x: 120, y: 10, width: 10, height: 10 }, image), { x: 120, y: 10, width: 1, height: 10 })
})

test('distance to a segment ends at its ends', () => {
  assert.equal(distanceToSegment({ x: 5, y: 3 }, { x: 0, y: 0 }, { x: 10, y: 0 }), 3)
  assert.equal(distanceToSegment({ x: 13, y: 4 }, { x: 0, y: 0 }, { x: 10, y: 0 }), 5)
  assert.equal(distanceToSegment({ x: 3, y: 4 }, { x: 0, y: 0 }, { x: 0, y: 0 }), 5)
})

test('a new point goes into the nearest edge, also the closing one', () => {
  const square = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }]
  assert.equal(insertionIndex(square, { x: 9, y: 5 }), 2)
  assert.equal(insertionIndex(square, { x: 1, y: 5 }), 4)
})

test('moving keeps the original and cuts at the edges', () => {
  const box: RectangleAnnotation = { ...base, type: 'rectangle', x: 10, y: 10, width: 20, height: 20 }
  const moved = moveAnnotation(box, 75, 0, image)
  assert.deepEqual(annotationBounds(moved), { x: 85, y: 10, width: 15, height: 20 })
  assert.equal(box.x, 10)
  const polygon: PolygonAnnotation = { ...base, type: 'polygon', points: [{ x: 1, y: 1 }, { x: 5, y: 1 }, { x: 5, y: 5 }] }
  assert.deepEqual(moveAnnotation(polygon, -3, 2, image).points, [{ x: 0, y: 3 }, { x: 2, y: 3 }, { x: 2, y: 7 }])
})

test('the second click of a double click is not a point of its own', () => {
  assert.deepEqual(withoutRepeats([{ x: 0, y: 0 }, { x: 9, y: 0 }, { x: 9, y: 9 }, { x: 9.4, y: 9 }]).length, 3)
})
