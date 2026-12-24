import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fitLabels } from './fit-labels.ts'

const GAP = 4, MORE = 70
const fit = (widths: number[], inUse: number, room: number) => fitLabels(widths, inUse, room, GAP, MORE)
const same = (count: number) => Array<number>(count).fill(60)

test('labels that all fit are all buttons, to the last pixel', () => {
  assert.deepEqual(fit([], -1, 0), [])
  assert.deepEqual(fit([60], 0, 60), [0])
  assert.deepEqual(fit(same(5), 2, 5 * 60 + 4 * GAP), [0, 1, 2, 3, 4])
})

test('otherwise the first ones that leave room for the button to the others', () => {
  assert.deepEqual(fit(same(5), 0, 5 * 60 + 4 * GAP - 1), [0, 1, 2])
  assert.deepEqual(fit(same(200), 1, 3 * 64 + MORE), [0, 1, 2])
  assert.deepEqual(fit(same(200), 1, 3 * 64 + MORE - 1), [0, 1])
})

test('the label in use is shown wherever it is in the list, in the place of the last that would fit', () => {
  assert.deepEqual(fit(same(200), 150, 4 * 64 + MORE), [0, 1, 2, 150])
  assert.deepEqual(fit(same(200), 3, 4 * 64 + MORE), [0, 1, 2, 3])
  assert.deepEqual(fit([60, 60, 60, 190], 3, 190 + GAP + 64 + MORE), [0, 3])
  assert.deepEqual(fit([60, 60, 60, 190], 3, 190 + GAP + MORE), [3])
})

test('a long name ends the row, so that the labels stay in their order', () => {
  assert.deepEqual(fit([60, 190, 60, 60], 0, 64 + 64 + MORE), [0])
})

test('without room for the label in use beside the button to the others there are no buttons', () => {
  assert.deepEqual(fit(same(5), 0, 60 + GAP + MORE - 1), [])
  assert.deepEqual(fit([190], 0, 80), [])
  assert.deepEqual(fit(same(5), 4, -20), [])
})

test('it always fits', () => {
  const widths = Array.from({ length: 200 }, (_, i) => 40 + (i * 37) % 150)
  for (let room = 0; room < 3000; room += 7) {
    for (const inUse of [0, 5, 199]) {
      const shown = fit(widths, inUse, room)
      if (shown.length === 0) continue
      assert.ok(shown.includes(inUse))
      assert.ok(shown.reduce((sum, i) => sum + widths[i] + GAP, 0) + MORE <= room, `${room} px`)
    }
  }
})
