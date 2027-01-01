import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ReviewVerdict } from './data-management-client.ts'
import { createVerdictQueue } from './verdict-queue.ts'

const nothing = new Map<string, null>()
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
  queue.add(new Map([['a', 'good']]), nothing)
  queue.add(new Map([['b', 'good']]), nothing)
  queue.add(new Map([['b', 'needs_fix'], ['c', null]]), nothing)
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
    onFailed: (stored) => failed.push([...stored.keys()]),
    onIdle: () => idle++,
  })
  queue.add(new Map([['a', 'good'], ['b', 'good']]), nothing)
  queue.add(new Map([['b', null]]), nothing)
  await settled()
  assert.deepEqual(failed, [['a']])
  assert.equal(idle, 1)
})

test('a failure goes back to what the server has, and not to a change that never arrived', async () => {
  const back: [string, ReviewVerdict | null][][] = []
  let isUp = false
  const queue = createVerdictQueue({
    send: async () => {
      await Promise.resolve()
      if (!isUp) throw new Error('no connection')
    },
    onFailed: (stored) => back.push([...stored]),
    onIdle: () => {},
  })
  queue.add(new Map([['a', 'good']]), nothing)
  queue.add(new Map([['a', 'needs_fix']]), new Map([['a', 'good']]))
  assert.equal(queue.isSending(), true)
  await settled()
  assert.equal(queue.isSending(), false)
  assert.deepEqual(back, [[], [['a', null]]])

  isUp = true
  queue.add(new Map([['a', 'good']]), nothing)
  await settled()
  isUp = false
  queue.add(new Map([['a', null]]), new Map([['a', 'good']]))
  await settled()
  assert.deepEqual(back.at(-1), [['a', 'good']])
})
