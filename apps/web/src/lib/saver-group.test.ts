import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Annotation } from '../types/annotations'
import type { SavePayload } from './annotation-payload.ts'
import { AnnotationSaver, type StoredRow } from './annotation-saver.ts'
import { SaverGroup } from './saver-group.ts'

/** The same picture is in job 1 and in job 2. */
const images = [
  { id: 'one-in-1', jobId: '1', savedAs: 'picture' },
  { id: 'two-in-1', jobId: '1', savedAs: 'other picture' },
  { id: 'one-in-2', jobId: '2', savedAs: 'picture' },
]
const target = (serverImageId: string) => ({ serverImageId, width: 100, height: 100 })
const shape = (imageId: string, id: string, extra: Partial<Annotation> = {}): Annotation => ({
  id, imageId, type: 'rectangle', labelId: 'label', x: 1, y: 2, width: 3, height: 4, createdAt: 0, updatedAt: 0, ...extra,
} as Annotation)

function setUp() {
  const requests: Array<{ job: string; payload: SavePayload }> = []
  const down = new Set<string>()
  const savers = new Map<string, AnnotationSaver>()
  let next = 1
  const group = new SaverGroup(images, job => {
    const saver = new AnnotationSaver({
      send: async payload => {
        requests.push({ job, payload: structuredClone(payload) })
        if (down.has(job)) throw new Error('down')
        const created_ids: Record<string, string> = {}
        for (const { detections } of Object.values(payload)) for (const row of (detections?.created ?? []) as StoredRow[]) created_ids[row.attributes!.frontendId as string] = `row-${next++}`
        return { synced_images: Object.keys(payload), created_ids }
      },
      rows: async () => [],
    }, { enabled: false, intervalMs: 1, settleMs: 0 })
    savers.set(job, saver)
    return saver
  })
  const draw = (imageId: string, id: string) => group.edit([{ before: null, after: shape(imageId, id) }], target(imageId))
  return { group, savers, requests, down, draw }
}

test('each edit goes to the job of its image, also when both jobs have the same picture', async () => {
  const { group, savers, requests, draw } = setUp()
  assert.equal(savers.size, 2, 'one saver for each job')
  draw('one-in-1', 'a')
  draw('two-in-1', 'b')
  draw('one-in-2', 'c')
  await group.flush()
  const sent = requests.map(({ job, payload }) => [job, Object.keys(payload).sort()])
  assert.deepEqual(sent.sort(), [['1', ['one-in-1', 'two-in-1']], ['2', ['one-in-2']]])
  assert.equal(group.getState().pending, 0)
})

test('a job that fails keeps its edits and says so, and the other is stored', async () => {
  const { group, savers, down, draw } = setUp()
  const failures: string[] = []
  group.listen({ onFailed: message => failures.push(message) })
  down.add('1')
  draw('one-in-1', 'a')
  draw('one-in-2', 'c')
  await assert.rejects(group.flush(), /down/)
  const state = group.getState()
  assert.equal(savers.get('2')!.getState().pending, 0)
  assert.equal(state.pending, 1)
  assert.equal(state.phase, 'error')
  assert.equal(state.error, 'Job 1: down')
  assert.deepEqual([...state.images], [['one-in-1', { count: 1, hasError: true }]])
  assert.deepEqual(failures, ['Job 1: down'])
  // The failure stays in sight while the other job works, and is over when its own edits are stored
  draw('one-in-2', 'd')
  assert.equal(group.getState().phase, 'error')
  down.clear()
  await group.flush()
  assert.deepEqual([group.getState().phase, group.getState().error, group.getState().pending], ['idle', null, 0])
})

test('with an image only its job is waited for', async () => {
  const { group, down, requests, draw } = setUp()
  down.add('1')
  draw('one-in-1', 'a')
  draw('one-in-2', 'c')
  await group.flush('one-in-2')
  assert.deepEqual(requests.map(({ job }) => job), ['2'])
  assert.equal(group.getState().pending, 1)
})

test('discarding forgets what no job has stored yet', async () => {
  const { group, requests, draw } = setUp()
  draw('one-in-1', 'a')
  draw('one-in-2', 'c')
  group.discard()
  assert.equal(group.getState().pending, 0)
  await group.flush()
  assert.equal(requests.length, 0)
})

test('the page of the job finds what was edited in the set, and the set what was edited there', () => {
  const { group, savers, draw } = setUp()
  draw('one-in-1', 'a')
  const [there] = savers.get('1')!.merge('picture', [])
  assert.deepEqual([there.id, there.imageId], ['a', 'picture'])

  const stored = shape('picture', 'b', { backendId: 'row' })
  savers.get('2')!.edit([{ before: stored, after: null }], target('one-in-2'))
  assert.deepEqual(group.merge('one-in-2', [shape('one-in-2', 'b', { backendId: 'row' })]), [])
  // The same picture in the other job is another image
  assert.deepEqual(group.merge('one-in-1', []).map(({ id, imageId }) => [id, imageId]), [['a', 'one-in-1']])
})

test('a suggestion that was rejected in the set is gone in the job as well', () => {
  const { group, savers } = setUp()
  const suggestion = (imageId: string) => shape(imageId, 's', { predictionId: 's', isSuggestion: true })
  group.edit([{ before: suggestion('one-in-1'), after: null }], target('one-in-1'))
  assert.deepEqual(savers.get('1')!.mergeSuggestions('picture', [suggestion('picture')]), [])
  assert.deepEqual(group.mergeSuggestions('one-in-1', [suggestion('one-in-1')]), [])
  assert.equal(group.mergeSuggestions('one-in-2', [suggestion('one-in-2')]).length, 1)
})

test('new rows are told under the name that the image has here', async () => {
  const { group, savers, draw } = setUp()
  const created: string[][] = []
  group.listen({ onCreated: (...row) => created.push(row) })
  draw('one-in-2', 'c')
  // Left over from a visit to the job, of an image that is not in the set
  savers.get('2')!.edit([{ before: null, after: shape('elsewhere', 'x') }], target('elsewhere'))
  assert.equal(group.getState().pending, 2, 'it is not stored either, so it counts')
  assert.deepEqual([...group.getState().images.keys()], ['one-in-2'])
  await group.flush()
  assert.deepEqual(created.map(([imageId, id]) => [imageId, id]), [['one-in-2', 'c']])
})

test('the sum stays the same object until a job changes', () => {
  const { group, draw } = setUp()
  const before = group.getState()
  assert.equal(group.getState(), before)
  let calls = 0
  const stop = group.subscribe(() => calls++)
  draw('one-in-2', 'c')
  assert.ok(calls > 0)
  const after = group.getState()
  assert.notEqual(after, before)
  assert.equal(group.getState(), after)
  stop()
  calls = 0
  draw('one-in-1', 'a')
  assert.equal(calls, 0)
})

test('an image of no job is an error, not a lost edit', () => {
  const { draw } = setUp()
  assert.throws(() => draw('unknown', 'a'), /belongs to no job/)
})
