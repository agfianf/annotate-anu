import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createSelectionStore, isSelectedIn, NOTHING_SELECTED, withImages } from './image-selection.ts'

const everything = { ...NOTHING_SELECTED, mode: 'matching' as const }

test('images are added and taken out', () => {
  const two = withImages(NOTHING_SELECTED, ['a', 'b'], true)
  assert.deepEqual([...two.selected], ['a', 'b'])
  assert.deepEqual([...withImages(two, ['a'], false).selected], ['b'])
  assert.equal(NOTHING_SELECTED.selected.size, 0)
})

test('with everything selected, a deselected image is left out and comes back', () => {
  const without = withImages(everything, ['a', 'b'], false)
  assert.equal(isSelectedIn(without, 'a'), false)
  assert.equal(isSelectedIn(without, 'never loaded'), true)
  assert.deepEqual([...withImages(without, ['a'], true).excluded], ['b'])
})

test('during a drag the page keeps the selection from before it', () => {
  const store = createSelectionStore()
  let told = 0
  store.subscribe(() => told++)
  const before = store.settled()
  store.set(withImages(store.live(), ['a'], true), true)
  assert.equal(store.settled(), before)
  assert.equal(isSelectedIn(store.live(), 'a'), true)
  store.settle()
  assert.equal(store.settled(), store.live())
  store.settle()
  assert.equal(told, 2)
})

test('images that left the list are taken out without an end to a drag', () => {
  const store = createSelectionStore()
  store.set(withImages(store.live(), ['a', 'b'], true))
  store.leave(['a'])
  assert.deepEqual([...store.settled().selected], ['b'])
  assert.equal(store.live(), store.settled())
  store.set(withImages(store.live(), ['c'], true), true)
  store.leave(['b'])
  assert.deepEqual([...store.settled().selected], [])
  assert.deepEqual([...store.live().selected], ['c'])
  let told = 0
  store.subscribe(() => told++)
  store.leave(['elsewhere'])
  assert.equal(told, 0)
})

test('images that join during a drag count as selected before it', () => {
  const store = createSelectionStore()
  store.set(withImages(store.live(), ['a'], true), true)
  store.join(['late'])
  assert.deepEqual([...store.settled().selected], ['late'])
  assert.deepEqual([...store.live().selected], ['a', 'late'])
})
