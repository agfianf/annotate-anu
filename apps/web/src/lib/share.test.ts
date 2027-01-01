import assert from 'node:assert/strict'
import { test } from 'node:test'
import { shareOf, shareWords } from './share.ts'

test('a share stays between nothing and all, and a single image still shows', () => {
  assert.equal(shareOf(25, 100), 0.25)
  assert.equal(shareOf(0, 100), 0)
  assert.equal(shareOf(1, 10_000), 0.01)
  // The counts and the number of images can come from two answers
  assert.equal(shareOf(120, 100), 1)
})

test('there is no share of nothing, or of what is not known yet', () => {
  assert.equal(shareOf(0, 0), null)
  assert.equal(shareOf(undefined, 100), null)
  assert.equal(shareOf(5, undefined), null)
  assert.equal(shareWords(5, undefined), undefined)
})

test('in words', () => {
  assert.equal(shareWords(312, 1000), '312 of 1,000 images (31%)')
  assert.equal(shareWords(1, 1000), '1 of 1,000 images (less than 1%)')
  assert.equal(shareWords(0, 1), '0 of 1 image')
})
