import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Annotation, Label } from '../../types/annotations'
import { headingOf, nextSorting, shapesBetween, tableLines, toTableRows, type Sorting } from './table-rows.ts'
import type { TinyThresholdSettings } from '../../lib/appearance'

const base = { imageId: 'i', createdAt: 0, updatedAt: 0 }
const box = (id: string, labelId: string, side: number, more: Partial<Annotation> = {}) => ({ ...base, id, labelId, type: 'rectangle', x: 0, y: 0, width: side, height: side, ...more }) as Annotation
const labels: Label[] = ['car', 'dog', 'tree'].map(name => ({ id: name, name, color: '#000', createdAt: 0 }))
const tiny: TinyThresholdSettings = { unit: 'percentage', percentageWarning: 2, percentageCritical: 0.5, pixelsWarning: 2000, pixelsCritical: 500 }
const keys = (rows: Annotation[], collapsed: string[] = [], sorting: Sorting = null) =>
  tableLines(toTableRows(rows, 100 * 100, tiny), labels, new Set(collapsed), sorting).map(line => line.key)

test('small shapes are flagged by share of the image or by pixels', () => {
  const flags = (side: number, settings: TinyThresholdSettings) => {
    const [row] = toTableRows([box('a', 'car', side)], 100 * 100, settings)
    return [row.isCritical, row.isWarning]
  }
  assert.deepEqual(flags(5, tiny), [true, false])
  assert.deepEqual(flags(10, tiny), [false, true])
  assert.deepEqual(flags(20, tiny), [false, false])
  assert.deepEqual(flags(20, { ...tiny, unit: 'pixels' }), [true, false])
})

test('shapes are grouped in the order of the labels, unused labels are left out', () => {
  const rows = [box('1', 'tree', 1), box('2', 'car', 1), box('3', 'tree', 1)]
  assert.deepEqual(keys(rows), ['label:car', '2', 'label:tree', '1', '3'])
  assert.deepEqual(keys(rows, ['tree']), ['label:car', '2', 'label:tree'])
})

test('sorting works inside the groups and keeps missing values last', () => {
  const rows = [box('1', 'car', 1, { confidence: 0.2 }), box('2', 'car', 9), box('3', 'car', 5, { confidence: 0.9 })]
  assert.deepEqual(keys(rows, [], { key: 'area', descending: true }), ['label:car', '2', '3', '1'])
  assert.deepEqual(keys(rows, [], { key: 'confidence', descending: true }), ['label:car', '3', '1', '2'])
  assert.deepEqual(keys(rows, [], { key: 'confidence', descending: false }), ['label:car', '1', '3', '2'])
})

test('clicking a column header goes through both directions and back', () => {
  const down = nextSorting(null, 'area')
  const up = nextSorting(down, 'area')
  assert.deepEqual([down, up, nextSorting(up, 'area')], [{ key: 'area', descending: true }, { key: 'area', descending: false }, null])
  assert.deepEqual(nextSorting(down, 'type'), { key: 'type', descending: false })
})

test('a range takes the shapes as they are shown', () => {
  const lines = tableLines(toTableRows([box('1', 'tree', 1), box('2', 'car', 1), box('3', 'tree', 1)], 1, tiny), labels, new Set(), null)
  assert.deepEqual(shapesBetween(lines, '1', '2'), ['2', '1'])
  assert.deepEqual(shapesBetween(lines, 'gone', '2'), [])
  assert.equal(headingOf(lines, 4), 2)
  assert.equal(headingOf(lines, 1), 0)
})
