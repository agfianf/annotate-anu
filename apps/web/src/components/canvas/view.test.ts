import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CanvasView, MAX_ZOOM, MIN_ZOOM } from './view.ts'

const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`)

function view() {
  const view = new CanvasView()
  view.setCanvas({ width: 1000, height: 600 })
  view.setImage({ width: 1920, height: 1080 })
  return view
}

test('zoom 1 fits the image and centres it', () => {
  const { scale, x, y } = view().get()
  near(scale, 1000 / 1920)
  near(x, 0)
  near(y, Math.round((600 - 1080 * scale) / 2))
})

test('the point zoomed at stays where it is', () => {
  const v = view()
  const at = { x: 321, y: 222 }
  const before = v.toImage(at)
  v.zoomTo(3.3, at)
  near(v.toImage(at).x, before.x)
  near(v.toImage(at).y, before.y)
  v.panBy(12, -7)
  near(v.toImage({ x: at.x + 12, y: at.y - 7 }).x, before.x)
})

test('zoom has limits, and at a limit nothing moves', () => {
  const v = view()
  v.zoomTo(99, { x: 10, y: 10 })
  assert.equal(v.get().zoom, MAX_ZOOM)
  const at = v.get()
  v.zoomTo(100, { x: 700, y: 300 })
  assert.equal(v.get(), at)
  v.zoomTo(0)
  assert.equal(v.get().zoom, MIN_ZOOM)
})

test('zoom and pan are kept for the next image, reset fits it', () => {
  const v = view()
  v.zoomTo(2)
  v.setImage({ width: 1080, height: 1920 })
  assert.equal(v.get().zoom, 2)
  near(v.get().scale, 2 * 600 / 1920)
  v.reset()
  near(v.get().x, Math.round((1000 - 1080 * 600 / 1920) / 2))
  near(v.get().y, 0)
})
