import type { Annotation, PolygonAnnotation } from '../../types/annotations'
import { annotationBounds, distanceToSegment, expand, overlaps, type Bounds, type Point } from './geometry.ts'

/** Inside a closed outline by the rule the canvas fills with (non-zero winding), so self-crossing outlines react where they are coloured. */
export function insideOutline(points: readonly Point[], p: Point): boolean {
  let winding = 0
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[j], b = points[i]
    if (a.y <= p.y === b.y <= p.y) continue
    const side = (b.x - a.x) * (p.y - a.y) - (p.x - a.x) * (b.y - a.y)
    if (b.y > a.y) {
      if (side > 0) winding++
    } else if (side < 0) {
      winding--
    }
  }
  return winding !== 0
}

/** The point is in the shape or within `tolerance` of its outline. */
export function hitsAnnotation(annotation: Annotation, p: Point, tolerance: number): boolean {
  if (!overlaps(expand(annotationBounds(annotation), tolerance), { ...p, width: 0, height: 0 })) return false
  if (annotation.type === 'rectangle') return true
  if (annotation.type !== 'polygon') return false
  const { points } = annotation as PolygonAnnotation
  if (insideOutline(points, p)) return true
  return tolerance > 0 && points.some((point, i) => distanceToSegment(p, point, points[(i + 1) % points.length]) <= tolerance)
}

const CELLS = 32

/** Finds annotations by place. Positions in the list are the drawing order: the last one is on top. */
export class AnnotationIndex {
  /** All of them, also those left out by `without`. */
  readonly annotations: readonly Annotation[]
  private readonly cells = new Map<number, number[]>()
  private readonly seen: Uint32Array
  private query = 0
  private readonly area: Bounds
  private positions: Map<string, number> | null = null

  constructor(annotations: readonly Annotation[]) {
    this.annotations = annotations
    this.seen = new Uint32Array(annotations.length)
    let maxX = 1, maxY = 1, minX = 0, minY = 0
    for (const annotation of annotations) {
      const b = annotationBounds(annotation)
      minX = Math.min(minX, b.x)
      minY = Math.min(minY, b.y)
      maxX = Math.max(maxX, b.x + b.width)
      maxY = Math.max(maxY, b.y + b.height)
    }
    this.area = { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
    annotations.forEach((annotation, position) => {
      if (annotation.type === 'point') return
      this.forCells(annotationBounds(annotation), cell => {
        const list = this.cells.get(cell)
        if (list) list.push(position)
        else this.cells.set(cell, [position])
      })
    })
  }

  private positionOf(id: string): number | undefined {
    this.positions ??= new Map(this.annotations.map((annotation, position) => [annotation.id, position]))
    return this.positions.get(id)
  }

  get(id: string): Annotation | undefined {
    const position = this.positionOf(id)
    return position === undefined ? undefined : this.annotations[position]
  }

  /** Those of these that are in the index, in drawing order. */
  pick(ids: readonly string[]): Annotation[] {
    return [...new Set(ids)].flatMap(id => this.positionOf(id) ?? []).sort((a, b) => a - b).map(position => this.annotations[position])
  }

  /** The same without these. It costs next to nothing, however many annotations there are. */
  without(left: readonly Annotation[]): ShownAnnotations {
    return new ShownAnnotations(this, new Set(left))
  }

  private forCells(b: Bounds, visit: (cell: number) => void) {
    const { x, y, width, height } = this.area
    const column = (value: number) => Math.max(0, Math.min(CELLS - 1, Math.floor(((value - x) / width) * CELLS)))
    const row = (value: number) => Math.max(0, Math.min(CELLS - 1, Math.floor(((value - y) / height) * CELLS)))
    const lastColumn = column(b.x + b.width), lastRow = row(b.y + b.height)
    for (let r = row(b.y); r <= lastRow; r++) {
      for (let c = column(b.x); c <= lastColumn; c++) visit(r * CELLS + c)
    }
  }

  /** Positions of the annotations whose bounds touch the area, in drawing order. */
  touching(area: Bounds): number[] {
    const query = ++this.query
    const found: number[] = []
    this.forCells(area, cell => {
      for (const position of this.cells.get(cell) ?? []) {
        if (this.seen[position] === query) continue
        this.seen[position] = query
        if (overlaps(annotationBounds(this.annotations[position]), area)) found.push(position)
      }
    })
    return found.sort((a, b) => a - b)
  }
}

/** The annotations that are shown in one of the two and not in the other. What is left out of both does not count, even when it changed. */
export function shownInOne(before: ShownAnnotations, after: ShownAnnotations): Set<Annotation> {
  const different = new Set<Annotation>()
  if (before.index === after.index) {
    for (const annotation of before.left) if (!after.left.has(annotation)) different.add(annotation)
    for (const annotation of after.left) if (!before.left.has(annotation)) different.add(annotation)
    return different
  }
  for (const annotation of before.index.annotations) if (!before.left.has(annotation)) different.add(annotation)
  for (const annotation of after.index.annotations) {
    if (!after.left.has(annotation) && !different.delete(annotation)) different.add(annotation)
  }
  return different
}

/** What of an index is drawn and reacts to the pointer here, because the rest of it is selected and drawn elsewhere. */
export class ShownAnnotations {
  readonly index: AnnotationIndex
  readonly left: ReadonlySet<Annotation>

  constructor(index: AnnotationIndex, left: ReadonlySet<Annotation>) {
    this.index = index
    this.left = left
  }

  get isEmpty(): boolean {
    return this.left.size >= this.index.annotations.length
  }

  get(id: string): Annotation | undefined {
    const annotation = this.index.get(id)
    return annotation && !this.left.has(annotation) ? annotation : undefined
  }

  /** The annotations whose bounds touch the area, in drawing order. */
  touching(area: Bounds): Annotation[] {
    return this.index.touching(area).map(position => this.index.annotations[position]).filter(annotation => !this.left.has(annotation))
  }

  /** The topmost annotation at a point. */
  at(p: Point, tolerance: number): Annotation | undefined {
    return this.touching(expand({ ...p, width: 0, height: 0 }, tolerance)).reverse().find(annotation => hitsAnnotation(annotation, p, tolerance))
  }
}
