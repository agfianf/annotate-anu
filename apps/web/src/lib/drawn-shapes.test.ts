import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AnnotationSummary } from './data-management-client.ts'
import { labelsOf, paint, pathOf, placeNames, ringFor, ringPath, ringsFor, shapeAt, shapesOf } from './drawn-shapes.ts'

const label = (name: string, color: string, confidence?: number) => ({ label_id: name, label_name: name, label_color: color, confidence })
const box = (name: string, color: string, [x_min, y_min, x_max, y_max]: number[], confidence?: number) => ({ ...label(name, color, confidence), x_min, y_min, x_max, y_max })
const triangle: [number, number][] = [[0.8, 0.1], [0.9, 0.3], [0.7, 0.2]]
const summary: AnnotationSummary = {
  detection_count: 1,
  segmentation_count: 1,
  bboxes: [box('car', '#ffdd00', [0.1, 0.2, 0.3, 0.4]), box('bus', '#0000ff', [0.7, 0.1, 0.9, 0.3])],
  polygons: [{ ...label('bus', '#0000ff'), points: triangle }],
  suggestions: { count: 2, truncated: false, bboxes: [box('car', '#ffdd00', [0.5, 0.5, 0.6, 0.6], 0.4)], polygons: [] },
}
const all = { boxes: true, outlines: true }

test('an object with an outline is drawn once', () => {
  assert.deepEqual(shapesOf(summary, all).map(({ name, points, isSuggestion }) => [name, !!points, isSuggestion]), [['car', false, false], ['bus', true, false], ['car', false, true]])
  assert.equal(shapesOf(summary, { boxes: true, outlines: false }).length, 3)
  assert.equal(shapesOf(summary, { boxes: false, outlines: true }).length, 1)
  assert.equal(shapesOf(summary, { ...all, isShown: (_id, confidence) => (confidence ?? 1) >= 0.5 }).length, 2)
  assert.deepEqual(shapesOf(undefined, all), [])
})

test('the shapes of one colour are one path, over a line that shows on any picture', () => {
  const { halos, lines, dashes } = paint(shapesOf(summary, all), 200, 100)
  assert.deepEqual(lines, [['#ffdd00', 'M20 20H60V40H20Z'], ['#0000ff', 'M160 10L180 30L140 20Z']])
  assert.deepEqual(dashes, [['#ffdd00', 'M100 50H120V60H100Z']])
  assert.equal(halos.length, 2)
})

test('corners that fall on the same pixel are left out', () => {
  const points = Array.from({ length: 400 }, (_, i): [number, number] => [0.5 + 0.4 * Math.cos((i / 400) * 2 * Math.PI), 0.5 + 0.4 * Math.sin((i / 400) * 2 * Math.PI)])
  const [shape] = shapesOf({ detection_count: 0, segmentation_count: 1, polygons: [{ ...label('ring', '#fff'), points }] }, all)
  const corners = (size: number) => pathOf(shape, size, size).split('L').length
  assert.ok(corners(80) < 220)
  assert.equal(corners(2000), 400)
})

test('names never cover each other or leave the picture', () => {
  const shapes = shapesOf({ detection_count: 3, segmentation_count: 0, bboxes: [
    box('a name that is much too long for a small tile', '#f00', [0, 0, 1, 1]),
    box('truck', '#f00', [0.5, 0.5, 0.8, 0.8]), box('truck', '#f00', [0.51, 0.5, 0.8, 0.8]), box('speck', '#f00', [0.9, 0.9, 0.91, 0.91]),
  ] }, all)
  const tags = placeNames(shapes, 160, 120, { size: 10, withConfidence: false })
  assert.match(tags[0].text, /…$/)
  assert.ok(tags.every(({ x, y, width, height }) => x >= 0 && y >= 0 && x + width <= 160 && y + height <= 120))
  for (const a of tags) for (const b of tags) assert.ok(a === b || a.x >= b.x + b.width || b.x >= a.x + a.width || a.y >= b.y + b.height || b.y >= a.y + a.height)
  assert.equal(tags.filter(({ text }) => text === 'speck').length, 0)
  assert.equal(placeNames(shapes, 160, 120, { size: 10, withConfidence: false, taken: [{ x: 0, y: 0, width: 160, height: 120 }] }).length, 0)
})

test('the smallest shape below the pointer is the one that is meant', () => {
  const shapes = shapesOf({ ...summary, bboxes: [...summary.bboxes!, box('street', '#333', [0, 0, 1, 1])] }, all)
  assert.equal(shapeAt(shapes, 0.2, 0.3)?.name, 'car')
  assert.equal(shapeAt(shapes, 0.8, 0.2)?.name, 'bus')
  // In the corner of the box of the triangle, but not in the triangle
  assert.equal(shapeAt(shapes, 0.72, 0.12)?.name, 'street')
  assert.equal(shapeAt(shapesOf(summary, all), 0.01, 0.9), null)
})

test('labels are counted, the most frequent first', () => {
  assert.deepEqual(labelsOf(shapesOf(summary, all)).map(({ name, count, suggested }) => [name, count, suggested]), [['car', 1, 1], ['bus', 1, 0]])
})

test('a server that leaves the shapes out sends null for them', () => {
  const summary = { detection_count: 2, segmentation_count: 0, bboxes: null, polygons: null } as never
  assert.deepEqual(shapesOf(summary, { boxes: true, outlines: true }), [])
})

test('a shape knows whether it met the filters, and a suggestion never did', () => {
  const met = (shape: object, is_match: boolean | null) => ({ ...shape, is_match }) as never
  const filtered: AnnotationSummary = {
    ...summary,
    match_count: 1,
    bboxes: [met(summary.bboxes![0], false), met(summary.bboxes![1], true)],
    polygons: [met(summary.polygons![0], true)],
    suggestions: { ...summary.suggestions!, bboxes: [met(summary.suggestions!.bboxes[0], true)] },
  }
  assert.deepEqual(shapesOf(filtered, all).map(({ name, points, isMatch }) => [name, !!points, isMatch]), [['car', false, false], ['bus', true, true], ['car', false, false]])
  // Without the outline, its box stands for it
  assert.deepEqual(shapesOf(filtered, { boxes: true, outlines: false }).map(({ isMatch }) => isMatch), [false, true, false])
  // A box at the place of an outline that says something else is a box of its own
  assert.equal(shapesOf({ ...filtered, polygons: [met(summary.polygons![0], false)] }, all).length, 4)
  assert.ok(shapesOf(summary, all).every(({ isMatch }) => isMatch === false))
})

const speck = (x: number, y: number, color = '#22c55e') => box('speck', color, [x, y, x + 0.01, y + 0.01])
const specks = (...boxes: ReturnType<typeof speck>[]) => shapesOf({ detection_count: boxes.length, segmentation_count: 0, bboxes: boxes }, all)

test('a shape too small to see gets a ring, all of it on the picture', () => {
  const size = ringFor(200)
  const [ring, ...more] = ringsFor(specks(speck(0.99, 0)), 300, 200)
  assert.equal(more.length, 0)
  assert.ok(ring.x + size / 2 <= 300 && ring.y - size / 2 >= 0)
  // The speck itself is in it
  assert.ok(Math.hypot(ring.x - 0.995 * 300, ring.y - 0.005 * 200) < size)
  assert.equal(ringsFor(specks(box('street', '#333', [0.1, 0.1, 0.9, 0.9]) as never), 300, 200).length, 0)
  // Closer up it is large enough
  assert.equal(ringsFor(specks(speck(0.5, 0.5)), 6000, 4000).length, 0)
  assert.match(ringPath({ x: 50, y: 40, color: '#fff' }, 10), /^M40 40a10 10 0 0 1 20 0a10 10 0 0 1 -20 0Z$/)
})

test('shapes side by side share a ring, and too many to point at get none', () => {
  assert.equal(ringsFor(specks(speck(0.5, 0.5), speck(0.51, 0.5)), 300, 200).length, 1)
  assert.equal(ringsFor(specks(speck(0.5, 0.5), speck(0.51, 0.5, '#f00')), 300, 200).length, 2)
  const crowd = Array.from({ length: 100 }, (_, i) => speck((i % 10) / 10, Math.floor(i / 10) / 10))
  assert.deepEqual(ringsFor(specks(...crowd), 300, 200), [])
  // A low tile of a tall picture still has room for the few that matter
  assert.equal(ringsFor(specks(speck(0, 0.1), speck(0, 0.5), speck(0, 0.9)), 46, 80).length, 3)
})
