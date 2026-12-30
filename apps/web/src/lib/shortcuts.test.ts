import assert from 'node:assert/strict'
import { test } from 'node:test'
import { shortcutFor } from './shortcuts.ts'

const press = (combination: string) => {
  const parts = combination.split(' ')
  return shortcutFor({
    key: parts.at(-1)!, ctrlKey: parts.includes('Ctrl'), metaKey: parts.includes('Meta'), shiftKey: parts.includes('Shift'), altKey: parts.includes('Alt'),
  })
}

test('plain keys choose tools, images and actions, also with caps lock on', () => {
  assert.deepEqual(['v', 'r', 'p', 'g', 'n', 'f', 'd', 'V'].map(press), ['select', 'rectangle', 'polygon', 'magic', 'newShape', 'next', 'previous', 'select'])
  assert.deepEqual(['Delete', 'Backspace'].map(press), ['delete', 'delete'])
})

test('suggestions are accepted and rejected with one key', () => {
  assert.deepEqual(['a', 'X', 'Shift A'].map(press), ['accept', 'reject', 'nextSuggested'])
})

test('highlight mode, zooming to the selection and jumping to the next image with work have keys', () => {
  assert.deepEqual(['h', 'z', 'Shift F', 'Shift f', 'Ctrl h', 'Shift Z'].map(press), ['highlight', 'zoomToSelection', 'nextEmpty', 'nextEmpty', null, null])
})

test('digits choose a label, 0 fits the image', () => {
  assert.deepEqual(['1', '9', '0', 'Ctrl 0'].map(press), [0, 8, 'fit', 'fit'])
})

test('undo and redo work with Ctrl and with the Mac command key', () => {
  assert.deepEqual(['Ctrl z', 'Meta z', 'Ctrl Shift Z', 'Meta Shift z', 'Ctrl y'].map(press), ['undo', 'undo', 'redo', 'redo', 'redo'])
})

test('keys that need Shift on some keyboards work with and without it', () => {
  assert.deepEqual(['?', 'Shift ?', '+', 'Shift +', '=', '-', 'Ctrl +'].map(press), ['help', 'help', 'zoomIn', 'zoomIn', 'zoomIn', 'zoomOut', 'zoomIn'])
})

test('combinations of the browser are left alone', () => {
  assert.deepEqual(['Ctrl r', 'Ctrl f', 'Ctrl d', 'Ctrl p', 'Alt d', 'Shift R', 'Ctrl 1', 'Ctrl Shift r', 'q', 'Ctrl a', 'Ctrl x'].map(press), Array(11).fill(null))
})
