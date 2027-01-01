import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PolygonAnnotation } from '../types/annotations'
import { countSimplified, fewerPoints, SIMPLIFY_LEVELS, simplifiedPolygons } from './simplify.ts'

const TOLERANCES = SIMPLIFY_LEVELS.map(({ tolerance }) => tolerance)
const circle = (count: number, radius = 100) => Array.from({ length: count }, (_, i) => ({ x: 200 + radius * Math.cos(i / count * 2 * Math.PI), y: 200 + radius * Math.sin(i / count * 2 * Math.PI) }))
const polygon = (id: string, points: Array<{ x: number; y: number }>, imageId = 'image') => ({ id, imageId, labelId: 'label', type: 'polygon', points, createdAt: 0, updatedAt: 0 }) as PolygonAnnotation

test('a simpler outline has only points of the old one, and never more with the next level', () => {
  const points = circle(400)
  const counts = TOLERANCES.map(tolerance => {
    const fewer = fewerPoints(points, tolerance)!
    assert.ok(fewer.every(point => points.includes(point)))
    return fewer.length
  })
  assert.ok(counts[0] < 100)
  assert.ok(counts[1] <= counts[0] && counts[2] < counts[0])
})

test('an outline without points to spare stays as it is', () => {
  assert.equal(fewerPoints([{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 50, y: 50 }, { x: 0, y: 50 }], 0.01), null)
})

test('something long and thin stays as it is when it would lose much of its area', () => {
  // A strip of 1000 x 4 pixels that is 8 higher in the middle
  assert.equal(fewerPoints([{ x: 0, y: 0 }, { x: 500, y: -8 }, { x: 1000, y: 0 }, { x: 1000, y: 4 }, { x: 0, y: 4 }], 0.02), null)
})

test('the counts of each level are those of what it does, and the examples lose the most', () => {
  const polygons = [polygon('a', circle(40)), polygon('b', circle(400), 'other'), polygon('c', circle(3))]
  const { images, polygons: count, points, levels, examples } = countSimplified(polygons, TOLERANCES)
  assert.deepEqual([images, count, points], [2, 2, 440])
  levels.forEach((level, i) => {
    const changed = simplifiedPolygons(polygons, TOLERANCES[i])
    assert.equal(level.polygons, changed.length)
    assert.equal(level.points, 440 - changed.reduce((sum, { id, points }) => sum + polygons.find(p => p.id === id)!.points.length - points.length, 0))
  })
  assert.equal(examples[0].id, 'b')
  assert.equal(examples[0].after.length, 3)
  assert.ok(Math.abs(Math.min(...examples[0].before.map(([x]) => x))) < 1e-9)
})
