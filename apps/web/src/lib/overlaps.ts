/** Shapes of one image that overlap or touch, and what can be done about it. Loaded when somebody asks for it, because of the clipping library. */
import { areaPaths, ClipType, booleanOpWithPolyTree, difference, EndType, FillRule, inflatePaths, intersect, JoinType, PolyTree64, union, type Path64, type Paths64, type PolyPath64 } from 'clipper2-ts'
import { annotationBounds, distance, distanceToSegment, expand, outlineArea, overlaps as boundsOverlap, union as boundsOfBoth, type Bounds, type Point } from '../components/canvas/geometry.ts'
import type { Annotation, PolygonAnnotation, RectangleAnnotation } from '../types/annotations'
import { newAnnotationId, type AnnotationChange } from './annotation-store.ts'

/** `inside`: nearly all of the smaller one lies in the larger one. `touch`: they share an edge or a corner, and no area. */
export type OverlapKind = 'overlap' | 'inside' | 'touch'

export interface Overlap {
  /** The same as long as both shapes are there, whatever becomes of them. */
  id: string
  kind: OverlapKind
  smaller: Annotation
  larger: Annotation
  /** Square pixels that both have, and which part of the smaller one that is. */
  area: number
  share: number
  /** The outlines of what both have. */
  shared: Point[][]
  /** Where they touch. */
  contacts: Point[]
}

export type OverlapOperation = 'merge' | 'cutLarger' | 'cutSmaller' | 'deleteSmaller'

/** The library works in whole numbers, so this many of them make a pixel. */
const UNITS = 100
/** Shapes this close to each other, in pixels, touch. */
const TOUCH = 1
/** Shapes that share less than this many square pixels only touch. */
const LEAST_AREA = 1
const INSIDE_FROM = 0.98
/** A part that is cut off and has less than this share of its shape is a splinter, and so is such a gap between two shapes that become one. */
const SPLINTER = 0.01

const FILL = FillRule.NonZero
const toPath = (points: readonly Point[]): Path64 => points.map(({ x, y }) => ({ x: Math.round(x * UNITS), y: Math.round(y * UNITS) }))
const toPoints = (path: Path64): Point[] => path.map(({ x, y }) => ({ x: x / UNITS, y: y / UNITS }))
const areaOf = (paths: Paths64) => Math.abs(areaPaths(paths)) / UNITS ** 2

function outline(annotation: Annotation): Point[] {
  if (annotation.type === 'polygon') return (annotation as PolygonAnnotation).points
  const { x, y, width, height } = annotationBounds(annotation)
  return [{ x, y }, { x: x + width, y }, { x: x + width, y: y + height }, { x, y: y + height }]
}

interface Region { paths: Paths64; area: number; bounds: Bounds; outline: Point[] }

// Shapes are never changed, only replaced, so what was worked out for one holds as long as it is there
const regions = new WeakMap<Annotation, Region>()
const compared = new WeakMap<Annotation, WeakMap<Annotation, Overlap | null>>()

/** What a shape covers, without the crossings of its own outline. */
function regionOf(annotation: Annotation): Region {
  let region = regions.get(annotation)
  if (!region) {
    const points = outline(annotation)
    const paths = union([toPath(points)], FILL)
    regions.set(annotation, region = { paths, area: areaOf(paths), bounds: annotationBounds(annotation), outline: points })
  }
  return region
}

/** Corners of one shape that lie on the edge of the other. */
function contactsOf(a: Region, b: Region): Point[] {
  const near = (bounds: Bounds) => expand(bounds, TOUCH)
  const at = (p: Point, { x, y, width, height }: Bounds) => p.x >= x && p.x <= x + width && p.y >= y && p.y <= y + height
  const found: Point[] = []
  for (const [one, other] of [[a, b], [b, a]]) {
    const place = near(other.bounds)
    const corners = one.outline.filter(p => at(p, place))
    if (corners.length === 0) continue
    const ends = other.outline
    const edges = ends.map((p, i) => [p, ends[(i + 1) % ends.length]] as const).filter(([p, q]) => boundsOverlap(near(one.bounds), { x: Math.min(p.x, q.x), y: Math.min(p.y, q.y), width: Math.abs(p.x - q.x), height: Math.abs(p.y - q.y) }))
    for (const corner of corners) {
      if (edges.some(([p, q]) => distanceToSegment(corner, p, q) <= TOUCH) && !found.some(p => distance(p, corner) <= 2 * TOUCH)) found.push(corner)
    }
  }
  return found
}

function compare(a: Annotation, b: Annotation): Overlap | null {
  const [one, other] = [regionOf(a), regionOf(b)]
  const [smaller, larger] = one.area < other.area || (one.area === other.area && a.id > b.id) ? [a, b] : [b, a]
  const both = intersect(one.paths, other.paths, FILL)
  const area = areaOf(both)
  const share = Math.min(1, area / (Math.min(one.area, other.area) || 1))
  const pair = { id: [a.id, b.id].sort().join(' '), smaller, larger, area, share, shared: both.map(toPoints), contacts: [] }
  if (area >= LEAST_AREA) return { ...pair, kind: share >= INSIDE_FROM ? 'inside' : 'overlap' }
  const contacts = contactsOf(one, other)
  // Lines can cross between their corners and share next to nothing
  if (contacts.length === 0) contacts.push(...pair.shared.flatMap(ring => ring.slice(0, 1)))
  return contacts.length > 0 ? { ...pair, kind: 'touch', shared: [], contacts } : null
}

const hasArea = (annotation: Annotation) => annotation.type === 'rectangle' || (annotation.type === 'polygon' && (annotation as PolygonAnnotation).points.length >= 3)

/** All pairs of shapes that overlap or touch, those that share the most first. */
export function findOverlaps(annotations: readonly Annotation[]): Overlap[] {
  const shapes = annotations.filter(hasArea).map(annotation => ({ annotation, bounds: expand(annotationBounds(annotation), TOUCH / 2) })).sort((a, b) => a.bounds.x - b.bounds.x)
  const found: Overlap[] = []
  shapes.forEach(({ annotation: a, bounds }, i) => {
    let known = compared.get(a)
    if (!known) compared.set(a, known = new WeakMap())
    for (let j = i + 1; j < shapes.length && shapes[j].bounds.x <= bounds.x + bounds.width; j++) {
      const { annotation: b, bounds: other } = shapes[j]
      if (!boundsOverlap(bounds, other)) continue
      let pair = known.get(b)
      if (pair === undefined) known.set(b, pair = compare(a, b))
      if (pair) found.push(pair)
    }
  })
  return found.sort((a, b) => b.share - a.share || b.area - a.area || (a.id < b.id ? -1 : 1))
}

/** What a place looks like in the end: closed outlines, each with the holes in it. */
interface Part { outer: Path64; holes: Path64[]; area: number }

function partsOf(paths: Paths64): Part[] {
  const tree = new PolyTree64()
  booleanOpWithPolyTree(ClipType.Union, paths, null, tree, FILL)
  const parts: Part[] = []
  const visit = (node: PolyPath64) => {
    for (let i = 0; i < node.count; i++) {
      const outer = node.child(i)
      const holes = Array.from({ length: outer.count }, (_, j) => outer.child(j))
      parts.push({ outer: outer.poly!, holes: holes.map(hole => hole.poly!), area: areaOf([outer.poly!]) - holes.reduce((sum, hole) => sum + areaOf([hole.poly!]), 0) })
      // In a hole there can be something again
      holes.forEach(visit)
    }
  }
  visit(tree)
  return parts.sort((a, b) => b.area - a.area)
}

const signedArea = (points: readonly Point[]) => points.reduce((sum, p, i) => {
  const q = points[(i + 1) % points.length]
  return sum + p.x * q.y - q.x * p.y
}, 0)

/** One closed line around a part. A hole is reached through a slit without width, because a shape of this app has a single outline. */
function asOneLine({ outer, holes }: Part): Point[] {
  let line = toPoints(outer)
  const turns = Math.sign(signedArea(line))
  const open = holes.map(toPoints).map(hole => {
    // It runs the other way round, so that it stays empty
    if (Math.sign(signedArea(hole)) === turns) hole.reverse()
    const right = hole.reduce((best, p, i) => p.x > hole[best].x ? i : best, 0)
    return [...hole.slice(right), ...hole.slice(0, right)]
  }).sort((a, b) => b[0].x - a[0].x)
  // From its rightmost corner straight to the right, which meets the line before any hole that is still to come
  for (const hole of open) {
    const [from] = hole
    let best = { x: Infinity, after: -1 }
    line.forEach((p, i) => {
      const q = line[(i + 1) % line.length]
      if (Math.min(p.y, q.y) > from.y || Math.max(p.y, q.y) < from.y) return
      const x = p.y === q.y ? Math.min(...[p.x, q.x].filter(x => x >= from.x)) : p.x + (from.y - p.y) / (q.y - p.y) * (q.x - p.x)
      if (x >= from.x && x < best.x) best = { x, after: i }
    })
    if (best.after < 0) continue
    const end = { x: best.x, y: from.y }
    line = [...line.slice(0, best.after + 1), end, ...hole, from, end, ...line.slice(best.after + 1)]
  }
  return line.filter((p, i) => distance(p, line[(i + 1) % line.length]) > 0)
}

const asBox = (points: readonly Point[]): Bounds | null => {
  const box = annotationBounds({ type: 'polygon', points } as unknown as Annotation)
  return points.length === 4 && Math.abs(outlineArea(points) - box.width * box.height) < 1e-6 ? box : null
}

/** All of them as one. Shapes that only touch may have a gap between them, which is closed. */
function joined(shapes: readonly Annotation[]): Paths64 {
  const both = union(shapes.flatMap(shape => regionOf(shape).paths), FILL)
  if (partsOf(both).length <= 1) return both
  const reach = (TOUCH / 2 + 0.25) * UNITS
  const closed = inflatePaths(inflatePaths(both, reach, JoinType.Miter, EndType.Polygon), -reach, JoinType.Miter, EndType.Polygon)
  return union(both, closed, FILL)
}

export interface Resolution {
  /** One step to undo. */
  changes: AnnotationChange[]
  /** What there is afterwards instead of the shapes that change, for a look before it is done. */
  outlines: Point[][]
  /** Shapes that come on top, because what was left of one is in several pieces. */
  pieces: number
  /** Shapes that are gone because nothing was left of them. */
  emptied: number
}

/** What an operation does to these pairs, all in one go. Labels, attributes and the identity are those of the shape that stays. */
export function resolveOverlaps(pairs: readonly Overlap[], operation: OverlapOperation): Resolution {
  const shapes = new Map<string, Annotation>()
  for (const { smaller, larger } of pairs) shapes.set(smaller.id, smaller).set(larger.id, larger)
  /** What becomes of those that change. */
  const now = new Map<string, Paths64>()
  const gone = new Set<string>()
  const pathsOf = (id: string) => now.get(id) ?? regionOf(shapes.get(id)!).paths

  if (operation === 'merge') {
    const mergedInto = new Map<string, string>()
    const rootOf = (id: string): string => mergedInto.has(id) ? rootOf(mergedInto.get(id)!) : id
    for (const pair of pairs) {
      const [a, b] = [rootOf(pair.smaller.id), rootOf(pair.larger.id)]
      if (a === b) continue
      // The largest of all gives its label
      const [into, from] = regionOf(shapes.get(a)!).area > regionOf(shapes.get(b)!).area ? [a, b] : [b, a]
      mergedInto.set(from, into)
      gone.add(from)
    }
    const groups = new Map<string, Annotation[]>()
    for (const shape of shapes.values()) {
      const root = rootOf(shape.id)
      groups.set(root, [...groups.get(root) ?? [], shape])
    }
    for (const [into, members] of groups) {
      // Boxes say how far something reaches, so together they are a box again
      now.set(into, members.every(({ type }) => type === 'rectangle')
        ? [toPath(outline({ type: 'rectangle', ...members.map(annotationBounds).reduce(boundsOfBoth) } as RectangleAnnotation))]
        : joined(members))
    }
  } else if (operation === 'deleteSmaller') {
    // From the largest down, so that a shape is not deleted for one that goes itself
    for (const { smaller, larger } of [...pairs].sort((a, b) => regionOf(b.larger).area - regionOf(a.larger).area)) {
      if (!gone.has(larger.id)) gone.add(smaller.id)
    }
  } else {
    for (const pair of pairs) {
      if (pair.kind === 'touch') continue
      const [cut, by] = operation === 'cutLarger' ? [pair.larger, pair.smaller] : [pair.smaller, pair.larger]
      now.set(cut.id, difference(pathsOf(cut.id), regionOf(by).paths, FILL))
    }
  }

  const changes: AnnotationChange[] = [...gone].map(id => ({ before: shapes.get(id)!, after: null }))
  const outlines: Point[][] = []
  let pieces = 0, emptied = 0
  const time = Date.now()
  for (const [id, paths] of now) {
    const before = shapes.get(id)!
    const all = partsOf(paths)
    const total = all.reduce((sum, { area }) => sum + area, 0)
    const parts = all.filter(({ area }, i) => area >= LEAST_AREA && (i === 0 || area >= total * SPLINTER))
      .map(part => ({ ...part, holes: part.holes.filter(hole => areaOf([hole]) >= (operation === 'merge' ? total * SPLINTER : LEAST_AREA)) }))
    if (parts.length === 0) {
      changes.push({ before, after: null })
      emptied++
      continue
    }
    pieces += parts.length - 1
    parts.forEach((part, i) => {
      const points = asOneLine(part)
      outlines.push(points)
      const box = before.type === 'rectangle' ? asBox(points) : null
      const place = box ? { type: 'rectangle', ...box } : { type: 'polygon', points }
      if (i === 0 && place.type === before.type) changes.push({ before, after: { ...before, ...place, updatedAt: time } as Annotation })
      else {
        // A box that is not a box any more is another kind of row on the server, and so a new shape
        if (i === 0) changes.push({ before, after: null })
        const { imageId, projectId, labelId, attributes, confidence, isAutoGenerated, source } = before
        // The suggestion that it was made from was not wrong, only corrected
        const predictionId = i === 0 ? before.predictionId : undefined
        changes.push({ before: null, after: { id: newAnnotationId(), imageId, projectId, labelId, attributes, confidence, isAutoGenerated, source, predictionId, ...place, createdAt: time, updatedAt: time } as Annotation })
      }
    })
  }
  return { changes, outlines, pieces, emptied }
}
