import assert from 'node:assert/strict'
import { test } from 'node:test'
import { byMonth, changeChips, changesText, contentFor, convertedText, freezingText, kindsText, labelDifferences, madeFromText, signed, splitParts } from './dataset-versions.ts'
import type { DatasetVersion, ShapeChange } from './dataset-versions-client'

const at = (created_at: string) => ({ created_at }) as DatasetVersion

test('versions are grouped by month, and another year is named', () => {
  const now = new Date(2026, 11, 25)
  const months = byMonth([at('2026-12-24T12:00:00'), at('2026-12-02T12:00:00'), at('2026-11-14T12:00:00'), at('2025-12-03T12:00:00')], now)
  assert.deepEqual(months.map(({ versions }) => versions.length), [2, 1, 1])
  assert.equal(months[0].title, 'This month')
  assert.ok(!/\d/.test(months[1].title))
  assert.match(months[2].title, /2025/)
})

test('a difference is said in words', () => {
  assert.equal(changesText({ new: 436, changed: 284, gone: 6, same: 1 }), '436 new, 284 changed, 6 gone')
  assert.equal(changesText({ new: 0, changed: 0, gone: 0, same: 9 }), 'Nothing differs')
  assert.equal(kindsText({ added: 1 }), '1 label added')
  assert.equal(kindsText({ removed: 2, split: 1 }), '2 labels removed')
  assert.equal(kindsText({ added: 1, relabelled: 2 }), '3 labels changed')
  assert.equal(kindsText({ split: 1 }), 'Another split')
  assert.equal(kindsText({ split: 1, file: 1 }), 'Another file')
  assert.deepEqual([signed(12), signed(0), signed(-3)], ['+12', '0', '−3'])
})

test('how far a version is', () => {
  assert.equal(freezingText({ files_total: 0, files_done: 0 }), 'Copying the labels')
  assert.equal(freezingText({ files_total: 23, files_done: 12 }), 'Checking the files: 12 of 23')
  assert.equal(madeFromText({ which: 'approved', label_filter: null }), 'Approved jobs, all labels')
  assert.equal(madeFromText({ which: 'chosen', label_filter: 1 }), 'A filter of Explore, only 1 label')
})

test('images of tasks without a split are not lost', () => {
  assert.deepEqual(splitParts({ train: 5, none: 2 }).map(({ name, count }) => [name, count]), [['Train', 5], ['Val', 0], ['Test', 0], ['No split', 2]])
  assert.equal(splitParts({ train: 5 }).length, 3)
})

test('the same change is said once', () => {
  const shape = (label: string) => ({ label, kind: 'box', box: [0, 0, 1, 1], polygon: null }) as ShapeChange['before']
  const chips = changeChips([
    { kind: 'relabelled', before: shape('car'), after: shape('van') },
    { kind: 'relabelled', before: shape('car'), after: shape('van') },
    { kind: 'added', before: null, after: shape('car') },
  ])
  assert.deepEqual(chips.map(({ kind, count }) => [kind, count]), [['relabelled', 2], ['added', 1]])
})

test('a label that is gone still counts in the difference', () => {
  const label = (id: string, count: number) => ({ id, name: id, color: null, count })
  assert.deepEqual(
    labelDifferences([label('car', 5), label('van', 2)], [label('car', 3), label('bus', 4)]).map(({ id, before, after }) => [id, before, after]),
    [['car', 3, 5], ['van', 0, 2], ['bus', 4, 0]]
  )
})

test('a download starts with what the version has, and says what becomes of the rest', () => {
  assert.equal(contentFor({ kinds: { box: 3 } }), 'boxes')
  assert.equal(contentFor({ kinds: { tag: 3 } }), 'tags')
  assert.equal(contentFor({ kinds: {} }), 'outlines')
  assert.equal(convertedText('outlines', { kinds: { outline: 5, box: 2 } }), '2 boxes become outlines with four corners.')
  assert.equal(convertedText('boxes', { kinds: { outline: 5, tag: 1 } }), '5 outlines become boxes. 1 tag on whole images is not in it.')
  assert.equal(convertedText('outlines', { kinds: { outline: 5 } }), '')
})
