import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { FileItem } from '../types'
import { choose, dragOver, foldersAround, isChosen, stateOf, unchoose, unknownFolders, without, type Choice, type Selection } from './selection.ts'

const entry = (path: string, type: FileItem['type'] = 'file'): Choice => ({ path, type })
const images = Array.from({ length: 8 }, (_, i) => entry(`day/${i}.jpg`))
const share: Record<string, Choice[]> = {
  '': [entry('day', 'directory'), entry('night', 'directory'), entry('loose.jpg')],
  day: [entry('day/early', 'directory'), ...images],
  'day/early': [entry('day/early/a.jpg'), entry('day/early/b.jpg')],
}
const listingOf = (folder: string) => share[folder]
const none: Selection = new Map()
const paths = (selection: Selection) => [...selection.keys()].sort()
const numbers = (selection: Selection) => paths(selection).map((path) => Number(path.match(/(\d+)\.jpg/)?.[1]))

test('a drag takes everything from the first image to the last, in either direction', () => {
  assert.deepEqual(numbers(dragOver(none, images, 2, 5, true, listingOf)), [2, 3, 4, 5])
  assert.deepEqual(numbers(dragOver(none, images, 5, 2, true, listingOf)), [2, 3, 4, 5])
  assert.deepEqual(numbers(dragOver(none, images, 3, 3, true, listingOf)), [3])
})

test('going back takes images out again, but not those that were chosen before', () => {
  const before = choose(none, [images[4], images[7]])
  assert.deepEqual(numbers(dragOver(before, images, 1, 5, true, listingOf)), [1, 2, 3, 4, 5, 7])
  assert.deepEqual(numbers(dragOver(before, images, 1, 2, true, listingOf)), [1, 2, 4, 7])
  assert.deepEqual(numbers(dragOver(before, images, 1, 0, true, listingOf)), [0, 1, 4, 7])
})

test('a drag that begins on a chosen image takes images out, and going back puts them in again', () => {
  const before = choose(none, images.slice(0, 6))
  assert.deepEqual(numbers(dragOver(before, images, 1, 4, false, listingOf)), [0, 5])
  assert.deepEqual(numbers(dragOver(before, images, 1, 2, false, listingOf)), [0, 3, 4, 5])
  assert.deepEqual(numbers(before), [0, 1, 2, 3, 4, 5])
})

test('choosing every image does not choose the folder', () => {
  const selection = choose(none, images)
  assert.equal(selection.has('day'), false)
  assert.equal(stateOf(selection, foldersAround(selection), 'day'), 'partial')
  assert.equal(stateOf(selection, foldersAround(selection), 'night'), 'none')
})

test('a chosen folder stands for everything in it', () => {
  const selection = choose(choose(none, [images[0], entry('day/early/a.jpg'), entry('loose.jpg')]), [entry('day', 'directory')])
  assert.deepEqual(paths(selection), ['day', 'loose.jpg'])
  assert.equal(isChosen(selection, 'day/early/b.jpg'), true)
  assert.equal(isChosen(selection, 'daybreak.jpg'), false)
  assert.deepEqual(paths(choose(selection, [images[3]])), ['day', 'loose.jpg'])
  assert.equal(stateOf(selection, foldersAround(selection), 'day/early'), 'full')
})

test('out of a chosen folder, the rest of it stays chosen', () => {
  const selection = unchoose(choose(none, [entry('day', 'directory')]), [entry('day/early/a.jpg')], listingOf)
  assert.deepEqual(paths(selection), ['day/early/b.jpg', ...images.map(({ path }) => path)].sort())
  assert.equal(selection.has('day'), false)
  const dragged = dragOver(choose(none, [entry('day', 'directory')]), images, 0, 6, false, listingOf)
  assert.deepEqual(paths(dragged), ['day/7.jpg', 'day/early'])
  assert.equal(dragged.get('day/early'), 'directory')
})

test('a chosen folder is left as it is while its contents are not known', () => {
  const selection = choose(none, [entry('night', 'directory')])
  assert.deepEqual(paths(unchoose(selection, [entry('night/1.jpg')], listingOf)), ['night'])
})

test('tells which folders have to be read before something can be taken out', () => {
  const day = choose(none, [entry('day', 'directory')])
  const onlyInner = (folder: string) => (folder === 'day/early' ? share[folder] : undefined)
  assert.deepEqual(unknownFolders(day, [entry('day/early/a.jpg')], onlyInner), ['day'])
  assert.deepEqual(unknownFolders(day, share['day/early'], () => undefined), ['day/early', 'day'])
  assert.deepEqual(unknownFolders(day, [entry('day/early/a.jpg')], listingOf), [])
  assert.deepEqual(unknownFolders(choose(none, images), images, () => undefined), [])
})

test('what was deleted is no longer chosen', () => {
  const selection = choose(none, [entry('day/early/a.jpg'), images[1], images[2], entry('loose.jpg')])
  assert.deepEqual(paths(without(selection, ['day/early', 'day/1.jpg'])), ['day/2.jpg', 'loose.jpg'])
})

test('thousands of images are chosen in no time', () => {
  const many = Array.from({ length: 10_000 }, (_, i) => entry(`big/deep/${i}.jpg`))
  const start = performance.now()
  assert.equal(dragOver(none, many, 0, 9_999, true, listingOf).size, 10_000)
  assert.ok(performance.now() - start < 500)
})
