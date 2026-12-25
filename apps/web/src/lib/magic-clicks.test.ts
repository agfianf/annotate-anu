import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Annotation } from '../types/annotations'
import { isInside, lastObject, type MagicStep } from './magic-clicks.ts'

const outline = (size: number) => [{ x: 0, y: 0 }, { x: size, y: 0 }, { x: 0, y: size }]
const shape = (id: string, size: number) => ({ id, type: 'polygon', points: outline(size) }) as Annotation
const steps: MagicStep[] = [
  { outline: outline(10), clicks: [{ x: 1, y: 1, isPart: true }] },
  { outline: outline(6), clicks: [{ x: 1, y: 1, isPart: true }, { x: 8, y: 1, isPart: false }] },
]

test('tells whether a click is in the outline', () => {
  const u = [[0, 0], [9, 0], [9, 9], [6, 9], [6, 3], [3, 3], [3, 9], [0, 9]].map(([x, y]) => ({ x, y }))
  assert.deepEqual([{ x: 1, y: 8 }, { x: 4, y: 1 }, { x: 4, y: 8 }, { x: 12, y: 1 }].map(p => isInside(p, u)), [true, true, false, false])
})

test('goes on with the clicks of the outline that is there, also after undo', () => {
  assert.equal(lastObject(steps, [shape('other', 99), shape('mine', 6)])?.step, steps[1])
  assert.equal(lastObject(steps, [shape('mine', 10)])?.step, steps[0])
  assert.equal(lastObject(steps, [shape('mine', 10)])?.shape.id, 'mine')
})

test('an object that is gone or was changed by hand is not gone on with', () => {
  assert.equal(lastObject(steps, [shape('mine', 7), { id: 'box', type: 'rectangle', x: 0, y: 0, width: 6, height: 6 } as Annotation]), null)
  assert.equal(lastObject([], [shape('mine', 6)]), null)
})
