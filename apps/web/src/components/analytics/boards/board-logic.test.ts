import assert from 'node:assert/strict'
import { test } from 'node:test'
import { barsFilter, chosenBars, countBelow, countChosen, countFrom, edgesOf, heatFinding, noRange, percentOf, pick, pixelAxis, pixelRange, placeOf, regionArea, regionFilter, strengthOf } from './board-logic'

const scale = { edges: [0, 10, 20, 30, 40], highs: [9, 19, 29, 39] }

test('bars at the edge are open on that side', () => {
  assert.deepEqual(barsFilter('file_size', scale, 1, 2), { file_size_min: 10, file_size_max: 29 })
  assert.deepEqual(barsFilter('file_size', scale, 0, 1), { file_size_min: undefined, file_size_max: 19 })
  assert.deepEqual(barsFilter('file_size', scale, 3, 3), { file_size_min: 30, file_size_max: undefined })
  assert.deepEqual(noRange('file_size'), { file_size_min: undefined, file_size_max: undefined })
})

test('a choice is drawn over the bars it came from', () => {
  for (let first = 0; first < 4; first++) {
    for (let last = first; last < 4; last++) {
      // All bars together are no choice
      const expected = first === 0 && last === 3 ? null : [first, last]
      assert.deepEqual(chosenBars('file_size', scale.edges, barsFilter('file_size', scale, first, last)), expected)
    }
  }
})

test('a chart with a choice counts what is in it', () => {
  const bars = { ...scale, counts: [1, 2, 4, 8], images: null, median: 1 }
  assert.equal(countChosen('file_size', bars, {}), null)
  assert.equal(countChosen('file_size', bars, barsFilter('file_size', scale, 1, 2)), 6)
  assert.equal(countChosen('file_size', bars, barsFilter('file_size', scale, 3, 3)), 8)
})

test('numbers outside of the scale stand at its ends', () => {
  assert.deepEqual([-5, 0, 15, 40, 99].map((value) => placeOf(scale.edges, value)), [0, 0, 0.375, 1, 1])
  // Bars are equally wide, whatever they span
  assert.equal(placeOf([1, 10, 100], 55), 0.75)
})

test('only whole bars count as below or above a limit', () => {
  const bars = { ...scale, counts: [1, 2, 4, 8], images: null, median: 1 }
  assert.deepEqual([countBelow(bars, 20), countFrom(bars, 20)], [3, 12])
})

test('a percentage hides neither the first nor the last one', () => {
  assert.deepEqual([percentOf(0, 9), percentOf(1, 1000), percentOf(999, 1000), percentOf(5, 5), percentOf(0, 0)], ['0%', '1%', '99%', '100%', '0%'])
})

test('neighbouring cells of a chart of sizes share no pixel and leave none out', () => {
  const axis = pixelAxis([640, 1920, 4000], 40)
  let next = pixelRange(axis, 0, 0).min
  for (let cell = 0; cell < axis.count; cell++) {
    const { min, max } = pixelRange(axis, cell, cell)
    assert.equal(min, next)
    next = max + 1
  }
  assert.ok(axis.from < 640 && axis.to > 4000)
  assert.equal(edgesOf(axis).length, 41)
})

test('an area of a heatmap comes back from its filter', () => {
  const area = { left: 2, top: 10, right: 12, bottom: 20 }
  assert.deepEqual(regionArea(regionFilter(area)), area)
  assert.equal(regionArea(undefined), null)
})

test('a heatmap says where the objects are', () => {
  const heat = (isOn: (x: number, y: number) => number) => ({ columns: 20, rows: 20, objects: 1, cells: Array.from({ length: 400 }, (_, cell) => isOn(cell % 20, Math.floor(cell / 20))) })
  const isMiddle = (x: number, y: number) => x > 4 && x < 15 && y > 4 && y < 15
  assert.equal(heatFinding(heat((x, y) => (isMiddle(x, y) ? 1 : 0))), 'None reaches the edge')
  assert.equal(heatFinding(heat((x, y) => (isMiddle(x, y) ? 3 : 1))), 'The middle is covered 3.0 times as often as the edge')
  assert.equal(heatFinding(heat((x, y) => (isMiddle(x, y) ? 1 : 2))), 'The edge is covered 2.0 times as often as the middle')
  assert.equal(heatFinding(heat(() => 1)), 'They are spread over the whole image')
  // A few objects can leave the middle empty, and the edge too
  assert.equal(heatFinding(heat((x) => (x < 2 ? 1 : 0))), 'None reaches the middle')
  assert.equal(heatFinding(heat((x, y) => (x === 4 && y === 4 ? 1 : 0))), 'None in the middle or at the edge')
  assert.equal(heatFinding({ ...heat(() => 0), objects: 0 }), 'None in these images')
})

test('a single object in a cell can be seen, and only an empty one has no color', () => {
  for (const isLogarithmic of [false, true]) {
    assert.deepEqual([strengthOf(0, 10_000, isLogarithmic), strengthOf(10_000, 10_000, isLogarithmic)], [0, 100])
    assert.ok(strengthOf(1, 10_000, isLogarithmic) >= 8)
  }
})

test('a click chooses one, a held key several', () => {
  assert.deepEqual(pick([], 'a', false), ['a'])
  assert.deepEqual(pick(['a'], 'a', false), [])
  assert.deepEqual(pick(['a', 'b'], 'a', false), ['a'])
  assert.deepEqual(pick(['a'], 'b', true), ['a', 'b'])
  assert.deepEqual(pick(['a', 'b'], 'a', true), ['b'])
})
