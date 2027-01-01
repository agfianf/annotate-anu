import assert from 'node:assert/strict'
import { test } from 'node:test'
import { edgeSpeed, halfAt } from '../../../lib/tile-drag.ts'
import { gridFor, indexAt, moveBy } from './gallery.ts'

const grid = { columns: 4, rowHeight: 100 }
const lefts = () => [0, 100, 200, 300]
const at = (x: number, y: number, count = 10) => indexAt(x, y, count, grid, lefts)

test('there are more columns in a wider window, and two on a phone', () => {
  assert.equal(gridFor(350).columns, 2)
  assert.equal(gridFor(690).columns, 3)
  assert.equal(gridFor(1034).columns, 4)
  assert.equal(gridFor(1500).columns, 6)
})

test('a point belongs to the image at its place', () => {
  assert.equal(at(10, 10), 0)
  assert.equal(at(350, 10), 3)
  assert.equal(at(250, 150), 6)
})

test('a point outside of the images belongs to the nearest one', () => {
  assert.equal(at(-20, 150), 4)
  assert.equal(at(900, 150), 7)
  assert.equal(at(350, 250), 9)
  assert.equal(at(10, -5), 0)
  assert.equal(at(10, 900), 9)
})

test('the upper half selects and the lower half opens', () => {
  const box = { top: 100, height: 200 }
  assert.equal(halfAt(100, box), 'select')
  assert.equal(halfAt(199, box), 'select')
  assert.equal(halfAt(200, box), 'open')
  assert.equal(halfAt(299, box), 'open')
})

test('arrow keys move by one image or one row and stop at the ends', () => {
  const move = (key: string, index: number) => moveBy(key, index, 10, 4, 2)
  assert.equal(move('ArrowRight', 3), 4)
  assert.equal(move('ArrowRight', 9), 9)
  assert.equal(move('ArrowLeft', 0), 0)
  assert.equal(move('ArrowDown', 1), 5)
  assert.equal(move('ArrowDown', 7), 9)
  assert.equal(move('ArrowDown', 8), 8)
  assert.equal(move('ArrowUp', 2), 2)
  assert.equal(move('ArrowUp', 9), 5)
  assert.equal(move('PageDown', 1), 9)
  assert.equal(move('PageUp', 9), 1)
  assert.equal(move('Home', 6), 0)
  assert.equal(move('End', 6), 9)
  assert.equal(move('a', 6), null)
})

test('a drag scrolls near the edges only, and faster the further out it is', () => {
  assert.equal(edgeSpeed(300, 100, 500), 0)
  assert.ok(edgeSpeed(120, 100, 500) < 0)
  assert.ok(edgeSpeed(480, 100, 500) > 0)
  assert.ok(edgeSpeed(560, 100, 500) > edgeSpeed(500, 100, 500))
  assert.equal(edgeSpeed(5000, 100, 500), edgeSpeed(9000, 100, 500))
})
