import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AnnotationLoader } from './annotation-loader.ts'

function setup(concurrency = 2) {
  const started: string[] = []
  const open = new Map<string, { resolve: () => void; reject: (error: Error) => void }>()
  const loader = new AnnotationLoader(id => {
    started.push(id)
    return new Promise((resolve, reject) => open.set(id, { resolve, reject }))
  }, concurrency)
  const finish = async (id: string, error?: Error) => {
    if (error) open.get(id)!.reject(error)
    else open.get(id)!.resolve()
    await new Promise(resolve => setTimeout(resolve))
  }
  return { loader, started, finish }
}

test('the image on screen goes before prepared ones, and images left behind are dropped', async () => {
  const { loader, started, finish } = setup()
  loader.prepare(['1', '2', '3', '4'])
  assert.deepEqual(started, ['1', '2'])
  const current = loader.load('9')
  loader.prepare(['10'])
  await finish('1')
  await finish('9')
  await current
  await finish('2')
  assert.deepEqual(started, ['1', '2', '9', '10'], '3 and 4 were never requested')
  assert.equal(loader.status('9'), 'ready')
})

test('several callers share one request', async () => {
  const { loader, started, finish } = setup()
  const both = Promise.all([loader.load('1'), loader.load('1')])
  await finish('1')
  await both
  await loader.load('1')
  assert.deepEqual(started, ['1'])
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

test('loading everything reports progress and fails when an image fails', async () => {
  const { loader, finish } = setup(5)
  const progress: number[] = []
  const all = loader.loadAll(['1', '2', '3'], done => progress.push(done))
  await finish('2')
  await finish('1')
  await finish('3')
  await all
  assert.deepEqual(progress, [0, 1, 2, 3])
  const failing = assert.rejects(loader.loadAll(['3', '4']), /broken/)
  await finish('4', new Error('broken'))
  await failing
})
