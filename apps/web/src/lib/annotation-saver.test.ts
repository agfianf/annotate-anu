import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Annotation } from '../types/annotations'
import type { SavePayload } from './annotation-payload.ts'
import { AnnotationSaver, type StoredRow } from './annotation-saver.ts'
import { invert } from './annotation-store.ts'
import { forgetEditsOf, saveEditsOf, saverFor, unsavedEdits } from './job-savers.ts'
import { accepting } from './suggestions.ts'

const target = { serverImageId: 'server-image-a', width: 100, height: 100 }
const other = { serverImageId: 'server-image-b', width: 100, height: 100 }

const shape = (id: string, x = 1, extra: Partial<Annotation> = {}): Annotation => ({
  id, imageId: 'a', type: 'rectangle', labelId: 'label', x, y: 2, width: 3, height: 4, createdAt: 0, updatedAt: 0, ...extra,
} as Annotation)
const add = (after: Annotation) => ({ before: null, after })
const move = (before: Annotation, after: Annotation) => ({ before, after })
const drop = (before: Annotation) => ({ before, after: null })

const failure = (status?: number) => Object.assign(new Error(`status ${status}`), status ? { response: { status } } : {})

/** Behaves like the bulk endpoint: one transaction, plain inserts, 404 for an update of a missing row. */
function server() {
  const rows = new Map<string, StoredRow & { image: string; x: number; prediction_id?: string }>()
  const decided = new Map<string, string>()
  let next = 1
  const fake = {
    rows,
    /** What became of suggestions. */
    decided,
    requests: [] as SavePayload[],
    /** Runs before a request is handled; throw to fail it. */
    before: null as null | ((payload: SavePayload) => void | Promise<void>),
    /** Runs after it was stored; throw to lose the answer. */
    after: null as null | (() => void | Promise<void>),
    api: {
      send: async (payload: SavePayload) => {
        fake.requests.push(structuredClone(payload))
        await fake.before?.(payload)
        const created_ids: Record<string, string> = {}
        const draft = new Map(rows)
        for (const [image, categories] of Object.entries(payload)) {
          const { created, updated, deleted } = categories.detections ?? { created: [], updated: [], deleted: [] }
          for (const id of deleted) if (draft.get(id)?.prediction_id) decided.set(draft.get(id)!.prediction_id!, 'rejected')
          for (const row of created as Array<{ prediction_id?: string }>) if (row.prediction_id) decided.set(row.prediction_id, 'accepted')
          for (const id of deleted) draft.delete(id)
          for (const row of updated as Array<StoredRow & { x_min: number }>) {
            if (!draft.has(row.id)) throw failure(404)
            draft.set(row.id, { ...row, image, x: row.x_min * 100 })
          }
          for (const row of created as Array<{ x_min: number; attributes: { frontendId: string } }>) {
            const id = `row-${next++}`
            created_ids[row.attributes.frontendId] = id
            draft.set(id, { ...row, id, image, x: row.x_min * 100 })
          }
          // Last, as on the server
          for (const id of categories.predictions?.rejected ?? []) if (decided.get(id) !== 'accepted') decided.set(id, 'rejected')
          for (const id of categories.predictions?.reopened ?? []) if (![...draft.values()].some(row => row.prediction_id === id)) decided.set(id, 'open')
        }
        rows.clear()
        draft.forEach((row, id) => rows.set(id, row))
        await fake.after?.()
        return { synced_images: Object.keys(payload), created_ids }
      },
      rows: async (image: string) => [...rows.values()].filter(row => row.image === image),
    },
  }
  return fake
}

const manual = { enabled: false, intervalMs: 1, settleMs: 0 }
const xs = (fake: ReturnType<typeof server>) => [...fake.rows.values()].map(row => Math.round(row.x)).sort((a, b) => a - b)

test('creates, updates and deletes end in the state the user sees', async () => {
  const fake = server()
  const saver = new AnnotationSaver(fake.api, manual)
  saver.edit([add(shape('1')), add(shape('2', 5))], target)
  assert.equal(saver.getState().pending, 2)
  await saver.flush()
  assert.deepEqual(xs(fake), [1, 5])
  saver.edit([move(shape('1'), shape('1', 9)), drop(shape('2', 5))], target)
  await saver.flush()
  assert.deepEqual(xs(fake), [9])
  assert.equal(saver.getState().pending, 0)
  assert.equal(saver.getState().phase, 'idle')
})

test('an annotation added and deleted before saving is never sent', async () => {
  const fake = server()
  const saver = new AnnotationSaver(fake.api, manual)
  saver.edit([add(shape('1'))], target)
  saver.edit([drop(shape('1'))], target)
  assert.equal(saver.getState().pending, 0)
  await saver.flush()
  assert.equal(fake.requests.length, 0)
})

test('an edit made while a create is on its way becomes an update of the same row', async () => {
  const fake = server()
  const saver = new AnnotationSaver(fake.api, manual)
  saver.edit([add(shape('1'))], target)
  fake.before = () => {
    fake.before = null
    saver.edit([move(shape('1'), shape('1', 7))], target)
  }
  await saver.flush()
  assert.deepEqual(xs(fake), [7])
})

test('a delete made while a create is on its way removes the row', async () => {
  const fake = server()
  const saver = new AnnotationSaver(fake.api, manual)
  saver.edit([add(shape('1'))], target)
  fake.before = () => {
    fake.before = null
    saver.edit([drop(shape('1'))], target)
  }
  await saver.flush()
  assert.deepEqual(xs(fake), [])
})

test('undoing a delete stores the annotation again, whether or not the delete was already saved', async () => {
  const fake = server()
  const saver = new AnnotationSaver(fake.api, manual)
  saver.edit([add(shape('1'))], target)
  await saver.flush()
  const old = shape('1', 1, { backendId: 'row-1' })
  saver.edit([drop(old)], target)
  saver.edit([add(old)], target)
  await saver.flush()
  assert.deepEqual([...fake.rows.keys()], ['row-1'], 'delete not sent yet: same row')
  saver.edit([drop(old)], target)
  await saver.flush()
  assert.equal(fake.rows.size, 0)
  saver.edit([add(old)], target)
  await saver.flush()
  assert.deepEqual([...fake.rows.keys()], ['row-2'], 'delete sent: a new row, although the restored object still names the old one')
  saver.edit([move(old, shape('1', 8, { backendId: 'row-1' }))], target)
  await saver.flush()
  assert.deepEqual(xs(fake), [8])
})

test('a lost answer does not store an annotation twice', async () => {
  const fake = server()
  const saver = new AnnotationSaver(fake.api, manual)
  const created: string[] = []
  saver.listen({ onCreated: (_image, id, backendId) => created.push(`${id}=${backendId}`) })
  saver.edit([add(shape('1')), add(shape('2', 5))], target)
  fake.after = () => { fake.after = null; throw failure() }
  await assert.rejects(saver.flush())
  assert.equal(saver.getState().phase, 'error')
  assert.equal(saver.getState().pending, 2)
  await saver.flush()
  assert.deepEqual(xs(fake), [1, 5])
  assert.deepEqual(created.sort(), ['1=row-1', '2=row-2'])
})

test('deleting an annotation whose create got no answer removes it from the server', async () => {
  const fake = server()
  const saver = new AnnotationSaver(fake.api, manual)
  saver.edit([add(shape('1'))], target)
  fake.after = () => { fake.after = null; throw failure(502) }
  await assert.rejects(saver.flush())
  saver.edit([drop(shape('1'))], target)
  assert.equal(saver.getState().pending, 1)
  await saver.flush()
  assert.equal(fake.rows.size, 0)
})

test('one edit the server refuses does not hold back the others', async () => {
  const fake = server()
  const saver = new AnnotationSaver(fake.api, manual)
  const failures: string[] = []
  saver.listen({ onFailed: message => failures.push(message) })
  fake.before = payload => {
    for (const image of Object.values(payload)) {
      if (image.detections?.created.some(row => (row as { label_id: string }).label_id === 'bad')) throw failure(422)
    }
  }
  saver.edit([add(shape('1')), add(shape('2', 2, { labelId: 'bad' })), add(shape('3', 3))], target)
  saver.edit([add(shape('4', 4, { imageId: 'b' }))], other)
  await assert.rejects(saver.flush())
  assert.deepEqual(xs(fake), [1, 3, 4])
  const state = saver.getState()
  assert.equal(state.pending, 1)
  assert.equal(state.phase, 'error')
  assert.deepEqual([...state.images], [['a', { count: 1, hasError: true }]])
  assert.equal(failures.length, 1)
  saver.edit([move(shape('2'), shape('2', 2))], target)
  await saver.flush()
  assert.deepEqual(xs(fake), [1, 2, 3, 4])
  assert.equal(saver.getState().phase, 'idle')
})

test('editing an annotation that somebody else deleted stores it again', async () => {
  const fake = server()
  const saver = new AnnotationSaver(fake.api, manual)
  saver.edit([move(shape('1', 1, { backendId: 'gone' }), shape('1', 6, { backendId: 'gone' }))], target)
  await saver.flush()
  assert.deepEqual(xs(fake), [6])
})

test('the same ID on two images stays apart', async () => {
  const fake = server()
  const saver = new AnnotationSaver(fake.api, manual)
  saver.edit([add(shape('1'))], target)
  saver.edit([add(shape('1', 5, { imageId: 'b' }))], other)
  assert.equal(saver.getState().pending, 2)
  await saver.flush()
  saver.edit([drop(shape('1'))], target)
  await saver.flush()
  assert.deepEqual(xs(fake), [5])
})

test('unsaved edits are laid over annotations that load later', async () => {
  const fake = server()
  const saver = new AnnotationSaver(fake.api, manual)
  const loaded = [shape('1', 1, { backendId: 'r1' }), shape('2', 2, { backendId: 'r2' }), shape('3', 3, { backendId: 'r3' })]
  saver.edit([add(shape('new', 8)), move(loaded[0], shape('1', 9, { backendId: 'r1' })), drop(loaded[1])], target)
  const merged = saver.merge('a', loaded) as Array<Annotation & { x: number }>
  assert.deepEqual(merged.map(a => [a.id, a.x]), [['1', 9], ['3', 3], ['new', 8]])
  assert.equal(saver.merge('b', []).length, 0)
})

test('saving happens by itself, backs off while it fails and recovers', async () => {
  const fake = server()
  const saver = new AnnotationSaver(fake.api, { enabled: true, intervalMs: 5, settleMs: 0 })
  const failures: string[] = []
  saver.listen({ onFailed: message => failures.push(message) })
  let broken = 3
  fake.before = () => { if (broken-- > 0) throw failure(500) }
  saver.edit([add(shape('1'))], target)
  const until = async (ok: () => boolean) => { for (let i = 0; i < 400 && !ok(); i++) await new Promise(r => setTimeout(r, 5)); assert.ok(ok()) }
  await until(() => saver.getState().pending === 0)
  assert.equal(fake.requests.length, 4)
  assert.deepEqual(xs(fake), [1])
  assert.equal(failures.length, 1, 'told once, not for every retry')
})

test('discarding forgets unsaved edits only', async () => {
  const fake = server()
  const saver = new AnnotationSaver(fake.api, manual)
  saver.edit([add(shape('1'))], target)
  await saver.flush()
  saver.edit([move(shape('1'), shape('1', 9)), add(shape('2'))], target)
  saver.discard()
  assert.equal(saver.getState().pending, 0)
  await saver.flush()
  assert.deepEqual(xs(fake), [1])
})

const keysOf = (fake: ReturnType<typeof server>) => fake.requests.flatMap(request => Object.values(request)).flatMap(image => image.detections!.created as Array<{ attributes: { createKey: string } }>).map(row => row.attributes.createKey)

test('every attempt at one create carries the same key, and a later create another', async () => {
  const fake = server()
  const saver = new AnnotationSaver(fake.api, manual)
  saver.edit([add(shape('1')), add(shape('2', 2))], target)
  fake.before = () => { fake.before = null; throw failure(503) }
  await assert.rejects(saver.flush())
  saver.edit([move(shape('1'), shape('1', 7))], target)
  await saver.flush()
  const [first, second, ...again] = keysOf(fake)
  assert.ok(first && second && first !== second)
  assert.deepEqual(again, [first, second], 'also when the shape was edited in between')
  saver.edit([drop(shape('1', 7))], target)
  await saver.flush()
  saver.edit([add(shape('1', 7))], target)
  await saver.flush()
  assert.notEqual(keysOf(fake).at(-1), first, 'it was deleted and is created anew')
  assert.deepEqual(xs(fake), [2, 7])
})

test('after a lost answer the row with the key is taken, not another one with the same ID', async () => {
  const fake = server()
  const saver = new AnnotationSaver(fake.api, manual)
  fake.rows.set('twin', { id: 'twin', image: target.serverImageId, x: 50, attributes: { frontendId: '1' } })
  saver.edit([add(shape('1'))], target)
  fake.after = () => { fake.after = null; throw failure() }
  await assert.rejects(saver.flush())
  saver.edit([move(shape('1'), shape('1', 9))], target)
  await saver.flush()
  assert.deepEqual(xs(fake), [9, 50])
})

test('a create that the server knows by its key is answered with the row it has', async () => {
  const fake = server()
  const saver = new AnnotationSaver({ ...fake.api, send: async images => ({ synced_images: Object.keys(images), created_ids: { 1: 'row-known' } }) }, manual)
  const created: string[] = []
  saver.listen({ onCreated: (_image, _id, backendId) => created.push(backendId) })
  saver.edit([add(shape('1'))], target)
  await saver.flush()
  assert.deepEqual([created, saver.getState().pending], [['row-known'], 0])
})

test('an answer from before a save does not hide or bring back what was saved', async () => {
  const fake = server()
  const saver = new AnnotationSaver(fake.api, manual)
  const old = shape('old', 3, { backendId: 'r-old' }), moved = shape('moved', 4, { backendId: 'r-moved' })
  fake.rows.set('r-old', { id: 'r-old', image: target.serverImageId, x: 3 })
  fake.rows.set('r-moved', { id: 'r-moved', image: target.serverImageId, x: 4 })
  const since = Date.now()
  saver.edit([add(shape('new')), drop(old), move(moved, shape('moved', 8, { backendId: 'r-moved' }))], target)
  await saver.flush()
  const merged = saver.merge('a', [old, moved], since) as Array<Annotation & { x: number }>
  assert.deepEqual(merged.map(a => [a.id, a.x, a.backendId]), [['moved', 8, 'r-moved'], ['new', 1, 'row-1']])
  assert.deepEqual(saver.merge('a', [moved], Date.now() + 5000), [moved], 'a later answer is the truth')
})

test('a shape that somebody else deleted and restored is not stored a second time', async () => {
  const fake = server()
  const saver = new AnnotationSaver(fake.api, manual)
  saver.edit([add(shape('1'))], target)
  await saver.flush()
  fake.rows.clear()
  fake.rows.set('restored', { id: 'restored', image: target.serverImageId, x: 1 })
  const [loaded] = saver.merge('a', [shape('1', 1, { backendId: 'restored' })], Date.now() + 5000)
  saver.edit([move(loaded, { ...loaded, x: 6 } as Annotation)], target)
  await saver.flush()
  assert.deepEqual([...fake.rows].map(([id, { x }]) => [id, x]), [['restored', 6]])
})

test('a restored shape does not take over another row with the same ID', async () => {
  const fake = server()
  const saver = new AnnotationSaver(fake.api, manual)
  const first = shape('1', 1, { backendId: 'r1' }), twin = shape('1', 50, { backendId: 'r2' })
  fake.rows.set('r1', { id: 'r1', image: target.serverImageId, x: 1 })
  fake.rows.set('r2', { id: 'r2', image: target.serverImageId, x: 50 })
  saver.edit([drop(first)], target)
  await saver.flush()
  saver.edit([add(first)], target)
  const merged = saver.merge('a', [twin], Date.now() + 5000)
  assert.deepEqual(merged.map(a => a.id), ['backend-r2', '1'])
  await saver.flush()
  assert.deepEqual(xs(fake), [1, 50])
})

test('of two rows with one ID, an edit made while loading stays with its own row', () => {
  const saver = new AnnotationSaver(server().api, manual)
  const own = shape('1', 1, { backendId: 'r1' })
  saver.edit([move(own, shape('1', 5, { backendId: 'r1' }))], target)
  // Loaded in the other order, the names are the other way round
  const merged = saver.merge('a', [shape('1', 50, { backendId: 'r2' }), shape('backend-r1', 1, { backendId: 'r1' })]) as Array<Annotation & { x: number }>
  assert.deepEqual(merged.map(a => [a.id, a.x, a.backendId]), [['backend-r2', 50, 'r2'], ['1', 5, 'r1']])
})

test('at sign-out the edits of that user are stored, or forgotten for good', async () => {
  const fake = server(), others = server()
  const saver = saverFor('anna', 'job', () => new AnnotationSaver(fake.api, manual))
  assert.equal(saverFor('anna', 'job', () => assert.fail('the same user finds the edits again')), saver)
  const other = saverFor('ben', 'job', () => new AnnotationSaver(others.api, manual))
  assert.notEqual(other, saver)
  other.edit([add(shape('b'))], target)
  saver.edit([add(shape('1'))], target)
  await saveEditsOf('anna')
  assert.deepEqual([xs(fake), unsavedEdits('anna'), unsavedEdits()], [[1], 0, 1])

  // The first of two requests hangs while the user signs out: the second is never sent
  let release = () => {}
  fake.before = () => new Promise<void>(resolve => { release = resolve })
  saver.edit([add(shape('2', 2)), add(shape('2', 3, { imageId: 'b' }))], target)
  await assert.rejects(saveEditsOf('anna', 20), /too long/)
  assert.equal(unsavedEdits('anna'), 2)
  forgetEditsOf('anna')
  assert.equal(unsavedEdits('anna'), 0)
  release()
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.equal(fake.requests.length, 2)
  await saver.flush()
  assert.equal(fake.requests.length, 2)
  assert.equal(unsavedEdits(), 1, 'those of the other user are still there')
})

const suggestion = (id: string, x = 1) => shape(id, x, { isSuggestion: true, predictionId: id, isAutoGenerated: true, confidence: 0.9 })

test('accepting, rejecting and undoing suggestions end as the user left them', async () => {
  const fake = server()
  const saver = new AnnotationSaver(fake.api, manual)
  const accepted = accepting([suggestion('s1')])
  saver.edit(accepted, target)
  saver.edit([drop(suggestion('s2', 5))], target)
  assert.equal(saver.getState().pending, 2)
  await saver.flush()
  assert.deepEqual([...fake.decided], [['s1', 'accepted'], ['s2', 'rejected']])
  assert.deepEqual(xs(fake), [1])

  saver.edit(invert(accepted), target)
  saver.edit([add(suggestion('s2', 5))], target)
  await saver.flush()
  assert.deepEqual([...fake.decided], [['s1', 'open'], ['s2', 'open']])
  assert.deepEqual(xs(fake), [])
  assert.equal(saver.getState().pending, 0)
})

test('a suggestion accepted and undone before saving leaves no label behind', async () => {
  const fake = server()
  const saver = new AnnotationSaver(fake.api, manual)
  const accepted = accepting([suggestion('s1')])
  saver.edit(accepted, target)
  saver.edit(invert(accepted), target)
  await saver.flush()
  assert.deepEqual(xs(fake), [])
  assert.notEqual(fake.decided.get('s1'), 'accepted')
  assert.notEqual(fake.decided.get('s1'), 'rejected')
})

test('a label deleted before the server heard that it was a suggestion rejects the suggestion', async () => {
  const fake = server()
  const saver = new AnnotationSaver(fake.api, manual)
  const accepted = accepting([suggestion('s1')])
  saver.edit(accepted, target)
  saver.edit([drop(accepted[1].after!)], target)
  await saver.flush()
  assert.equal(fake.decided.get('s1'), 'rejected')
  // And bringing it back takes that back too
  saver.edit([add(accepted[1].after!)], target)
  await saver.flush()
  assert.equal(fake.decided.get('s1'), 'accepted')
})

test('decisions are sent again after a lost answer', async () => {
  const fake = server()
  const saver = new AnnotationSaver(fake.api, manual)
  saver.edit([drop(suggestion('s1'))], target)
  fake.after = () => { fake.after = null; throw failure() }
  await assert.rejects(saver.flush())
  assert.equal(saver.getState().pending, 1)
  await saver.flush()
  assert.equal(fake.decided.get('s1'), 'rejected')
  assert.equal(saver.getState().pending, 0)
})

test('suggestions loaded from before a decision do not come back', async () => {
  const fake = server()
  const saver = new AnnotationSaver(fake.api, manual)
  const loaded = [suggestion('s1'), suggestion('s2', 5), suggestion('s3', 9)]
  const asked = Date.now() - 1
  saver.edit(accepting([loaded[0]]), target)
  saver.edit([drop(loaded[1])], target)
  const left = () => saver.mergeSuggestions('a', loaded, asked).map(a => a.id)
  assert.deepEqual(left(), ['s3'])
  await saver.flush()
  assert.deepEqual(left(), ['s3'], 'the answer may be from before')
  saver.edit([add(loaded[1])], target)
  assert.deepEqual(saver.mergeSuggestions('a', [loaded[2]], asked).map(a => a.id), ['s3', 's2'])
  assert.deepEqual(saver.mergeSuggestions('b', loaded, asked).length, 3, 'another image')
})
