import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createVerdictQueue } from './verdict-queue.ts'

const settled = () => new Promise((resolve) => setTimeout(resolve, 5))

test('one request at a time, and the last word about an image counts', async () => {
  const sent: [string | null, string[]][] = []
  let isOut = false
  const queue = createVerdictQueue({
    send: async (verdict, ids) => {
      assert.equal(isOut, false)
      isOut = true
      await Promise.resolve()
      isOut = false
      sent.push([verdict, ids])
    },
    onFailed: () => assert.fail(),
    onIdle: () => {},
  })
  queue(new Map([['a', 'good']]))
  queue(new Map([['b', 'good']]))
  queue(new Map([['b', 'needs_fix'], ['c', null]]))
  await settled()
  assert.deepEqual(sent, [['good', ['a']], ['needs_fix', ['b']], [null, ['c']]])
})

test('a failure names only the images that nothing newer waits for, and the rest still goes', async () => {
  const failed: string[][] = []
  let idle = 0
  let isFirst = true
  const queue = createVerdictQueue({
    send: async () => {
      await Promise.resolve()
      if (!isFirst) return
      isFirst = false
      throw new Error('no connection')
    },
    onFailed: (ids) => failed.push(ids),
    onIdle: () => idle++,
  })
  queue(new Map([['a', 'good'], ['b', 'good']]))
  queue(new Map([['b', null]]))
  await settled()
  assert.deepEqual(failed, [['a']])
  assert.equal(idle, 1)
})
