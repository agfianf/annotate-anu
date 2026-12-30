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

test('a small image has the usual limit', () => {
  const v = view()
  v.setImage({ width: 100, height: 60 })
  v.zoomTo(99)
  assert.equal(v.get().zoom, MAX_ZOOM)
})

test('zoomed far into a large image, a smaller one opens within its own limit', () => {
  const v = view()
  v.setImage({ width: 12000, height: 7200 })
  v.zoomTo(48)
  assert.equal(v.get().zoom, 48)
  const middle = v.toImage({ x: 500, y: 300 })
  v.setImage({ width: 500, height: 300 })
  assert.equal(v.get().zoom, MAX_ZOOM)
  near(v.toImage({ x: 500, y: 300 }).x, middle.x / 24)
  v.setImage({ width: 12000, height: 7200 })
  v.zoomTo(48)
  v.setCanvas({ width: 0, height: 0 })
  v.setCanvas({ width: 1000, height: 600 })
  assert.equal(v.get().zoom, 48, 'a canvas without a size says nothing about the limit')
})

test('a part of the image is brought to the middle with room around it', () => {
  const v = view()
  v.show({ x: 1500, y: 800, width: 100, height: 60 })
  const middle = v.toImage({ x: 500, y: 300 })
  near(middle.x, 1550)
  near(middle.y, 830)
  const shown = v.toCanvas({ x: 1500, y: 800, width: 100, height: 60 })
  assert.ok(shown.width > 300 && shown.width < 1000 && shown.height < 600, `${shown.width} wide`)
  v.show({ x: 0, y: 0, width: 1920, height: 1080 })
  assert.equal(v.get().zoom, 1, 'never smaller than it fits')
  v.showRealSize()
  near(v.get().scale, 1)
  v.centre({ x: 10, y: 20 })
  near(v.toImage({ x: 500, y: 300 }).x, 10)
})

test('zoom has limits, and at a limit nothing moves', () => {
  const v = view()
  v.zoomTo(99, { x: 10, y: 10 })
  assert.equal(v.get().scale, 4, 'one pixel of the image is four wide')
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
