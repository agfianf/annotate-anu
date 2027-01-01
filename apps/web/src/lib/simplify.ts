import { annotationBounds, outlineArea, simplified, type Point } from '../components/canvas/geometry'
import type { Annotation, PolygonAnnotation } from '../types/annotations'

/** How far an outline may move, as a share of the diagonal of its shape. */
export const SIMPLIFY_LEVELS = [
  { name: 'Light', tolerance: 0.002, about: 'Looks the same' },
  { name: 'Medium', tolerance: 0.005, about: 'Small bumps go' },
  { name: 'Strong', tolerance: 0.01, about: 'Only the main shape' },
] as const
export const DEFAULT_LEVEL = 0

/** An outline that would gain or lose more than this share of its area stays as it is, such as that of something long and thin. The server does the same (`services/polygon_simplify.py`). */
const MOST_AREA_CHANGE = 0.1

/** The outline with fewer of its own points, or null when it stays as it is. */
export function fewerPoints(points: readonly Point[], tolerance: number): Point[] | null {
  const { width, height } = annotationBounds({ type: 'polygon', points } as unknown as PolygonAnnotation)
  const fewer = simplified(points, Math.hypot(width, height) * tolerance)
  if (fewer.length >= points.length) return null
  const area = outlineArea(points)
  return Math.abs(outlineArea(fewer) - area) > MOST_AREA_CHANGE * area ? null : fewer
}

/** An outline as it is and with each tolerance, in pixels from the top left of its box. */
export interface SimplifyExample {
  id: string
  width: number
  height: number
  before: Array<[number, number]>
  after: Array<Array<[number, number]>>
}

export interface SimplifyCounts {
  images: number
  polygons: number
  points: number
  /** For each tolerance, how many polygons change and how many points all of them have then. */
  levels: Array<{ polygons: number; points: number }>
  examples: SimplifyExample[]
}

const EXAMPLES = 3

export const isPolygon = (annotation: Annotation): annotation is PolygonAnnotation => annotation.type === 'polygon'

/** What the levels do to these polygons, as the server says it for those it has. */
export function countSimplified(polygons: readonly PolygonAnnotation[], tolerances: readonly number[]): SimplifyCounts {
  const open = polygons.filter(({ points }) => points.length > 3)
  const results = tolerances.map(tolerance => open.map(({ points }) => fewerPoints(points, tolerance)))
  const points = open.reduce((sum, polygon) => sum + polygon.points.length, 0)
  const lost = (result: Array<Point[] | null>, i: number) => result[i] ? open[i].points.length - result[i].length : 0
  const most = open.map((_, i) => i).filter(i => results.some(result => result[i])).sort((a, b) => lost(results.at(-1)!, b) - lost(results.at(-1)!, a)).slice(0, EXAMPLES)
  return {
    images: new Set(open.map(({ imageId }) => imageId)).size,
    polygons: open.length,
    points,
    levels: results.map(result => ({ polygons: result.filter(Boolean).length, points: points - result.reduce((sum, _, i) => sum + lost(result, i), 0) })),
    examples: most.map(i => {
      const { x, y, width, height } = annotationBounds(open[i])
      const drawn = (points: readonly Point[]) => points.map((p): [number, number] => [p.x - x, p.y - y])
      return { id: open[i].id, width, height, before: drawn(open[i].points), after: results.map(result => drawn(result[i] ?? open[i].points)) }
    }),
  }
}

/** Those that get fewer points, with these. */
export const simplifiedPolygons = (polygons: readonly PolygonAnnotation[], tolerance: number): PolygonAnnotation[] =>
  polygons.flatMap(polygon => {
    const points = fewerPoints(polygon.points, tolerance)
    return points ? [{ ...polygon, points }] : []
  })
