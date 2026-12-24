import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isDoubleClick } from './double-click.ts'

test('only the second half of a double click is left out', () => {
  const last = { target: 'good', time: 1000 }
  assert.equal(isDoubleClick(null, last, 1), false)
  assert.equal(isDoubleClick(last, { target: 'good', time: 1180 }, 2), true)
  assert.equal(isDoubleClick(last, { target: 'good', time: 1180 }, 1), true, 'a touch screen counts no clicks')
  assert.equal(isDoubleClick(last, { target: 'good', time: 1350 }, 2), false, 'somebody fast, whom the browser still counts as double')
  assert.equal(isDoubleClick(last, { target: 'bad', time: 1180 }, 1), false)
  assert.equal(isDoubleClick(last, { target: 'good', time: 1050 }, 0), false, 'made by key')
})
