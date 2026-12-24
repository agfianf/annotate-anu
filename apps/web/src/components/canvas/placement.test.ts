import assert from 'node:assert/strict'
import { test } from 'node:test'
import { overlaps, type Bounds } from './geometry.ts'
import { keepInside, placeBeside } from './placement.ts'

const viewport = { width: 1000, height: 800 }
const tooltip = { width: 200, height: 150 }

test('a tooltip goes to the right of a shape, vertically centred', () => {
  assert.deepEqual(placeBeside(tooltip, { x: 300, y: 300, width: 100, height: 50 }, viewport), { x: 420, y: 250 })
})

test('at the right edge it goes to the left', () => {
  assert.deepEqual(placeBeside(tooltip, { x: 850, y: 300, width: 100, height: 50 }, viewport), { x: 630, y: 250 })
})

test('it covers no shape that leaves room for it, and stays in the window', () => {
  const shapes: Bounds[] = [
    { x: 0, y: 0, width: 10, height: 10 }, { x: 990, y: 790, width: 10, height: 10 }, { x: 0, y: 300, width: 1000, height: 100 },
    { x: 400, y: 0, width: 100, height: 800 }, { x: 0, y: 0, width: 1000, height: 600 },
  ]
  for (const shape of shapes) {
    const place = { ...placeBeside(tooltip, shape, viewport), ...tooltip }
    assert.ok(!overlaps(place, shape), JSON.stringify({ shape, place }))
    assert.ok(place.x >= 0 && place.y >= 0 && place.x + 200 <= 1000 && place.y + 150 <= 800, JSON.stringify(place))
  }
})

test('a shape that fills the window gets it inside', () => {
  const place = placeBeside(tooltip, { x: -500, y: -500, width: 3000, height: 3000 }, viewport)
  assert.ok(place.x >= 12 && place.x <= 788 && place.y >= 12 && place.y <= 638)
})

test('a menu opens where it was asked for, or as near as it fits', () => {
  assert.deepEqual(keepInside({ x: 100, y: 100 }, tooltip, viewport), { x: 100, y: 100 })
  assert.deepEqual(keepInside({ x: 950, y: 790 }, tooltip, viewport), { x: 788, y: 638 })
})
