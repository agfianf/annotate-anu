import assert from 'node:assert/strict'
import { test } from 'node:test'
import { inRequests, sweptVerdicts } from './review.ts'

test('a sweep marks what is new and takes back what it went over again', () => {
  assert.deepEqual([...sweptVerdicts(new Set(['b', 'd']), new Set(['a', 'c', 'd']))], [['a', 'needs_fix'], ['c', 'needs_fix'], ['b', null]])
})

test('many images go in several requests', () => {
  const ids = Array.from({ length: 1201 }, (_, index) => String(index))
  const requests = inRequests(ids)
  assert.deepEqual(requests.map(({ length }) => length), [500, 500, 201])
  assert.deepEqual(requests.flat(), ids)
})
