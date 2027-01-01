import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PolygonAnnotation } from '../../types/annotations'
import { countChosen, NO_POINTS, stillChosen, toggled, withFrame, withoutPoints } from './points.ts'

const polygon = (id: string, points: Array<[number, number]>): PolygonAnnotation => ({ id, imageId: 'i', labelId: 'l', createdAt: 0, updatedAt: 0, type: 'polygon', points: points.map(([x, y]) => ({ x, y })) })
const square = polygon('s', [[0, 0], [10, 0], [10, 10], [0, 10]])
const pentagon = polygon('p', [[20, 0], [30, 0], [35, 5], [30, 10], [20, 10]])

test('points of several polygons go in one step, and three are always left', () => {
  const choice = withFrame(NO_POINTS, [square, pentagon], { x: 5, y: -1, width: 40, height: 7 })
  assert.equal(countChosen(choice), 1 + 3)
  const { changed, tooFew } = withoutPoints([square, pentagon], choice)
  assert.deepEqual(changed.map(({ id, points }) => [id, points.length]), [['s', 3]])
  assert.equal(tooFew, 1)
})

test('a choice ends when its polygon is let go or has another number of points', () => {
  const choice = toggled(toggled(NO_POINTS, square, 1), pentagon, 2)
  assert.equal(stillChosen(choice, [pentagon, square]), choice)
  assert.deepEqual([...stillChosen(choice, [{ ...square, points: square.points.slice(1) }, pentagon]).keys()], ['p'])
  assert.equal(stillChosen(choice, []), NO_POINTS)
  assert.equal(toggled(toggled(NO_POINTS, square, 1), square, 1), NO_POINTS)
})
