import assert from 'node:assert/strict'
import { test } from 'node:test'
import { inTurn } from './in-turn.ts'

const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

/** A list on screen and the database behind it, as `useStorage` has them. A read takes its copy at `readAt` and shows it later. */
function localPictures(stored: string[], { readAt }: { readAt: number }) {
  const take = inTurn()
  let shown: string[] = []
  return {
    shown: () => shown,
    load: () => take(async () => {
      await pause(readAt)
      const copy = [...stored]
      await pause(10)
      shown = copy
    }),
    add: (name: string) => take(async () => {
      await pause(5)
      stored.push(name)
      await pause(1)
      shown = [...shown, name]
    }),
  }
}

test('a picture added while the stored ones are read is listed once, whether or not the read could see it', async () => {
  for (const readAt of [0, 15]) {
    const pictures = localPictures(['old'], { readAt })
    await Promise.all([pictures.load(), pictures.add('new')])
    assert.deepEqual(pictures.shown(), ['old', 'new'], `read after ${readAt} ms`)
  }
})

test('a picture that is still being stored when everything is read again is listed once', async () => {
  for (const readAt of [0, 15]) {
    const pictures = localPictures(['old'], { readAt })
    await Promise.all([pictures.add('new'), pictures.load()])
    assert.deepEqual(pictures.shown(), ['old', 'new'], `read after ${readAt} ms`)
  }
})

test('a task that fails tells its caller and lets the next one run', async () => {
  const take = inTurn()
  const failed = take(async () => { throw new Error('The disk is full') })
  const next = take(async () => 'done')
  await assert.rejects(failed, /The disk is full/)
  assert.equal(await next, 'done')
})
