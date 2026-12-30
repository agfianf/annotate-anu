import assert from 'node:assert/strict'
import { test } from 'node:test'
import { RecentBlobs } from './recent-blobs.ts'

const blob = (bytes: number) => new Blob([new Uint8Array(bytes)])

test('the file used longest ago goes first when there are too many', () => {
  const recent = new RecentBlobs(2, 1000)
  recent.set('a', blob(1))
  recent.set('b', blob(1))
  recent.get('a')
  recent.set('c', blob(1))
  assert.equal(recent.get('b'), undefined)
  assert.ok(recent.get('a') && recent.get('c'))
})

test('large files leave room for fewer, and one that is too large is not kept', () => {
  const recent = new RecentBlobs(10, 100)
  recent.set('a', blob(60))
  recent.set('b', blob(60))
  assert.equal(recent.get('a'), undefined)
  assert.ok(recent.get('b'))
  recent.set('c', blob(200))
  assert.equal(recent.get('c'), undefined)
})
