import assert from 'node:assert/strict'
import { test } from 'node:test'
import { countWords, placeBadges } from './badge-size.ts'

const tile = { width: 120, height: 160, labels: 0, matches: null, suggestions: 0, hasVerdict: false, hasName: true }

test('badges stay beside the checkbox while there is room, short of the counts', () => {
  assert.deepEqual(placeBadges(tile), { isBelow: false, right: 4 })
  assert.deepEqual(placeBadges({ ...tile, width: 300, labels: 12 }), { isBelow: false, right: 32 })
  assert.deepEqual(placeBadges({ ...tile, width: 300, suggestions: 3 }), { isBelow: false, right: 39 })
  assert.deepEqual(placeBadges({ ...tile, width: 300, labels: 12, suggestions: 3, hasVerdict: true }), { isBelow: false, right: 87 })
})

test('a file name goes below the counts where they leave too little of it', () => {
  assert.deepEqual(placeBadges({ ...tile, labels: 12 }), { isBelow: true, right: 4 })
  assert.equal(placeBadges({ ...tile, width: 126, labels: 12 }).isBelow, false)
  assert.equal(placeBadges({ ...tile, width: 125, labels: 12 }).isBelow, true)
})

test('it never does for a low tile, and a narrow one without counts does too', () => {
  assert.equal(placeBadges({ ...tile, width: 60 }).isBelow, true)
  assert.equal(placeBadges({ ...tile, labels: 12, height: 139 }).isBelow, false)
})

test('short badges such as the width stay in the first line', () => {
  assert.deepEqual(placeBadges({ ...tile, labels: 12, hasName: false }), { isBelow: false, right: 32 })
})

test('the matches are counted beside the annotations, and the file name makes room for them', () => {
  assert.equal(countWords(4, null, 300), '4')
  assert.equal(countWords(4, 1, 300), '1 of 4')
  assert.equal(countWords(4, 0, 300), '0 of 4')
  // 46 px are as wide as a low tile of a tall picture
  assert.equal(countWords(4, 1, 46), '1/4')
  assert.deepEqual(placeBadges({ ...tile, width: 300, labels: 4, matches: 1 }), { isBelow: false, right: 60 })
  assert.equal(placeBadges({ ...tile, width: 140, labels: 4 }).isBelow, false)
  assert.equal(placeBadges({ ...tile, width: 140, labels: 4, matches: 1 }).isBelow, true)
})
