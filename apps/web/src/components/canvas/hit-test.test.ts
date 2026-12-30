import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Annotation, PolygonAnnotation, RectangleAnnotation } from '../../types/annotations'
import { annotationBounds, overlaps } from './geometry.ts'
import { AnnotationIndex, hitsAnnotation, insideOutline, shownInOne } from './hit-test.ts'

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
  const index = new AnnotationIndex([box('under', 0, 0, 100, 100), box('over', 50, 50, 100, 100)]).without([])
  assert.equal(index.at({ x: 75, y: 75 }, 0)?.id, 'over')
  assert.equal(index.at({ x: 25, y: 25 }, 0)?.id, 'under')
  assert.equal(index.at({ x: 175, y: 25 }, 0), undefined)
})

test('what is left out is neither hit nor found, and the index itself stays whole', () => {
  const index = new AnnotationIndex([box('a', 0, 0, 100, 100), box('b', 50, 50, 100, 100), box('c', 60, 60, 100, 100)])
  const left = index.pick(['c', 'gone', 'b', 'c'])
  assert.deepEqual(left.map(({ id }) => id), ['b', 'c'], 'in drawing order, each once')
  const shown = index.without(left)
  assert.equal(shown.at({ x: 75, y: 75 }, 0)?.id, 'a')
  assert.deepEqual(shown.touching({ x: 0, y: 0, width: 200, height: 200 }).map(({ id }) => id), ['a'])
  assert.deepEqual([shown.get('b'), shown.get('a')?.id, index.get('b')?.id], [undefined, 'a', 'b'])
  assert.deepEqual([shown.isEmpty, index.without(index.annotations).isEmpty, new AnnotationIndex([]).without([]).isEmpty], [false, true, true])
  assert.equal(index.without([]).at({ x: 75, y: 75 }, 0)?.id, 'c')
})

test('only what appears or disappears has to be painted again', () => {
  const [a, b, c] = ['a', 'b', 'c'].map(id => box(id, 0, 0, 10, 10))
  const index = new AnnotationIndex([a, b, c])
  const ids = (before: Annotation[], after: Annotation[], next = index) => [...shownInOne(index.without(before), next.without(after))].map(({ id }) => id).sort()
  assert.deepEqual(ids([], [b]), ['b'])
  assert.deepEqual(ids([b], [c]), ['b', 'c'])
  assert.deepEqual(ids([b], [b]), [])
  const moved = { ...b, x: 5 }
  const next = new AnnotationIndex([a, moved, c])
  assert.deepEqual(ids([b], [moved], next), [], 'a selected shape that moves was not in the picture and is not now')
  assert.equal(shownInOne(index.without([]), next.without([])).size, 2, 'otherwise the old and the new place')
  assert.deepEqual(ids([b], [], next), ['b'])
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
    assert.equal(index.without([]).at(p, 4)?.id, annotations.filter(a => hitsAnnotation(a, p, 4)).at(-1)?.id)
    const area = { ...p, width: random(300), height: random(300) }
    assert.deepEqual(
      index.touching(area),
      annotations.flatMap((a, position) => overlaps(annotationBounds(a), area) ? [position] : []),
    )
  }
})
