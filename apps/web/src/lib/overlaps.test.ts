import assert from 'node:assert/strict'
import { test } from 'node:test'
import { insideOutline } from '../components/canvas/hit-test.ts'
import { outlineArea } from '../components/canvas/geometry.ts'
import type { Annotation, PolygonAnnotation, RectangleAnnotation } from '../types/annotations'
import { findOverlaps, resolveOverlaps, type OverlapOperation } from './overlaps.ts'
import { decisionsOf } from './suggestions.ts'

const common = { imageId: 'image', createdAt: 0, updatedAt: 0 }
const box = (id: string, x: number, y: number, width: number, height: number, labelId = id) => ({ ...common, id, labelId, type: 'rectangle', x, y, width, height }) as RectangleAnnotation
const polygon = (id: string, points: Array<[number, number]>, labelId = id) => ({ ...common, id, labelId, type: 'polygon', points: points.map(([x, y]) => ({ x, y })) }) as PolygonAnnotation
const square = (id: string, x: number, y: number, side: number) => polygon(id, [[x, y], [x + side, y], [x + side, y + side], [x, y + side]])
const pairs = (...shapes: Annotation[]) => findOverlaps(shapes).map(({ kind, smaller, larger }) => `${smaller.id} ${kind} ${larger.id}`)
const area = (annotation: Annotation) => annotation.type === 'rectangle' ? annotation.width * annotation.height : outlineArea((annotation as PolygonAnnotation).points)
const after = (shapes: Annotation[], operation: OverlapOperation) => {
  const result = resolveOverlaps(findOverlaps(shapes), operation)
  const left = new Map(shapes.map(shape => [shape.id, shape]))
  for (const { before, after } of result.changes) {
    if (before) left.delete(before.id)
    if (after) left.set(after.id, after)
  }
  return { ...result, left: [...left.values()] }
}
const near = (actual: number, expected: number, by = 0.5) => assert.ok(Math.abs(actual - expected) <= by, `${actual} is not ${expected}`)

test('tells shapes that overlap, lie inside, touch and stay apart', () => {
  assert.deepEqual(pairs(square('a', 0, 0, 100), square('b', 80, 0, 50)), ['b overlap a'])
  assert.deepEqual(pairs(square('a', 0, 0, 100), box('b', 20, 20, 50, 50)), ['b inside a'])
  assert.deepEqual(pairs(square('a', 0, 0, 100), square('b', 100, 0, 50)), ['b touch a'])
  assert.deepEqual(pairs(square('a', 0, 0, 100), square('b', 100.8, 0, 50)), ['b touch a'])
  assert.deepEqual(pairs(square('a', 0, 0, 100), square('b', 100, 100, 50)), ['b touch a'])
  assert.deepEqual(pairs(square('a', 0, 0, 100), square('b', 102, 0, 50)), [])
  // Their boxes overlap, they do not
  assert.deepEqual(pairs(polygon('a', [[0, 0], [100, 0], [0, 100]]), polygon('b', [[100, 20], [100, 100], [20, 100]])), [])
})

test('says how much is shared, and puts those that share the most first', () => {
  const [first, second] = findOverlaps([box('a', 0, 0, 100, 100), box('b', 50, 0, 60, 100), box('c', 0, 95, 100, 20)])
  assert.deepEqual([first.smaller.id, first.area], ['b', 5000])
  near(first.share, 5 / 6, 1e-6)
  assert.equal(second.smaller.id, 'c')
})

test('finds the same as comparing every box with every other', () => {
  let seed = 7
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647
  const boxes = Array.from({ length: 120 }, (_, i) => box(`${i}`, random() * 900, random() * 900, 10 + random() * 90, 10 + random() * 90))
  let expected = 0
  boxes.forEach((a, i) => boxes.slice(i + 1).forEach(b => {
    const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x), height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
    if (width > 0 && height > 0 && width * height >= 1.5) expected++
  }))
  assert.equal(findOverlaps(boxes).filter(({ kind, area }) => kind !== 'touch' && area >= 1.5).length, expected)
})

test('merging keeps the larger one with its label, and the outline of both', () => {
  const { left, changes } = after([square('a', 0, 0, 100), square('b', 80, 0, 50)], 'merge')
  assert.deepEqual(left.map(({ id, labelId }) => [id, labelId]), [['a', 'a']])
  near(area(left[0]), 10000 + 2500 - 1000)
  assert.equal(changes.length, 2)
})

test('merging boxes makes a box around them, and merging with a polygon a polygon', () => {
  assert.deepEqual(after([box('a', 0, 0, 100, 100), box('b', 80, 50, 50, 80)], 'merge').left.map(({ type, ...a }) => [type, area({ type, ...a } as Annotation)]), [['rectangle', 130 * 130]])
  const [mixed] = after([box('a', 0, 0, 100, 100), square('b', 80, 0, 50)], 'merge').left
  assert.equal(mixed.type, 'polygon')
  near(area(mixed), 11500)
})

test('a chain of shapes becomes one', () => {
  const { left } = after([square('a', 0, 0, 100), square('b', 90, 0, 60), square('c', 140, 0, 40)], 'merge')
  assert.deepEqual(left.map(({ id }) => id), ['a'])
  near(area(left[0]), 10000 + 3600 - 600 + 1600 - 400)
})

test('shapes that only touch become one outline, also across a gap of less than a pixel', () => {
  for (const x of [100, 100.8]) {
    const { left, pieces } = after([square('a', 0, 0, 100), square('b', x, 0, 50)], 'merge')
    assert.equal(left.length, 1)
    assert.equal(pieces, 0)
    near(area(left[0]), 12500, 60)
  }
})

test('cutting takes what is shared from one of the two', () => {
  const shapes = [square('a', 0, 0, 100), square('b', 80, 0, 50)]
  const larger = after(shapes, 'cutLarger').left, smaller = after(shapes, 'cutSmaller').left
  assert.deepEqual(larger.map(({ id }) => id).sort(), ['a', 'b'])
  near(area(larger.find(({ id }) => id === 'a')!), 9000)
  near(area(smaller.find(({ id }) => id === 'b')!), 1500)
  for (const left of [larger, smaller]) assert.ok(findOverlaps(left).every(({ kind }) => kind === 'touch'))
})

test('a box that is cut stays a box where it can, and else becomes a polygon', () => {
  const [a] = after([box('a', 0, 0, 100, 100), box('b', 80, -10, 30, 150)], 'cutLarger').left.filter(({ labelId }) => labelId === 'a')
  assert.equal(a.type, 'rectangle')
  near(area(a), 8000)
  const [corner] = after([box('a', 0, 0, 100, 100), box('b', 80, 80, 50, 50)], 'cutLarger').left.filter(({ labelId }) => labelId === 'a')
  assert.equal(corner.type, 'polygon')
  assert.notEqual(corner.id, 'a')
  near(area(corner), 9600)
})

test('a suggestion stays accepted when its box is cut, as one shape only', () => {
  const bar = { ...box('bar', 0, 40, 200, 20), predictionId: 'suggestion' }
  for (const other of [box('corner', 180, 50, 90, 90), polygon('big', [[70, 0], [180, 0], [180, 100], [80, 100]])]) {
    const { changes } = resolveOverlaps(findOverlaps([bar, other]), 'cutSmaller')
    assert.deepEqual(changes.filter(({ after }) => after?.predictionId).length, 1)
    assert.deepEqual([...decisionsOf(changes)], [['suggestion', 'accepted']])
  }
})

test('what is cut out of the middle leaves a hole', () => {
  const { left } = after([square('a', 0, 0, 100), square('b', 20, 20, 30), square('c', 60, 30, 20)], 'cutLarger')
  const a = left.find(({ id }) => id === 'a') as PolygonAnnotation
  near(area(a), 10000 - 900 - 400)
  assert.deepEqual([[10, 10], [35, 35], [70, 40], [55, 35], [90, 90]].map(([x, y]) => insideOutline(a.points, { x, y })), [true, false, false, true, true])
  assert.deepEqual(findOverlaps(left).map(({ kind }) => kind), ['touch', 'touch'])
})

test('what falls apart becomes several shapes, and splinters go', () => {
  const { left, pieces } = after([polygon('bar', [[0, 40], [200, 40], [200, 60], [0, 60]]), square('big', 80, 0, 100)], 'cutSmaller')
  assert.equal(pieces, 1)
  assert.deepEqual(left.filter(({ labelId }) => labelId === 'bar').map(area).map(Math.round).sort((a, b) => b - a), [1600, 400])
  const thin = after([polygon('bar', [[0, 40], [180.2, 40], [180.2, 60], [0, 60]]), square('big', 80, 0, 100)], 'cutSmaller')
  assert.equal(thin.pieces, 0)
})

test('a shape of which nothing is left goes', () => {
  const { left, emptied } = after([square('a', 0, 0, 100), square('b', 20, 20, 30)], 'cutSmaller')
  assert.deepEqual([left.map(({ id }) => id), emptied], [['a'], 1])
})

test('deleting the smaller one spares what only overlapped with something that goes', () => {
  const { left } = after([square('a', 0, 0, 100), square('b', 90, 0, 60), square('c', 140, 0, 40)], 'deleteSmaller')
  assert.deepEqual(left.map(({ id }) => id), ['a', 'c'])
})
