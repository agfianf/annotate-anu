import assert from 'node:assert/strict'
import { test } from 'node:test'
import { between, boundsOf, loosen, viewOf, wholeView, zoomBy } from './geometry.ts'
import { PHOTOS } from '../scene/photos.ts'
import { OPENS } from '../scene/stage.ts'
import { SAMPLES } from './shapes.ts'

const inside = (view: { x: number; y: number; width: number }, photo: { width: number; height: number }, ratio: number) =>
  view.x >= -0.01 && view.y >= -0.01 && view.x + view.width <= photo.width + 0.01 && view.y + view.width / ratio <= photo.height + 0.01

test('every sample starts with three loose corners that are still on the photo', () => {
  for (const sample of SAMPLES) {
    const original = sample.shapes[sample.fix].points
    const { points, loose } = loosen(original, sample)
    assert.equal(new Set(loose).size, 3, sample.name)
    points.forEach((value, i) => {
      if (!loose.includes(Math.floor(i / 2))) assert.equal(value, original[i])
      assert.ok(value >= 0 && value <= (i % 2 ? sample.height : sample.width), `${sample.name}: ${value}`)
    })
    // Far enough off to be seen, and to be more than the canvas forgives.
    for (const corner of loose) assert.ok(Math.hypot(points[corner * 2] - original[corner * 2], points[corner * 2 + 1] - original[corner * 2 + 1]) > 14, `${sample.name}: corner ${corner} hardly moved`)
    const view = viewOf(points, sample, 1.5)
    const box = boundsOf(points)
    assert.ok(box.left >= view.x && box.left + box.width <= view.x + view.width, `${sample.name} is cut off`)
    assert.ok(box.top >= view.y && box.top + box.height <= view.y + view.width / 1.5, `${sample.name} is cut off`)
  }
})

test('a view never leaves the photo, whatever the shape of either', () => {
  for (const sample of SAMPLES) {
    for (const ratio of [1.5, 0.8, 2.2]) {
      const whole = wholeView(sample, ratio)
      assert.ok(inside(whole, sample, ratio))
      assert.deepEqual(zoomBy(whole, 0.5, sample, ratio), whole)
      const close = zoomBy(zoomBy({ ...whole, x: 9999, y: -50 }, 3, sample, ratio), 99, sample, ratio)
      assert.ok(inside(close, sample, ratio))
      for (const t of [0, 0.3, 0.7, 1]) assert.ok(inside(between(whole, close, t), sample, ratio))
    }
  }
})

test('the photo that opens in the canvas has as many outlines there as in the grid', () => {
  assert.equal(SAMPLES[0].shapes.length, PHOTOS[OPENS].found)
  assert.equal(SAMPLES[0].label.toLowerCase(), PHOTOS[OPENS].word)
})
