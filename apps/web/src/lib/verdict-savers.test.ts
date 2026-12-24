import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { QCItem, QCStats } from './qc-client'
import { ReviewFlow } from './review-flow.ts'
import { flowFor, forgetVerdictsOf, holdFlow, retryVerdictsOf, saveVerdictsOf, unsavedVerdicts } from './verdict-savers.ts'

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))
const STATS: QCStats = { by_verdict: {}, reviewed: 0, settled: 0, disputed: 0, avg_agreement: 1 }
const items = ['p1', 'p2', 'p3'].map((key): QCItem => ({ item_key: key, image_id: key, job_id: 1, filename: key, s3_key: key, width: 4, height: 3, shapes: [] }))

async function open(userId: string, server: { isDown: boolean; saved: string[]; hangs?: boolean }) {
  const send = async (what: string) => {
    if (server.hangs) await new Promise(() => {})
    if (server.isDown) throw new Error('The session ended')
    server.saved.push(what)
    return STATS
  }
  const nothing = () => undefined
  const create = () =>
    new ReviewFlow(
      { queue: async () => ({ items, remaining: 3 }), save: (key, _, { verdict, tag }) => send(`${userId} ${key} ${verdict} ${tag ?? '-'}`), undo: (key) => send(`${key} undo`), find: async () => null, stats: async () => STATS },
      { onFailed: nothing, onSettled: nothing, onMissing: nothing, onLinkMissing: nothing }
    )
  const flow = flowFor(userId, 'review', create)
  const close = holdFlow(userId, 'review', flow)
  await flow.load()
  return { flow, close, create }
}

test('verdicts that were not saved when the session ended are sent once the same user is back', async () => {
  const server = { isDown: true, saved: [] as string[] }
  const { flow, close, create } = await open('anna', server)
  flow.judge('refine')
  flow.giveReason('Loose outline')
  await tick()
  close()
  assert.deepEqual([unsavedVerdicts('anna'), unsavedVerdicts('ben'), unsavedVerdicts()], [1, 0, 1])
  server.isDown = false
  retryVerdictsOf('ben')
  await tick()
  assert.deepEqual(server.saved, [])
  assert.notEqual(flowFor('ben', 'review', create), flow)
  assert.equal(flowFor('anna', 'review', create), flow)
  retryVerdictsOf('anna')
  await tick()
  assert.deepEqual([server.saved, unsavedVerdicts()], [['anna p1 refine Loose outline'], 0])
  assert.notEqual(flowFor('anna', 'review', create), flow, 'once saved, the review starts anew')
})

test('signing out saves first, says why that failed, and forgets what is left', async () => {
  const server = { isDown: true, saved: [] as string[], hangs: false }
  const { flow } = await open('anna', server)
  await saveVerdictsOf('anna')
  flow.judge('good')
  await tick()
  await assert.rejects(saveVerdictsOf('anna'), /The session ended/)
  server.isDown = false
  await saveVerdictsOf('anna')
  assert.deepEqual([server.saved, unsavedVerdicts('anna')], [['anna p1 good -'], 0])
  server.hangs = true
  flow.judge('bad')
  await assert.rejects(saveVerdictsOf('anna', 10), /too long/)
  assert.equal(unsavedVerdicts('anna'), 1)
  forgetVerdictsOf('anna')
  assert.deepEqual([unsavedVerdicts(), flow.unsaved], [0, 0])
  retryVerdictsOf('anna')
  assert.equal(server.saved.length, 1)
})

test('a review that is closed with everything saved is forgotten', async () => {
  const { flow, close, create } = await open('anna', { isDown: false, saved: [] })
  flow.judge('good')
  close()
  assert.equal(unsavedVerdicts('anna'), 1)
  await tick()
  assert.notEqual(flowFor('anna', 'review', create), flow)
})
