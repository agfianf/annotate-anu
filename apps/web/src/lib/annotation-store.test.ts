import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Annotation } from '../types/annotations'
import { AnnotationHistory } from './annotation-history.ts'
import { AnnotationStore, invert, newAnnotationId, withKnownLabels } from './annotation-store.ts'

const shape = (id: string, imageId = 'a', x = 0): Annotation => ({
  id, imageId, type: 'rectangle', labelId: 'label', x, y: 0, width: 1, height: 1, createdAt: 0, updatedAt: 0,
})
const ids = (store: AnnotationStore, image = 'a') => store.get(image).map(a => a.id).join('')

test('editing one image leaves the list of another untouched', () => {
  const store = new AnnotationStore()
  store.set('a', [shape('1')])
  store.set('b', [shape('1', 'b')])
  const before = store.get('b')
  store.commit([{ before: shape('1'), after: null }])
  assert.equal(ids(store), '')
  assert.equal(store.get('b'), before)
  assert.equal(store.all().length, 1)
})

test('undoing a removal restores the drawing order', () => {
  const store = new AnnotationStore()
  store.set('a', ['1', '2', '3', '4', '5'].map(id => shape(id)))
  const removed = store.commit([shape('4'), shape('2'), shape('1')].map(before => ({ before, after: null })))
  assert.equal(ids(store), '35')
  store.commit(invert(removed))
  assert.equal(ids(store), '12345')
})

test('history undoes and redoes exactly the recorded edits', () => {
  const store = new AnnotationStore()
  const history = new AnnotationHistory()
  store.set('a', [shape('1')])
  const edit = (changes: Parameters<AnnotationStore['commit']>[0]) => history.record(store.commit(changes))
  edit([{ before: null, after: shape('2') }])
  edit([{ before: shape('1'), after: shape('1', 'a', 5) }])
  assert.ok(!history.canUndo('b'))
  store.commit(history.undo('a')!)
  assert.equal((store.get('a')[0] as { x: number }).x, 0)
  store.commit(history.undo('a')!)
  assert.equal(ids(store), '1')
  assert.equal(history.undo('a'), null, 'what was loaded is not undone')
  store.commit(history.redo('a')!)
  store.commit(history.redo('a')!)
  assert.equal(ids(store), '12')
  assert.equal((store.get('a')[0] as { x: number }).x, 5)
  assert.ok(!history.canRedo('a'))
})

test('a new edit clears redo, and old images are forgotten first', () => {
  const history = new AnnotationHistory(2, 2)
  for (const id of ['1', '2', '3']) history.record([{ before: null, after: shape(id) }])
  assert.ok(history.undo('a') && history.undo('a'))
  assert.equal(history.undo('a'), null, 'only the last two steps are kept')
  history.record([{ before: null, after: shape('4') }])
  assert.ok(!history.canRedo('a'))
  history.record([{ before: null, after: shape('1', 'b') }])
  history.record([{ before: null, after: shape('1', 'c') }])
  assert.deepEqual([history.canUndo('a'), history.canUndo('b'), history.canUndo('c')], [false, true, true])
})

test('a shape whose label is gone gets another, or is left out', () => {
  const shapes: Array<Pick<Annotation, 'labelId' | 'attributes'>> = [{ labelId: 'car', attributes: { color: 'red' } }, { labelId: 'gone', attributes: { age: 3 } }]
  assert.deepEqual(withKnownLabels(shapes, [{ id: 'car' }, { id: 'dog' }], 'dog'), [shapes[0], { labelId: 'dog', attributes: undefined }])
  assert.deepEqual(withKnownLabels(shapes, [{ id: 'car' }], null), [shapes[0]])
})

test('new IDs differ within the same millisecond and do not look like server IDs', () => {
  const made = new Set(Array.from({ length: 200 }, newAnnotationId))
  assert.equal(made.size, 200)
  assert.ok([...made].every(id => !/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(id)))
})
