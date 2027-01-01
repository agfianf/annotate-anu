import assert from 'node:assert/strict'
import { test } from 'node:test'
import { imageAt, placesOf } from './justified-place.ts'

const rows = [
  { images: ['a', 'b'], scaleFactor: 1, height: 100 },
  { images: ['c', 'd', 'e'], scaleFactor: 1, height: 50 },
  { images: ['f'], scaleFactor: 1, height: 80 },
]
const ratios = [1, 2, 1, 1, 2, 1]
const places = placesOf(rows, 4)
const at = (x: number, y: number) => imageAt(x, y, rows, places, 4, (index) => ratios[index])

test('rows know where they begin', () => {
  assert.deepEqual(places, { tops: [0, 104, 158], firsts: [0, 2, 5] })
})

test('a point belongs to the image at its place', () => {
  assert.equal(at(50, 50), 0)
  assert.equal(at(150, 50), 1)
  assert.equal(at(60, 120), 3)
  assert.equal(at(10, 200), 5)
})

test('a gap belongs to the image before it', () => {
  assert.equal(at(102, 50), 0)
  assert.equal(at(50, 102), 0)
})

test('a point outside belongs to the nearest image', () => {
  assert.equal(at(-10, 50), 0)
  assert.equal(at(900, 50), 1)
  assert.equal(at(900, 130), 4)
  assert.equal(at(10, -5), 0)
  assert.equal(at(10, 999), 5)
})
