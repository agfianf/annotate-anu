import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Label } from '../types/annotations'
import { inOrderMade } from './label-order.ts'

const label = (name: string, createdAt: number): Label => ({ id: name, name, color: '#000', createdAt })
const names = (labels: Label[]) => inOrderMade(labels).map(({ name }) => name)

test('a new label goes to the end, whatever its name', () => {
  assert.deepEqual(names([label('car', 1), label('person', 2)]), ['car', 'person'])
  assert.deepEqual(names([label('bicycle', 3), label('car', 1), label('person', 2)]), ['car', 'person', 'bicycle'])
})

test('labels made at the same moment are ordered by name', () => {
  assert.deepEqual(names([label('van', 1), label('bus', 1), label('truck', 0)]), ['truck', 'bus', 'van'])
})
