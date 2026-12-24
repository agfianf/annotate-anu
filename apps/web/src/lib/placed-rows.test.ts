import assert from 'node:assert/strict'
import { test } from 'node:test'
import { calculateJustifiedLayout } from './justified-layout.ts'
import { placeRows } from './placed-rows.ts'

const picture = (id: number) => ({ id: String(id), width: 400, height: 300, aspectRatio: 4 / 3, tags: [] as string[] })
const rowsOf = (images: ReturnType<typeof picture>[], containerWidth = 1000) =>
  placeRows(images, calculateJustifiedLayout(images, { containerWidth, targetRowHeight: 200, spacing: 4 }).rows)

test('every image is in its row, in order', () => {
  const images = Array.from({ length: 10 }, (_, index) => picture(index))
  const { rows, rowImageLists } = rowsOf(images)
  assert.deepEqual(rowImageLists.flat().map((image) => image.id), images.map((image) => image.id))
  assert.deepEqual(rowImageLists.map((list) => list.map((image) => image.id)), rows.map((row) => row.images))
  assert.deepEqual([rowImageLists[1][2].rowIndex, rowImageLists[1][2].columnIndex, rowImageLists[1][2].scaleFactor], [1, 2, rows[1].scaleFactor])
})

test('a new page leaves the full rows as they are and changes only the last one', () => {
  const images = Array.from({ length: 10 }, (_, index) => picture(index))
  const before = rowsOf(images)
  const after = rowsOf([...images, picture(10), picture(11)])
  assert.equal(after.rowImageLists[0], before.rowImageLists[0])
  assert.equal(after.rows[1], before.rows[1])
  assert.notEqual(after.rowImageLists[2], before.rowImageLists[2])
  assert.equal(after.rowImageLists[2].length, 4)
})

test('a changed image and another width give new rows', () => {
  const images = Array.from({ length: 8 }, (_, index) => picture(index))
  const before = rowsOf(images)
  const tagged = rowsOf(images.map((image) => (image.id === '5' ? { ...image, tags: ['red'] } : image)))
  assert.equal(tagged.rowImageLists[0], before.rowImageLists[0])
  assert.deepEqual(tagged.rowImageLists[1][1].tags, ['red'])
  assert.notEqual(rowsOf(images, 900).rowImageLists[0], before.rowImageLists[0])
})

test('no images, no rows', () => {
  assert.deepEqual(rowsOf([]), { rows: [], rowImageLists: [] })
})
