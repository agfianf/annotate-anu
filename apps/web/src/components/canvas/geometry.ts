// Positions and sizes are in image pixels unless a name says otherwise.
import type { Annotation, PolygonAnnotation, RectangleAnnotation } from '../../types/annotations'

export interface Point { x: number; y: number }
export interface Size { width: number; height: number }
export interface Bounds extends Point, Size {}

const NO_BOUNDS: Bounds = { x: 0, y: 0, width: 0, height: 0 }

export function pointsBounds(points: readonly Point[]): Bounds {
  if (points.length === 0) return NO_BOUNDS
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const { x, y } of points) {
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (y < minY) minY = y
    if (y > maxY) maxY = y
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
}

const knownBounds = new WeakMap<Annotation, Bounds>()

/** Annotations are replaced when they change, never modified, so their bounds are computed once. */
export function annotationBounds(annotation: Annotation): Bounds {
  let bounds = knownBounds.get(annotation)
  if (!bounds) {
    if (annotation.type === 'rectangle') {
      const { x, y, width, height } = annotation as RectangleAnnotation
      bounds = { x, y, width, height }
    } else {
      bounds = annotation.type === 'polygon' ? pointsBounds((annotation as PolygonAnnotation).points) : NO_BOUNDS
    }
    knownBounds.set(annotation, bounds)
  }
  return bounds
}

/** Area in pixels; a point has none. */
export function annotationArea(annotation: Annotation): number {
  if (annotation.type === 'rectangle') return annotation.width * annotation.height
  return annotation.type === 'polygon' ? outlineArea(annotation.points) : 0
}

export function outlineArea(points: readonly Point[]): number {
  let twice = 0
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) twice += points[j].x * points[i].y - points[i].x * points[j].y
  return Math.abs(twice) / 2
}

export function overlaps(a: Bounds, b: Bounds): boolean {
  return a.x <= b.x + b.width && b.x <= a.x + a.width && a.y <= b.y + b.height && b.y <= a.y + a.height
}

export function expand(b: Bounds, by: number): Bounds {
  return { x: b.x - by, y: b.y - by, width: b.width + 2 * by, height: b.height + 2 * by }
}

export function union(a: Bounds, b: Bounds): Bounds {
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y)
  return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y }
}

/** The box between two corners, whichever way it was drawn. */
export function boxBetween(a: Point, b: Point): Bounds {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(b.x - a.x), height: Math.abs(b.y - a.y) }
}

export function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

export function distanceToSegment(p: Point, a: Point, b: Point): number {
  return distance(p, nearestOnSegment(p, a, b))
}

/** Where a new point belongs in a closed outline: between the two ends of the nearest edge. */
export function insertionIndex(points: readonly Point[], p: Point): number {
  let nearest = Infinity, index = 0
  points.forEach((point, i) => {
    const d = distanceToSegment(p, point, points[(i + 1) % points.length])
    if (d < nearest) {
      nearest = d
      index = i + 1
    }
  })
  return index
}

/** The place on a line between two points that is nearest to a point. */
export function nearestOnSegment(p: Point, a: Point, b: Point): Point {
  const dx = b.x - a.x, dy = b.y - a.y
  const lengthSquared = dx * dx + dy * dy
  const t = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSquared))
  return { x: a.x + t * dx, y: a.y + t * dy }
}

/** Points between two others that are needed so that the line is nowhere farther off than the tolerance (Douglas-Peucker). */
function neededBetween(points: readonly Point[], first: number, last: number, tolerance: number, needed: Set<number>) {
  const open: Array<[number, number]> = [[first, last]]
  while (open.length > 0) {
    const [from, to] = open.pop()!
    let farthest = tolerance, index = -1
    for (let i = from + 1; i < to; i++) {
      const d = distanceToSegment(points[i % points.length], points[from % points.length], points[to % points.length])
      if (d > farthest) {
        farthest = d
        index = i
      }
    }
    if (index < 0) continue
    needed.add(index % points.length)
    open.push([from, index], [index, to])
  }
}

/** The outline with fewer points, nowhere farther from the old one than the tolerance. At least three are left. */
export function simplified(points: readonly Point[], tolerance: number): Point[] {
  if (points.length <= 3) return [...points]
  // A closed line has no ends, so it is cut at the two points that are farthest apart, as far as one can tell from the first
  const farthestFrom = (start: Point) => points.reduce((best, p, i) => distance(p, start) > distance(points[best], start) ? i : best, 0)
  const a = farthestFrom(points[0]), b = farthestFrom(points[a])
  const [first, second] = [Math.min(a, b), Math.max(a, b)]
  if (first === second) return [...points]
  const needed = new Set([first, second])
  neededBetween(points, first, second, tolerance, needed)
  neededBetween(points, second, first + points.length, tolerance, needed)
  const left = points.filter((_, i) => needed.has(i))
  return left.length >= 3 ? left : [...points]
}

export function clampPoint(p: Point, image: Size): Point {
  return { x: Math.max(0, Math.min(p.x, image.width)), y: Math.max(0, Math.min(p.y, image.height)) }
}

/** Cut off what lies outside the image. At least one pixel is left. */
export function clipBox(box: Bounds, image: Size): Bounds {
  const x = Math.max(0, box.x), y = Math.max(0, box.y)
  return {
    x,
    y,
    width: Math.max(1, Math.min(box.x + box.width, image.width) - x),
    height: Math.max(1, Math.min(box.y + box.height, image.height) - y),
  }
}

/** The annotation moved by an offset and cut off at the image's edges. */
export function moveAnnotation<T extends Annotation>(annotation: T, dx: number, dy: number, image: Size): T {
  if (annotation.type === 'rectangle') {
    const { x, y, width, height } = annotation as unknown as RectangleAnnotation
    return { ...annotation, ...clipBox({ x: x + dx, y: y + dy, width, height }, image) }
  }
  if (annotation.type === 'polygon') {
    const { points } = annotation as unknown as PolygonAnnotation
    return { ...annotation, points: points.map(p => clampPoint({ x: p.x + dx, y: p.y + dy }, image)) }
  }
  return annotation
}

/** Points of a finished drawing. The second click of a double click lands on the first one and is left out. */
export function withoutRepeats(points: readonly Point[], minDistance = 1): Point[] {
  return points.filter((p, i) => i === 0 || distance(p, points[i - 1]) >= minDistance)
}
