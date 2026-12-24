import assert from 'node:assert/strict'
import { test } from 'node:test'
import { retried } from './retry.ts'

const failing = (times: number, error: unknown) => {
  let calls = 0
  return { read: async () => { if (++calls <= times) throw error; return calls }, calls: () => calls }
}

test('a dropped connection is tried again', async () => {
  const { read } = failing(2, new TypeError('Failed to fetch'))
  assert.equal(await retried(read, undefined, [0, 0]), 3)
})

test('gives up with the last error', async () => {
  const { read, calls } = failing(9, new Error('Network Error'))
  await assert.rejects(retried(read, undefined, [0, 0]), /Network Error/)
  assert.equal(calls(), 3)
})

test('a refusal is final, an error of the server is not', async () => {
  const refused = failing(1, { response: { status: 404 } })
  await assert.rejects(retried(refused.read, undefined, [0, 0]))
  assert.equal(refused.calls(), 1)
  const stumbled = failing(1, { status: 503 })
  assert.equal(await retried(stumbled.read, undefined, [0, 0]), 2)
})

test('an aborted read is not repeated', async () => {
  const controller = new AbortController()
  const { read, calls } = failing(1, new Error('aborted'))
  controller.abort()
  await assert.rejects(retried(read, controller.signal, [0]))
  assert.equal(calls(), 1)
})
