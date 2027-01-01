import assert from 'node:assert/strict'
import { test } from 'node:test'
import { placeBadges } from './badge-size.ts'

const tile = { width: 120, height: 160, scaleFactor: 1, labels: 0, suggestions: 0, hasName: true }

test('badges stay beside the checkbox while there is room, short of the counts', () => {
  assert.deepEqual(placeBadges(tile), { isBelow: false, right: 4 })
  assert.deepEqual(placeBadges({ ...tile, width: 300, labels: 12 }), { isBelow: false, right: 38 })
  assert.deepEqual(placeBadges({ ...tile, width: 300, suggestions: 3 }), { isBelow: false, right: 39 })
  assert.deepEqual(placeBadges({ ...tile, width: 300, labels: 12, suggestions: 3 }), { isBelow: false, right: 73 })
})

test('a file name goes below the counts where they leave too little of it', () => {
  assert.deepEqual(placeBadges({ ...tile, labels: 12 }), { isBelow: true, right: 4 })
  assert.equal(placeBadges({ ...tile, width: 134, labels: 12 }).isBelow, false)
  assert.equal(placeBadges({ ...tile, width: 133, labels: 12 }).isBelow, true)
})

test('it never does without counts, on a low tile, or before the tile is measured', () => {
  assert.equal(placeBadges({ ...tile, width: 60 }).isBelow, false)
  assert.equal(placeBadges({ ...tile, labels: 12, height: 139 }).isBelow, false)
  assert.equal(placeBadges({ ...tile, labels: 12, width: undefined }).isBelow, false)
})

test('short badges such as the width stay in the first line', () => {
  assert.deepEqual(placeBadges({ ...tile, labels: 12, hasName: false }), { isBelow: false, right: 38 })
})
