import { union, type Bounds, type Point, type Size } from './geometry.ts'

const GAP = 20
const MARGIN = 12

const clamp = (value: number, max: number, margin = MARGIN) => Math.max(margin, Math.min(value, max))

const overlap = (a: Bounds, b: Bounds) =>
  Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y))

const gapBetween = (a: Bounds, b: Bounds) => {
  const { width, height } = union(a, b)
  return Math.hypot(Math.max(0, width - a.width - b.width), Math.max(0, height - a.height - b.height))
}

/** Where something of this size goes beside a box: within the window, without covering the box if there is any place where it does not. */
export function placeBeside(size: Size, box: Bounds, viewport: Size): Point {
  const left = box.x - size.width - GAP, right = box.x + box.width + GAP, centre = box.x + (box.width - size.width) / 2
  const above = box.y - size.height - GAP, below = box.y + box.height + GAP, middle = box.y + (box.height - size.height) / 2
  const candidates: Point[] = [
    { x: right, y: middle }, { x: right, y: above }, { x: right, y: below },
    { x: left, y: middle }, { x: left, y: above }, { x: left, y: below },
    { x: centre, y: above }, { x: centre, y: below },
  ]
  let best = candidates[0], bestCost = Infinity
  for (const { x, y } of candidates) {
    const place = { x: clamp(x, viewport.width - size.width - MARGIN), y: clamp(y, viewport.height - size.height - MARGIN) }
    const shift = Math.abs(place.x - x) + Math.abs(place.y - y)
    const covered = overlap({ ...place, ...size }, box)
    const cost = covered > 0 ? 100_000 + covered + shift : gapBetween({ ...place, ...size }, box) + shift / 4
    if (cost < bestCost) [best, bestCost] = [place, cost]
  }
  return best
}

/** The place asked for, moved as far as needed to stay within the window. */
export function keepInside({ x, y }: Point, size: Size, viewport: Size): Point {
  return { x: clamp(x, viewport.width - size.width - MARGIN), y: clamp(y, viewport.height - size.height - MARGIN) }
}
