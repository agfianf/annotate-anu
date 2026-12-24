import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readTags, toTags } from './ai-tags.ts'

test('tags are compared without case, and each is there once', () => {
  assert.deepEqual(toTags(['Cat', ' cat ', 'Tabby cat', '']), ['cat', 'tabby cat'])
  assert.deepEqual(toTags([`a sentence ${'that goes on '.repeat(5)}`]), [])
})

test('answers are read as a list or as prose with commas', () => {
  assert.deepEqual(readTags('["Cat", "mat", 2]'), ['cat', 'mat', '2'])
  assert.deepEqual(readTags('Cat, mat\nsofa'), ['cat', 'mat', 'sofa'])
  assert.deepEqual(readTags('[cat, "mat"'), ['cat', 'mat'])
  assert.deepEqual(readTags(''), [])
})
