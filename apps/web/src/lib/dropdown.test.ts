import assert from 'node:assert/strict'
import { test } from 'node:test'
import { nextRow, rowStartingWith } from './options'
import { placeAt } from './placement'

const WINDOW = { width: 1000, height: 800 }
const buttonAt = (left: number, top: number, width = 100, height = 36) => ({ left, top, right: left + width, bottom: top + height })

test('a list opens below its button, and above it where there is more room', () => {
  assert.deepEqual(placeAt(buttonAt(100, 100), { width: 200, height: 300 }, WINDOW), { side: 'below', left: 100, top: 140, maxHeight: 360 })
  assert.deepEqual(placeAt(buttonAt(100, 700), { width: 200, height: 300 }, WINDOW), { side: 'above', left: 100, bottom: 104, maxHeight: 360 })
  // Too little room on both sides: the larger one, and no higher than that
  const tight = placeAt(buttonAt(100, 150), { width: 200, height: 300 }, { width: 1000, height: 400 })
  assert.deepEqual([tight.side, tight.maxHeight], ['below', 202])
})

test('a list stays inside the window at its left and right edge', () => {
  assert.equal(placeAt(buttonAt(950, 100, 40), { width: 200, height: 100 }, WINDOW).left, 792)
  assert.equal(placeAt(buttonAt(10, 100, 40), { width: 200, height: 100 }, WINDOW, { align: 'end' }).left, 8)
  assert.equal(placeAt(buttonAt(500, 100), { width: 200, height: 100 }, WINDOW, { align: 'end' }).left, 400)
})

test('a menu beside its button changes sides when it does not fit', () => {
  assert.equal(placeAt(buttonAt(10, 100), { width: 200, height: 100 }, WINDOW, { side: 'right' }).left, 118)
  assert.deepEqual(placeAt(buttonAt(850, 780), { width: 200, height: 100 }, WINDOW, { side: 'right' }), { side: 'left', left: 642, top: 692, maxHeight: 100 })
})

test('the arrow keys go round and skip what cannot be chosen', () => {
  const usable = (row: number) => row !== 1
  assert.equal(nextRow('ArrowDown', 0, 4, usable, true), 2)
  assert.equal(nextRow('ArrowDown', 3, 4, usable, true), 0)
  assert.equal(nextRow('ArrowUp', 0, 4, usable, true), 3)
  assert.equal(nextRow('ArrowUp', -1, 4, usable, true), 3)
  assert.equal(nextRow('End', 0, 4, usable, true), 3)
  assert.equal(nextRow('End', 0, 4, usable, false), undefined, 'the text of a search has an end of its own')
  assert.equal(nextRow('PageDown', 0, 4, usable, true), 3)
  assert.equal(nextRow('x', 0, 4, usable, true), undefined)
  assert.equal(nextRow('ArrowDown', -1, 0, usable, true), undefined)
  assert.equal(nextRow('ArrowDown', -1, 2, () => false, true), undefined)
})

test('a typed letter goes to the next name that begins with it', () => {
  const names = ['Bus', 'Car', 'Bicycle', 'Cat']
  const all = () => true
  assert.equal(rowStartingWith(names, 'b', 0, all), 2)
  assert.equal(rowStartingWith(names, 'b', 2, all), 0)
  assert.equal(rowStartingWith(names, 'bb', 0, all), 2, 'the same letter again goes on')
  assert.equal(rowStartingWith(names, 'cat', 1, all), 3)
  assert.equal(rowStartingWith(names, 'ca', 1, all), 1, 'more letters may still mean this one')
  assert.equal(rowStartingWith(names, 'x', 0, all), undefined)
})
