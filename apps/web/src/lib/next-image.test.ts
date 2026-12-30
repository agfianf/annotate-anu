import assert from 'node:assert/strict'
import { test } from 'node:test'
import { nextWhere } from './next-image.ts'

test('the next image with work comes after the current one, then from the start, and is never the current one', () => {
  const counts = [0, 3, 0, 5]
  const isEmpty = (count: number) => count === 0
  assert.deepEqual([0, 1, 2, 3].map(at => nextWhere(counts, at, isEmpty)), [2, 2, 0, 0])
  assert.equal(nextWhere([1, 0, 1], 1, isEmpty), -1)
  assert.equal(nextWhere([0], -1, isEmpty), 0, 'without a current image the first one counts')
  assert.equal(nextWhere([], -1, isEmpty), -1)
})
