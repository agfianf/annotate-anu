import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Annotation, PolygonAnnotation, RectangleAnnotation } from '../../types/annotations'
import { CanvasState, finishPolygon, pasted, pressPolygon, pressRectangle, pressSelect, removeHandle, type CanvasModel, type NewShape } from './gestures.ts'
import { AnnotationIndex } from './hit-test.ts'
import { CanvasView } from './view.ts'

const base = { imageId: 'i', labelId: 'l', createdAt: 0, updatedAt: 0 }
const box = (id: string, x: number, y: number, width = 100, height = 100): RectangleAnnotation => ({ ...base, id, type: 'rectangle', x, y, width, height })
const triangle: PolygonAnnotation = { ...base, id: 't', type: 'polygon', points: [{ x: 500, y: 500 }, { x: 700, y: 500 }, { x: 500, y: 700 }] }
const plain = { shift: false, ctrl: false }

/** A canvas where one screen pixel is one image pixel. */
function setup(annotations: Annotation[], selectedIds: string[] = [], { suggestions = [] as Annotation[], isDeciding = false } = {}) {
  const view = new CanvasView()
  view.setCanvas({ width: 1000, height: 1000 })
  view.setImage({ width: 1000, height: 1000 })
  const state = new CanvasState()
  const added: NewShape[] = []
  const updated: Annotation[] = []
  let tooSmall = 0
  let ids = selectedIds
  let chosenIds: string[] = []
  const model = (): CanvasModel => ({
    tool: 'select', image: { width: 1000, height: 1000 }, selectedIds: ids,
    selected: annotations.filter(a => ids.includes(a.id)), resting: new AnnotationIndex(annotations).without(annotations.filter(a => ids.includes(a.id))),
    suggested: new AnnotationIndex(suggestions).without(suggestions.filter(a => chosenIds.includes(a.id))), chosen: suggestions.filter(a => chosenIds.includes(a.id)), isDeciding,
    // As on the page, where only one of the two can be
    onChoose: next => { chosenIds = next; if (next.length > 0) ids = [] },
    onSelect: next => { ids = next; chosenIds = [] }, onAdd: shape => added.push(shape), onUpdate: list => updated.push(...list), onTooSmall: () => { tooSmall++ },
  })
  const press = (from: [number, number], to?: [number, number], keys = plain) => {
    const gesture = pressSelect(model, state, view, { x: from[0], y: from[1] }, keys)
    const end = to ?? from
    if (to) gesture.move?.({ x: end[0], y: end[1] })
    gesture.end?.({ x: end[0], y: end[1] }, !!to)
  }
  return { view, state, added, updated, model, press, selected: () => ids, chosen: () => chosenIds, tooSmall: () => tooSmall }
}

test('a click selects, with Shift it adds and removes, on empty space it clears', () => {
  const c = setup([box('a', 0, 0), box('b', 200, 0)])
  c.press([50, 50])
  assert.deepEqual(c.selected(), ['a'])
  c.press([250, 50], undefined, { shift: true, ctrl: false })
  assert.deepEqual(c.selected(), ['a', 'b'])
  c.press([50, 50], undefined, { shift: true, ctrl: false })
  assert.deepEqual(c.selected(), ['b'])
  c.press([900, 900])
  assert.deepEqual(c.selected(), [])
})

test('releasing somewhere else is not a click', () => {
  const c = setup([box('a', 0, 0)])
  c.press([50, 50], [400, 400])
  assert.deepEqual(c.selected(), [])
})

test('a frame selects what it touches', () => {
  const c = setup([box('a', 100, 100), box('b', 300, 100), triangle])
  c.press([20, 20], [320, 150])
  assert.deepEqual(c.selected(), ['a', 'b'])
  c.press([900, 900], [600, 480], { shift: true, ctrl: false })
  assert.deepEqual(c.selected(), ['a', 'b', 't'])
})

test('dragging moves everything selected and cuts at the edge', () => {
  const c = setup([box('a', 100, 100), triangle], ['a', 't'])
  c.press([150, 150], [30, 150])
  assert.deepEqual(c.updated.map(a => a.id), ['a', 't'])
  assert.equal((c.updated[0] as RectangleAnnotation).x, 0)
  assert.equal((c.updated[0] as RectangleAnnotation).width, 80)
  assert.equal((c.updated[1] as PolygonAnnotation).points[0].x, 380)
})

test('a polygon point is dragged, inserted and removed', () => {
  const c = setup([triangle], ['t'])
  c.press([702, 501], [752, 551])
  assert.deepEqual((c.updated.pop() as PolygonAnnotation).points[1], { x: 750, y: 550 })
  c.press([600, 510], undefined, { shift: false, ctrl: true })
  const four = c.updated.pop() as PolygonAnnotation
  assert.deepEqual(four.points[1], { x: 600, y: 510 })
  removeHandle(c.model(), c.view, { x: 500, y: 500 })
  assert.equal(c.updated.length, 0, 'three points are the least')
  const d = setup([four], ['t'])
  removeHandle(d.model(), d.view, { x: 600, y: 510 })
  assert.equal((d.updated[0] as PolygonAnnotation).points.length, 3)
})

test('two clicks make a box, cut to the image; a tiny one is refused', () => {
  const c = setup([])
  pressRectangle(c.model(), c.state, { x: 100, y: 100 })
  pressRectangle(c.model(), c.state, { x: -50, y: 40 })
  assert.deepEqual({ ...c.added[0], id: '' }, { id: '', type: 'rectangle', x: 0, y: 40, width: 100, height: 60 })
  pressRectangle(c.model(), c.state, { x: 100, y: 100 })
  pressRectangle(c.model(), c.state, { x: 104, y: 200 })
  assert.equal(c.added.length, 1)
  assert.equal(c.tooSmall(), 1)
  assert.equal(c.state.draft.get(), null)
})

test('a polygon closes on its first point or with a double click', () => {
  const c = setup([])
  for (const [x, y] of [[10, 10], [200, 10], [200, 200], [15, 14]]) pressPolygon(c.model(), c.state, c.view, { x, y })
  assert.equal((c.added[0] as PolygonAnnotation).points.length, 3)
  for (const [x, y] of [[10, 10], [200, 10], [200, 10]]) pressPolygon(c.model(), c.state, c.view, { x, y })
  finishPolygon(c.model(), c.state, c.view)
  assert.equal(c.added.length, 1, 'two different points are not a shape')
  for (const [x, y] of [[200, 200], [200, 201]]) pressPolygon(c.model(), c.state, c.view, { x, y })
  finishPolygon(c.model(), c.state, c.view)
  assert.equal((c.added[1] as PolygonAnnotation).points.length, 3)
})

test('a pasted box starts at the pointer, a pasted polygon is centred on it', () => {
  const image = { width: 1000, height: 1000 }
  assert.deepEqual({ ...pasted(box('a', 0, 0), { x: 950, y: 10 }, image), id: '' }, { id: '', type: 'rectangle', x: 950, y: 10, width: 50, height: 100 })
  assert.deepEqual((pasted(triangle, { x: 200, y: 200 }, image) as PolygonAnnotation).points[0], { x: 100, y: 100 })
  assert.equal((pasted(box('a', 5, 5), null, image) as RectangleAnnotation).x, 25)
})

const suggested = (id: string, x: number, y: number, size = 100): Annotation => ({ ...box(id, x, y, size, size), isSuggestion: true })

test('a click chooses a suggestion, and it cannot be dragged away', () => {
  const c = setup([box('a', 0, 0)], ['a'], { suggestions: [suggested('s', 300, 300), suggested('t', 500, 300)] })
  c.press([350, 350])
  assert.deepEqual([c.chosen(), c.selected()], [['s'], []])
  c.press([350, 350], [380, 380])
  assert.equal(c.updated.length, 0)
  assert.equal(c.state.drag.get(), null)
  c.press([550, 350], undefined, { shift: true, ctrl: false })
  assert.deepEqual(c.chosen(), ['s', 't'])
  c.press([900, 900])
  assert.deepEqual(c.chosen(), [], 'a click beside them lets go')
})

test('of a suggestion and an annotation in the same place the smaller one is meant', () => {
  const c = setup([box('large', 0, 0, 400, 400), box('small', 500, 500, 20, 20)], [], { suggestions: [suggested('in', 100, 100), suggested('around', 450, 450, 200)] })
  c.press([150, 150])
  assert.deepEqual(c.chosen(), ['in'])
  c.press([510, 510])
  assert.deepEqual([c.selected(), c.chosen()], [['small'], []])
})

test('a frame takes what the list shows', () => {
  const all = { suggestions: [suggested('s', 200, 0)] }
  const drawing = setup([box('a', 50, 50)], [], all)
  drawing.press([10, 10], [400, 400])
  assert.deepEqual([drawing.selected(), drawing.chosen()], [['a'], []])
  const deciding = setup([box('a', 50, 50)], [], { ...all, isDeciding: true })
  deciding.press([10, 10], [400, 400])
  assert.deepEqual([deciding.selected(), deciding.chosen()], [[], ['s']])
})
