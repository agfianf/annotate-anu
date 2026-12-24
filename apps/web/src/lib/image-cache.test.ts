import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ImageCache } from './image-cache.ts'

const tick = () => new Promise(resolve => setTimeout(resolve, 0))

function setup(maxPixels = 100) {
  const started: string[] = []
  const aborted: string[] = []
  const released: string[] = []
  const answers = new Map<string, { resolve: (id: string) => void; reject: (error: Error) => void }>()
  const cache = new ImageCache<string>({
    load: (id, signal) => {
      started.push(id)
      signal.addEventListener('abort', () => aborted.push(id))
      return new Promise((resolve, reject) => answers.set(id, { resolve, reject }))
    },
    pixels: () => 10,
    release: id => released.push(id),
    maxPixels,
  })
  const arrive = async (id: string) => { answers.get(id)!.resolve(id); await tick() }
  const fail = async (id: string) => { answers.get(id)!.reject(new Error('gone')); await tick() }
  return { cache, started, aborted, released, arrive, fail }
}

test('the image on screen is loaded before its neighbours', async () => {
  const { cache, started, arrive } = setup()
  cache.want(['b', 'c', 'a'])
  assert.deepEqual(started, ['b'])
  await arrive('b')
  assert.deepEqual(started, ['b', 'c', 'a'])
  assert.equal(cache.get('b'), 'b')
  assert.equal(cache.status('c'), 'loading')
})

test('loads for images the user has left are cancelled and their results dropped', async () => {
  const { cache, started, aborted, released, arrive } = setup()
  cache.want(['a', 'b'])
  cache.want(['b', 'c'])
  assert.deepEqual(aborted, ['a'])
  assert.deepEqual(started, ['a', 'b'])
  await arrive('a')
  assert.equal(cache.get('a'), undefined)
  assert.deepEqual(released, ['a'])
})

test('the image used longest ago goes first, a wanted one never', async () => {
  const { cache, released, arrive } = setup(20)
  for (const id of ['a', 'b', 'c']) {
    cache.want([id])
    await arrive(id)
  }
  assert.deepEqual(released, ['a'])
  cache.want(['b'])
  cache.want(['d', 'b'])
  await arrive('d')
  assert.deepEqual(released, ['a', 'c'])
  assert.equal(cache.get('b'), 'b')
})

test('a failed load is reported and can be tried again', async () => {
  const { cache, started, arrive, fail } = setup()
  const log = console.error
  console.error = () => {}
  cache.want(['a', 'b'])
  await fail('a')
  console.error = log
  assert.equal(cache.status('a'), 'error')
  assert.deepEqual(started, ['a', 'b'])
  cache.retry('a')
  assert.equal(cache.status('a'), 'loading')
  await arrive('a')
  assert.equal(cache.status('a'), 'ready')
})
