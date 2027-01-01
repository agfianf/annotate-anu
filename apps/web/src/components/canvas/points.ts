/** Several points of selected polygons at once: which are chosen, and what is done with them. */
import type { PolygonAnnotation } from '../../types/annotations'
import { clampPoint, type Bounds, type Point, type Size } from './geometry.ts'

/** The places of the chosen points in an outline, and how many points it had. With another number of points they would be others. */
interface Places { count: number; indices: ReadonlySet<number> }

/** Chosen points by the id of their polygon. */
export type PointChoice = ReadonlyMap<string, Places>

export const NO_POINTS: PointChoice = new Map()

/** What of the choice is still there. The same object when that is all of it. */
export function stillChosen(choice: PointChoice, polygons: readonly PolygonAnnotation[]): PointChoice {
  if (choice.size === 0) return choice
  const counts = new Map(polygons.map(({ id, points }) => [id, points.length]))
  const left = [...choice].filter(([id, { count }]) => counts.get(id) === count)
  return left.length === choice.size ? choice : left.length > 0 ? new Map(left) : NO_POINTS
}

export function countChosen(choice: PointChoice): number {
  let count = 0
  for (const { indices } of choice.values()) count += indices.size
  return count
}

export const isChosen = (choice: PointChoice, { id, points }: PolygonAnnotation, index: number): boolean => {
  const places = choice.get(id)
  return places?.count === points.length && places.indices.has(index)
}

function withIndices(choice: PointChoice, { id, points }: PolygonAnnotation, indices: ReadonlySet<number>): PointChoice {
  const next = new Map(choice)
  if (indices.size > 0) next.set(id, { count: points.length, indices })
  else next.delete(id)
  return next.size > 0 ? next : NO_POINTS
}

/** One point more, or less when it was chosen. */
export function toggled(choice: PointChoice, polygon: PolygonAnnotation, index: number): PointChoice {
  const indices = new Set(choice.get(polygon.id)?.indices)
  if (!indices.delete(index)) indices.add(index)
  return withIndices(choice, polygon, indices)
}

/** With the points in the frame, or without them. */
export function withFrame(choice: PointChoice, polygons: readonly PolygonAnnotation[], { x, y, width, height }: Bounds, takesOut = false): PointChoice {
  let next = choice
  for (const polygon of polygons) {
    const inside = polygon.points.flatMap((p, i) => p.x >= x && p.x <= x + width && p.y >= y && p.y <= y + height ? i : [])
    if (inside.length === 0) continue
    const indices = new Set(choice.get(polygon.id)?.indices)
    for (const index of inside) {
      if (takesOut) indices.delete(index)
      else indices.add(index)
    }
    next = withIndices(next, polygon, indices)
  }
  return next
}

const pointsOf = (choice: PointChoice, polygons: readonly PolygonAnnotation[]) => polygons.flatMap(polygon => polygon.points.filter((_, i) => isChosen(choice, polygon, i)))

/** How far the chosen points can go together before the first of them leaves the image. Stopping each one by itself would flatten what they outline. */
export function withinImage(choice: PointChoice, polygons: readonly PolygonAnnotation[], by: Point, image: Size): Point {
  const points = pointsOf(choice, polygons)
  const limited = (by: number, values: number[], size: number) => {
    const least = -Math.min(...values), most = size - Math.max(...values)
    // Points that are beside the image already may only come back
    return Math.max(Math.min(least, 0), Math.min(Math.max(most, 0), by))
  }
  if (points.length === 0) return by
  return { x: limited(by.x, points.map(p => p.x), image.width), y: limited(by.y, points.map(p => p.y), image.height) }
}

export function withMovedPoints(polygon: PolygonAnnotation, choice: PointChoice, by: Point): PolygonAnnotation {
  return choice.has(polygon.id) ? { ...polygon, points: polygon.points.map((p, i) => isChosen(choice, polygon, i) ? { x: p.x + by.x, y: p.y + by.y } : p) } : polygon
}

/** The polygons that change when the chosen points move. */
export function movedPoints(polygons: readonly PolygonAnnotation[], choice: PointChoice, by: Point, image: Size): PolygonAnnotation[] {
  const limited = withinImage(choice, polygons, by, image)
  return polygons.filter(({ id }) => choice.has(id)).map(polygon => {
    const moved = withMovedPoints(polygon, choice, limited)
    return { ...moved, points: moved.points.map((p, i) => isChosen(choice, polygon, i) ? clampPoint(p, image) : p) }
  })
}

/** The polygons that change when the chosen points go, and how many of them would have fewer than three left and stay as they are. */
export function withoutPoints(polygons: readonly PolygonAnnotation[], choice: PointChoice): { changed: PolygonAnnotation[]; tooFew: number } {
  const changed: PolygonAnnotation[] = []
  let tooFew = 0
  for (const polygon of polygons) {
    if (!choice.has(polygon.id)) continue
    const points = polygon.points.filter((_, i) => !isChosen(choice, polygon, i))
    if (points.length >= 3) changed.push({ ...polygon, points })
    else tooFew++
  }
  return { changed, tooFew }
}
