import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Annotation, PolygonAnnotation, RectangleAnnotation } from '../../types/annotations'
import { CanvasState, copiesOf, finishPolygon, pasted, pressPolygon, pressRectangle, pressSelect, removeHandle, sizeOfDraft, type CanvasModel, type NewShape } from './gestures.ts'
import { AnnotationIndex } from './hit-test.ts'
import { CanvasView } from './view.ts'

const base = { imageId: 'i', labelId: 'l', createdAt: 0, updatedAt: 0 }
const box = (id: string, x: number, y: number, width = 100, height = 100): RectangleAnnotation => ({ ...base, id, type: 'rectangle', x, y, width, height })
const triangle: PolygonAnnotation = { ...base, id: 't', type: 'polygon', points: [{ x: 500, y: 500 }, { x: 700, y: 500 }, { x: 500, y: 700 }] }
const plain = { shift: false, ctrl: false }

/** A canvas where one screen pixel is one image pixel. */
function setup(annotations: Annotation[], selectedIds: string[] = [], { suggestions = [] as Annotation[], isDeciding = false } = {}, more: Partial<CanvasModel> = {}) {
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
    onSelect: next => { ids = next; chosenIds = [] }, onAdd: shape => added.push(shape), onUpdate: list => updated.push(...list), onTooSmall: () => { tooSmall++ }, ...more,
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

test('where only one polygon has points to drag, a press on a point of several moves them all', () => {
  const ofOne = { pointsOfOneOnly: true }
  const both = setup([box('a', 100, 100), triangle], ['a', 't'], {}, ofOne)
  both.press([500, 500], [510, 500])
  assert.deepEqual(both.updated.map(a => a.id), ['a', 't'])
  assert.deepEqual((both.updated[1] as PolygonAnnotation).points[1], { x: 710, y: 500 })
  const alone = setup([box('a', 100, 100), triangle], ['t'], {}, ofOne)
  alone.press([700, 500], [750, 550])
  assert.deepEqual((alone.updated[0] as PolygonAnnotation).points, [{ x: 500, y: 500 }, { x: 750, y: 550 }, { x: 500, y: 700 }])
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
  const paste = (shape: Annotation, at: { x: number; y: number } | null) => pasted([shape], 'i', at, image)[0]
  assert.deepEqual({ ...paste(box('a', 0, 0), { x: 950, y: 10 }), id: '' }, { id: '', labelId: 'l', type: 'rectangle', x: 950, y: 10, width: 50, height: 100 })
  assert.deepEqual((paste(triangle, { x: 200, y: 200 }) as unknown as PolygonAnnotation).points[0], { x: 100, y: 100 })
  assert.equal((paste(box('a', 5, 5), null) as unknown as RectangleAnnotation).x, 25)
})

test('the size of what is being drawn counts the pointer as its end', () => {
  const p = (x: number, y: number) => ({ x, y })
  assert.equal(sizeOfDraft({ kind: 'rectangle', start: p(1300, 10) }, p(100, 90.4)), '1,200 × 80 px')
  assert.equal(sizeOfDraft({ kind: 'polygon', points: [p(0, 0)] }, p(5, 5)), '1 point')
  assert.equal(sizeOfDraft({ kind: 'polygon', points: [p(0, 0), p(100, 0)] }, p(100, 50)), '2 points, 2,500 px²')
  assert.equal(sizeOfDraft({ kind: 'polygon', points: [p(0, 0), p(100, 0)] }, null), '2 points')
  assert.equal(sizeOfDraft(null, p(1, 1)), '')
})

test('several are pasted as a group that stays on the image, with their labels and attributes', () => {
  const image = { width: 1000, height: 1000 }
  const originals = [box('a', 100, 100), { ...box('b', 300, 200), labelId: 'other', attributes: { color: 'red' } }]
  const places = (copies: ReturnType<typeof pasted>) => copies.map(copy => copy.type === 'rectangle' ? [copy.x, copy.y, copy.width, copy.height] : null)
  const copies = pasted(originals, 'i', { x: 500, y: 500 }, image)
  assert.deepEqual(places(copies), [[350, 400, 100, 100], [550, 500, 100, 100]])
  assert.deepEqual(copies.map(({ labelId, attributes }) => [labelId, attributes]), [['l', undefined], ['other', { color: 'red' }]])
  assert.equal(new Set([...copies, ...originals].map(({ id }) => id)).size, 4)
  assert.deepEqual(places(pasted(originals, 'i', { x: 990, y: 5 }, image)), [[700, 0, 100, 100], [900, 100, 100, 100]], 'moved back from the edge')
  assert.deepEqual(places(pasted(originals, 'next', { x: 990, y: 5 }, image)), [[100, 100, 100, 100], [300, 200, 100, 100]], 'the same place on another image')
  assert.deepEqual(places(copiesOf(originals, 10, image)), [[110, 110, 100, 100], [310, 210, 100, 100]])
})

test('copies end up on the image, whatever its size, or are left out', () => {
  const small = { width: 1000, height: 1000 }
  const places = (copies: ReturnType<typeof pasted>) => copies.map(copy => copy.type === 'rectangle' ? [copy.x, copy.y, copy.width, copy.height] : copy.points.map(({ x, y }) => [x, y]))
  assert.deepEqual(places(pasted([box('a', 1800, 10)], 'next', null, small)), [[900, 10, 100, 100]], 'moved back')
  const far: PolygonAnnotation = { ...triangle, points: [{ x: 1500, y: 0 }, { x: 1700, y: 0 }, { x: 1500, y: 200 }] }
  assert.deepEqual(places(pasted([far], 'next', null, small)), [[[800, 0], [1000, 0], [800, 200]]])
  assert.deepEqual(places(pasted([box('a', 100, 0), box('b', 1500, 0)], 'next', null, small)), [[100, 0, 100, 100]], 'a group too wide for the image leaves out what lies beside it')
  assert.deepEqual(places(pasted([box('a', 0, 0)], 'i', { x: 1200, y: 400 }, small)), [[900, 400, 100, 100]], 'with the pointer beside the image')
  assert.deepEqual(places(copiesOf([box('a', 995, 500, 5, 5)], 10, small)), [[995, 510, 5, 5]])
  assert.deepEqual(places(copiesOf([box('a', 900, 900)], 10, small)), [[890, 890, 100, 100]], 'in the corner to the other side')
})

test('a press on the edge of a selected polygon adds a point that can be dragged at once', () => {
  const c = setup([triangle], ['t'])
  c.press([600, 502])
  assert.deepEqual((c.updated[0] as PolygonAnnotation).points, [{ x: 500, y: 500 }, { x: 600, y: 500 }, { x: 700, y: 500 }, { x: 500, y: 700 }])
  c.press([500, 600], [450, 610])
  assert.deepEqual((c.updated[1] as PolygonAnnotation).points.at(-1), { x: 450, y: 610 })
  c.press([560, 560], [570, 560])
  assert.equal((c.updated[2] as PolygonAnnotation).points.length, 3, 'inside, the shape is moved')
})

test('an outline that is small on screen can still be moved by its edge', () => {
  const small: PolygonAnnotation = { ...triangle, points: [{ x: 500, y: 500 }, { x: 530, y: 500 }, { x: 500, y: 530 }] }
  const c = setup([small], ['t'])
  c.press([515, 501], [525, 501])
  assert.deepEqual((c.updated[0] as PolygonAnnotation).points[0], { x: 510, y: 500 })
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

const ctrl = { shift: false, ctrl: true }
const octagon: PolygonAnnotation = { ...base, id: 'o', type: 'polygon', points: [[300, 100], [400, 100], [500, 200], [500, 300], [400, 400], [300, 400], [200, 300], [200, 200]].map(([x, y]) => ({ x, y })) }
const indicesOf = (c: ReturnType<typeof setup>, id = 'o') => [...c.state.points.get().get(id)?.indices ?? []].sort((a, b) => a - b)

test('with Ctrl a frame chooses points of the selected polygon, which then move together', () => {
  const c = setup([octagon, box('a', 600, 600)], ['o'])
  c.press([250, 50], [450, 150], ctrl)
  assert.deepEqual(indicesOf(c), [0, 1])
  assert.deepEqual(c.selected(), ['o'], 'it lets go of nothing')
  c.press([480, 180], [520, 320], ctrl)
  assert.deepEqual(indicesOf(c), [0, 1, 2, 3], 'the next frame adds')
  c.press([480, 280], [520, 320], { shift: true, ctrl: true })
  assert.deepEqual(indicesOf(c), [0, 1, 2], 'with Shift it takes out')
  c.press([300, 100], undefined, ctrl)
  assert.deepEqual(indicesOf(c), [1, 2], 'a click on a point takes it out')
  c.press([300, 100], undefined, ctrl)
  c.press([400, 100], [410, 130])
  const moved = c.updated.pop() as PolygonAnnotation
  assert.deepEqual(moved.points.slice(0, 4), [{ x: 310, y: 130 }, { x: 410, y: 130 }, { x: 510, y: 230 }, { x: 500, y: 300 }])
  assert.equal(moved.points.length, 8)
  assert.deepEqual(indicesOf(c), [0, 1, 2], 'they stay chosen')
})

test('chosen points keep their places to each other at the edge of the image', () => {
  const c = setup([octagon], ['o'])
  c.press([250, 50], [550, 220], ctrl)
  assert.deepEqual(indicesOf(c), [0, 1, 2])
  c.press([300, 100], [300, -300])
  assert.deepEqual((c.updated.pop() as PolygonAnnotation).points.slice(0, 3), [{ x: 300, y: 0 }, { x: 400, y: 0 }, { x: 500, y: 100 }])
})

test('a click beside them lets go of the points first, and of the polygon after that', () => {
  const c = setup([octagon], ['o'])
  c.press([250, 50], [450, 150], ctrl)
  c.press([900, 900])
  assert.deepEqual([indicesOf(c), c.selected()], [[], ['o']])
  c.press([900, 900])
  assert.deepEqual(c.selected(), [])
  const inside = setup([octagon], ['o'])
  inside.press([250, 50], [450, 150], ctrl)
  inside.press([350, 250])
  assert.deepEqual([indicesOf(inside), inside.selected(), inside.updated], [[], ['o'], []])
})

test('a click with Ctrl adds a point beside the outline only, and elsewhere selects or does nothing', () => {
  const c = setup([octagon, box('a', 600, 600)], ['o'])
  c.press([350, 250], undefined, ctrl)
  c.press([900, 900], undefined, ctrl)
  assert.deepEqual([c.updated, c.selected()], [[], ['o']])
  c.press([350, 92], undefined, ctrl)
  assert.deepEqual((c.updated.pop() as PolygonAnnotation).points[1], { x: 350, y: 92 })
  c.press([650, 650], undefined, ctrl)
  assert.deepEqual(c.selected(), ['a'])
})

test('with Ctrl and no polygon selected a frame is about shapes, and where nothing may change too', () => {
  const c = setup([octagon, box('a', 600, 600)], ['a'])
  c.press([10, 10], [450, 450], ctrl)
  assert.deepEqual([c.selected(), c.state.points.get().size], [['o'], 0])
  const readOnly = setup([octagon], ['o'], {}, { isReadOnly: true })
  readOnly.press([250, 50], [450, 150], ctrl)
  assert.equal(readOnly.state.points.get().size, 0)
})
