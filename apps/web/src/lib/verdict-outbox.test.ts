import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { QCStats } from './qc-client'
import { VerdictOutbox, type Vote } from './verdict-outbox.ts'

const STATS: QCStats = { by_verdict: {}, reviewed: 0, settled: 0, disputed: 0, avg_agreement: 1 }
const REFINE: Vote = { verdict: 'refine', tag: null }
const LOOSE: Vote = { verdict: 'refine', tag: 'Loose outline' }
const tick = () => new Promise((resolve) => setTimeout(resolve, 0))
const refusal = (status: number) => Object.assign(new Error('no'), { response: { status } })

/** A server that answers when the test says so. */
function server() {
  const calls: { what: string; reviewed: number; done: (reviewed?: number) => Promise<void>; fail: (error: unknown) => Promise<void> }[] = []
  const wait = (what: string) =>
    new Promise<QCStats>((resolve, reject) => {
      calls.push({
        what,
        reviewed: calls.length,
        done: async (reviewed = 0) => {
          resolve({ ...STATS, reviewed })
          await tick()
        },
        fail: async (error) => {
          reject(error)
          await tick()
        },
      })
    })
  const seen: { stats: number[]; failed: (Vote | null)[]; idle: boolean[] } = { stats: [], failed: [], idle: [] }
  const outbox = new VerdictOutbox({
    api: { save: (key, _, vote) => wait(`${key} ${vote.verdict} ${vote.tag ?? '-'}`), undo: (key) => wait(`${key} undo`) },
    onChange: () => undefined,
    onStats: ({ reviewed }) => seen.stats.push(reviewed),
    onFailed: (_, wanted) => seen.failed.push(wanted),
    onIdle: (overlapped) => seen.idle.push(overlapped),
  })
  return { calls, sent: () => calls.map(({ what }) => what), outbox, seen }
}

test('a reason waits for the verdict of the same picture', async () => {
  const { outbox, calls, sent } = server()
  outbox.want('a', REFINE)
  outbox.want('a', LOOSE)
  assert.deepEqual(sent(), ['a refine -'])
  await calls[0].done()
  assert.deepEqual(sent(), ['a refine -', 'a refine Loose outline'])
  assert.equal(outbox.pending, 1)
  await calls[1].done()
  assert.equal(outbox.pending, 0)
})

test('taking back waits for verdict and reason', async () => {
  const { outbox, calls, sent } = server()
  outbox.want('a', REFINE)
  await calls[0].done()
  outbox.want('a', LOOSE)
  outbox.want('a', null)
  assert.deepEqual(sent().length, 2)
  await calls[1].done()
  assert.deepEqual(sent(), ['a refine -', 'a refine Loose outline', 'a undo'])
})

test('what was wanted for a moment only is not sent', async () => {
  const { outbox, calls, sent } = server()
  outbox.want('a', REFINE)
  outbox.want('a', LOOSE)
  outbox.want('a', REFINE)
  await calls[0].done()
  assert.deepEqual(sent(), ['a refine -'])
  assert.equal(outbox.pending, 0)
})

test('pictures do not wait for each other, up to four at once', async () => {
  const { outbox, calls, sent, seen } = server()
  for (const key of ['a', 'b', 'c', 'd', 'e']) outbox.want(key, REFINE)
  assert.equal(sent().length, 4)
  await calls[2].done()
  assert.equal(sent().at(-1), 'e refine -')
  for (const at of [0, 1, 3, 4]) await calls[at].done()
  assert.deepEqual(seen.idle, [true])
})

test('an answer that comes late does not bring old counts back', async () => {
  const { outbox, calls, seen } = server()
  outbox.want('a', REFINE)
  outbox.want('b', REFINE)
  await calls[1].done(2)
  await calls[0].done(1)
  assert.deepEqual(seen.stats, [2])
})

test('a failure is kept until it is tried again', async () => {
  const { outbox, calls, sent, seen } = server()
  outbox.want('a', REFINE)
  await calls[0].fail(new Error('Network Error'))
  assert.deepEqual([outbox.failed, outbox.pending, seen.failed], [['a'], 0, [REFINE]])
  assert.deepEqual(outbox.unsaved, [])
  outbox.retry()
  assert.deepEqual([outbox.failed, outbox.pending, sent().length], [[], 1, 2])
  await calls[1].done()
  assert.equal(outbox.pending, 0)
})

test('taking back after a lost connection asks the server, because it may have the vote', async () => {
  const { outbox, calls, sent } = server()
  outbox.want('a', REFINE)
  await calls[0].fail(refusal(502))
  outbox.want('a', null)
  assert.equal(sent().at(-1), 'a undo')
})

test('taking back what the server refused needs no request', async () => {
  const { outbox, calls, sent } = server()
  outbox.want('a', REFINE)
  await calls[0].fail(refusal(422))
  outbox.want('a', null)
  assert.deepEqual([sent().length, outbox.failed, outbox.pending], [1, [], 0])
})

test('a reason given while the verdict fails is sent with it', async () => {
  const { outbox, calls, sent, seen } = server()
  outbox.want('a', REFINE)
  outbox.want('a', LOOSE)
  await calls[0].fail(new Error('Network Error'))
  assert.deepEqual([sent().at(-1), seen.failed], ['a refine Loose outline', []])
})

test('withdraw says whether it worked, and leaves nothing behind when it did not', async () => {
  const { outbox, calls } = server()
  const good = outbox.withdraw('a')
  const bad = outbox.withdraw('b')
  await calls[0].done()
  await calls[1].fail(refusal(404))
  assert.deepEqual([await good, await bad, outbox.failed], [true, false, []])
})

test('withdraw waits for a verdict that is on its way', async () => {
  const { outbox, calls, sent } = server()
  outbox.want('a', REFINE)
  const isDone = outbox.withdraw('a')
  assert.deepEqual(sent(), ['a refine -'])
  await calls[0].done()
  assert.deepEqual(sent(), ['a refine -', 'a undo'])
  await calls[1].done()
  assert.equal(await isDone, true)
})

test('a verdict that waited to be saved again still does when taking it back fails', async () => {
  const { outbox, calls, sent, seen } = server()
  outbox.want('a', LOOSE)
  await calls[0].fail(refusal(500))
  const isDone = outbox.withdraw('a')
  await calls[1].fail(refusal(500))
  assert.equal(await isDone, false)
  assert.deepEqual([outbox.failed, outbox.pending, seen.failed], [['a'], 0, [LOOSE, null]])
  outbox.retry()
  assert.equal(sent().at(-1), 'a refine Loose outline')
  await calls[2].done()
  assert.deepEqual([outbox.failed, outbox.pending], [[], 0])
})

test('a verdict that was saved needs nothing more when taking it back fails', async () => {
  const { outbox, calls } = server()
  outbox.want('a', REFINE)
  await calls[0].done()
  const saved = outbox.withdraw('a')
  await calls[1].fail(refusal(500))
  outbox.want('b', REFINE)
  const arrived = outbox.withdraw('b')
  await calls[2].done()
  await calls[3].fail(refusal(403))
  assert.deepEqual([await saved, await arrived, outbox.failed, outbox.pending], [false, false, [], 0])
})
