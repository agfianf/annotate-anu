import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AnnotationLoader } from './annotation-loader.ts'

/** Requests are named by their images: '1' or '1+2'. */
function setup(concurrency = 2, batchSize = 2) {
  const started: string[] = []
  const open = new Map<string, { resolve: () => void; reject: (error: Error) => void }>()
  const loader = new AnnotationLoader(ids => {
    started.push(ids.join('+'))
    return new Promise((resolve, reject) => open.set(ids.join('+'), { resolve, reject }))
  }, { concurrency, batchSize })
  const finish = async (ids: string, error?: Error) => {
    if (error) open.get(ids)!.reject(error)
    else open.get(ids)!.resolve()
    await new Promise(resolve => setTimeout(resolve))
  }
  return { loader, started, finish }
}

const notFound = () => Object.assign(new Error('gone'), { response: { status: 404 } })

test('the image on screen goes before prepared ones, and images left behind are dropped', async () => {
  const { loader, started, finish } = setup()
  loader.prepare(['1', '2', '3', '4', '5', '6'])
  assert.deepEqual(started, ['1+2', '3+4'])
  const current = loader.load('9')
  assert.deepEqual(started, ['1+2', '3+4', '9'], 'it does not wait for the prepared ones')
  loader.prepare(['10'])
  await finish('9')
  await current
  await finish('1+2')
  await finish('3+4')
  assert.deepEqual(started, ['1+2', '3+4', '9', '10'], '5 and 6 were never requested')
  assert.equal(loader.status('9'), 'ready')
  assert.equal(loader.status('2'), 'ready')
})

test('several callers share one request', async () => {
  const { loader, started, finish } = setup()
  const both = Promise.all([loader.load('1'), loader.load('1')])
  await finish('1')
  await both
  await loader.load('1')
  assert.deepEqual(started, ['1'])
})

test('an image that is on its way with others is not asked for again', async () => {
  const { loader, started, finish } = setup()
  loader.prepare(['1', '2'])
  const second = loader.load('2')
  await finish('1+2')
  await second
  assert.deepEqual(started, ['1+2'])
})

test('a failure is reported and can be tried again', async () => {
  const { loader, finish } = setup()
  const first = loader.load('1')
  const refused = assert.rejects(first, /broken/)
  await finish('1', new Error('broken'))
  await refused
  assert.equal(loader.status('1'), 'error')
  const second = loader.load('1')
  await finish('1')
  await second
  assert.equal(loader.status('1'), 'ready')
})

test('loading everything asks for many at once, reports progress and fails when a request fails', async () => {
  const { loader, started, finish } = setup(5)
  const progress: number[] = []
  const all = loader.loadAll(['1', '2', '3'], done => progress.push(done))
  await finish('3')
  await finish('1+2')
  await all
  assert.deepEqual(started, ['1+2', '3'])
  assert.deepEqual(progress, [0, 1, 2, 3])
  const failing = assert.rejects(loader.loadAll(['3', '4']), /broken/)
  await finish('4', new Error('broken'))
  await failing
})

test('an image that is gone does not take the others of its request with it', async () => {
  const { loader, started, finish } = setup()
  loader.prepare(['1', '2'])
  await finish('1+2', notFound())
  assert.deepEqual(started, ['1+2', '1', '2'])
  await finish('1')
  await finish('2', notFound())
  assert.equal(loader.status('1'), 'ready')
  assert.equal(loader.status('2'), 'error')
})

test('a reload fetches what was loaded before, the image on screen by itself', async () => {
  const { loader, started, finish } = setup(5, 5)
  const all = loader.loadAll(['1', '2', '3'])
  await finish('1+2+3')
  await all
  const again = loader.reload(['1', '2', '3', '4'], '2')
  await new Promise(resolve => setTimeout(resolve))
  assert.deepEqual(started, ['1+2+3', '2', '1+3'])
  await finish('2')
  await finish('1+3')
  await again
  assert.equal(loader.status('4'), 'loading', 'an image nobody loaded is left alone')
})

test('whoever asks for an image right after a reload waits for the new answer', async () => {
  const { loader, started, finish } = setup()
  const first = loader.load('1')
  await finish('1')
  await first
  const again = loader.reload(['1'], '1')
  let isThere = false
  const asked = loader.load('1').then(() => { isThere = true })
  await new Promise(resolve => setTimeout(resolve))
  assert.equal(isThere, false)
  await finish('1')
  await Promise.all([again, asked])
  assert.deepEqual(started, ['1', '1'])
})
