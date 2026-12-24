import assert from 'node:assert/strict'
import { test } from 'node:test'
import { toTags } from './ai-tags.ts'

test('tags are compared without case, and each is there once', () => {
  assert.deepEqual(toTags(['Cat', ' cat ', 'Tabby cat', '']), ['cat', 'tabby cat'])
  assert.deepEqual(toTags([`a sentence ${'that goes on '.repeat(5)}`]), [])
})
