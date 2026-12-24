import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Annotation, PolygonAnnotation, RectangleAnnotation } from '../../types/annotations'
import { annotationBounds, overlaps } from './geometry.ts'
import { AnnotationIndex, hitsAnnotation, insideOutline } from './hit-test.ts'

const base = { imageId: 'i', labelId: 'l', createdAt: 0, updatedAt: 0 }
const box = (id: string, x: number, y: number, width: number, height: number): RectangleAnnotation => ({ ...base, id, type: 'rectangle', x, y, width, height })
const polygon = (id: string, ...points: Array<[number, number]>): PolygonAnnotation => ({ ...base, id, type: 'polygon', points: points.map(([x, y]) => ({ x, y })) })

test('inside follows the winding rule the canvas fills with', () => {
  // A star: its middle is coloured although an even-odd test would call it outside.
  const star = polygon('s', [50, 0], [80, 95], [2, 36], [98, 36], [20, 95]).points
  assert.ok(insideOutline(star, { x: 50, y: 50 }))
  assert.ok(!insideOutline(star, { x: 50, y: 90 }))
  assert.ok(!insideOutline(star, { x: 5, y: 5 }))
})

test('near the outline counts within the tolerance', () => {
  const triangle = polygon('t', [0, 0], [100, 0], [0, 100])
  assert.ok(!hitsAnnotation(triangle, { x: 52, y: 52 }, 0))
  assert.ok(hitsAnnotation(triangle, { x: 52, y: 52 }, 5))
  assert.ok(!hitsAnnotation(triangle, { x: 80, y: 80 }, 5))
  assert.ok(hitsAnnotation(box('b', 10, 10, 5, 5), { x: 7, y: 12 }, 5))
  assert.ok(!hitsAnnotation(box('b', 10, 10, 5, 5), { x: 4, y: 12 }, 5))
})

test('the last drawn of overlapping shapes is hit', () => {
  const index = new AnnotationIndex([box('under', 0, 0, 100, 100), box('over', 50, 50, 100, 100)])
  assert.equal(index.at({ x: 75, y: 75 }, 0)?.id, 'over')
  assert.equal(index.at({ x: 25, y: 25 }, 0)?.id, 'under')
  assert.equal(index.at({ x: 175, y: 25 }, 0), undefined)
})

test('finds the same as looking at every shape', () => {
  let seed = 7
  const random = (max: number) => (seed = (seed * 16807) % 2147483647) / 2147483647 * max
  const annotations: Annotation[] = Array.from({ length: 400 }, (_, i) => i % 2
    ? box(`${i}`, random(1900) - 20, random(1000) - 20, random(200), random(200))
    : polygon(`${i}`, [random(1900), random(1000)], [random(1900), random(1000)], [random(1900), random(1000)]))
  const index = new AnnotationIndex(annotations)
  for (let i = 0; i < 300; i++) {
    const p = { x: random(2000) - 40, y: random(1100) - 40 }
    assert.equal(index.at(p, 4)?.id, annotations.filter(a => hitsAnnotation(a, p, 4)).at(-1)?.id)
    const area = { ...p, width: random(300), height: random(300) }
    assert.deepEqual(
      index.touching(area),
      annotations.flatMap((a, position) => overlaps(annotationBounds(a), area) ? [position] : []),
    )
  }
})
