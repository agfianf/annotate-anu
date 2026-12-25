import { newAnnotationId } from '../../lib/annotation-store.ts'
import type { Annotation, PolygonAnnotation, RectangleAnnotation, Tool } from '../../types/annotations'
import {
  annotationArea, annotationBounds, boxBetween, clampPoint, clipBox, distance, insertionIndex, moveAnnotation, overlaps, withoutRepeats,
  type Bounds, type Point, type Size,
} from './geometry.ts'
import { hitsAnnotation, type AnnotationIndex } from './hit-test.ts'
import { Observable } from './observable.ts'
import type { CanvasView } from './view.ts'

export type NewShape = Pick<RectangleAnnotation, 'id' | 'type' | 'x' | 'y' | 'width' | 'height'> | Pick<PolygonAnnotation, 'id' | 'type' | 'points'>

/** A change of selected shapes that is shown but not made yet. */
export type Drag =
  | { kind: 'move'; dx: number; dy: number }
  | { kind: 'point'; id: string; index: number; point: Point }
  | { kind: 'resize'; boxes: ReadonlyMap<string, Bounds> }

/** Something being drawn. */
export type Draft =
  | { kind: 'rectangle'; start: Point }
  | { kind: 'polygon'; points: Point[] }
  | { kind: 'band'; start: Point; end: Point }

/** What changes on every pointer move, kept apart from React so that only the parts showing it are drawn again. */
export class CanvasState {
  readonly drag = new Observable<Drag | null>(null)
  readonly draft = new Observable<Draft | null>(null)
  /** Pointer position in the image while a drawing tool is in use. */
  readonly cursor = new Observable<Point | null>(null)
  /** Space is held, so dragging moves the image with any tool. */
  readonly panKey = new Observable(false)
}

/** What the gestures work on. */
export interface CanvasModel {
  tool: Tool
  image: Size
  /** Visible shapes that are not selected. */
  resting: AnnotationIndex
  /** Visible shapes that are selected, in drawing order. */
  selected: readonly Annotation[]
  selectedIds: readonly string[]
  /** Visible suggestions that are not chosen. */
  suggested: AnnotationIndex
  /** Visible suggestions that are chosen. */
  chosen: readonly Annotation[]
  /** The list beside the image shows the suggestions, so a frame drawn around shapes is meant for them. */
  isDeciding: boolean
  onChoose: (ids: string[]) => void
  /** Shapes can be selected but not changed. */
  isReadOnly?: boolean
  onSelect: (ids: string[]) => void
  onAdd: (shape: NewShape) => void
  onUpdate: (annotations: Annotation[]) => void
  onTooSmall: () => void
  onMagicClick?: (p: Point, part: MagicPart) => void
}

/** What a click with Magic Select points at: a new object, or something that belongs to the last one or does not. */
export type MagicPart = 'new' | 'include' | 'exclude'

export interface Gesture {
  /** Called once the pointer has left the spot where it was pressed. */
  move?: (p: Point) => void
  end?: (p: Point, moved: boolean) => void
  cancel?: () => void
}

export interface Modifiers { shift: boolean; ctrl: boolean }

/** Screen pixels around an outline that still count as touching it. */
const OUTLINE_TOLERANCE = 5
const HANDLE_RADIUS = 7
/** Screen pixels around the first point of a polygon where a click closes it. */
const CLOSE_RADIUS = 10
/** Image pixels. */
const MIN_BOX = 5
const MIN_BAND = 5

/** With more points than this on the selected polygons, their handles would cover the image; they are neither drawn nor draggable. */
export const MAX_HANDLES = 5000

export function selectedPolygons(selected: readonly Annotation[]): PolygonAnnotation[] {
  const polygons = selected.filter((a): a is PolygonAnnotation => a.type === 'polygon')
  return polygons.reduce((sum, p) => sum + p.points.length, 0) > MAX_HANDLES ? [] : polygons
}

/** The polygon point under the pointer. */
export function handleAt(selected: readonly Annotation[], p: Point, scale: number): { polygon: PolygonAnnotation; index: number } | undefined {
  let nearest = HANDLE_RADIUS / scale
  let found: { polygon: PolygonAnnotation; index: number } | undefined
  for (const polygon of selectedPolygons(selected)) {
    polygon.points.forEach((point, index) => {
      const d = distance(p, point)
      if (d <= nearest) {
        nearest = d
        found = { polygon, index }
      }
    })
  }
  return found
}

/** The shape the pointer is on. Selected and chosen shapes lie in front of all others, but react only inside. */
export function shapeAt({ selected, chosen, resting, suggested }: Pick<CanvasModel, 'selected' | 'resting' | 'suggested' | 'chosen'>, p: Point, scale: number): Annotation | undefined {
  for (const shapes of [selected, chosen]) {
    for (let i = shapes.length - 1; i >= 0; i--) {
      if (hitsAnnotation(shapes[i], p, 0)) return shapes[i]
    }
  }
  const annotation = resting.at(p, OUTLINE_TOLERANCE / scale)
  const suggestion = suggested.at(p, OUTLINE_TOLERANCE / scale)
  if (!annotation || !suggestion) return annotation ?? suggestion
  // The smaller one, or a suggestion in a large annotation could not be reached, nor the other way round
  return annotationArea(suggestion) < annotationArea(annotation) ? suggestion : annotation
}

export function closesPolygon(points: readonly Point[], p: Point, scale: number): boolean {
  return points.length >= 3 && distance(p, points[0]) <= CLOSE_RADIUS / scale
}

/** The annotation as it will be when the drag ends, except that a moved shape is not cut off at the edges yet. */
export function withDrag(annotation: Annotation, drag: Drag | null): Annotation {
  if (drag?.kind === 'point' && drag.id === annotation.id) return movePoint(annotation as PolygonAnnotation, drag.index, drag.point)
  if (drag?.kind === 'resize' && drag.boxes.has(annotation.id)) return { ...annotation, ...drag.boxes.get(annotation.id) } as RectangleAnnotation
  return annotation
}

function movePoint(polygon: PolygonAnnotation, index: number, point: Point): PolygonAnnotation {
  return { ...polygon, points: polygon.points.map((old, i) => i === index ? point : old) }
}

export function pressSelect(model: () => CanvasModel, state: CanvasState, view: CanvasView, start: Point, { shift, ctrl }: Modifiers): Gesture {
  const { selected, selectedIds, chosen, isReadOnly, onSelect, onChoose } = model()
  const { scale } = view.get()

  const handle = isReadOnly ? undefined : handleAt(selected, start, scale)
  if (handle) {
    const { polygon, index } = handle
    const grip = polygon.points[index]
    const at = (p: Point) => ({ x: grip.x + p.x - start.x, y: grip.y + p.y - start.y })
    return {
      move: p => state.drag.set({ kind: 'point', id: polygon.id, index, point: at(p) }),
      end: (p, moved) => { if (moved) model().onUpdate([movePoint(polygon, index, clampPoint(at(p), model().image))]) },
    }
  }

  const hit = shapeAt(model(), start, scale)
  if (!hit) {
    if (!shift && (selectedIds.length > 0 || chosen.length > 0)) onSelect([])
    return {
      move: end => state.draft.set({ kind: 'band', start, end }),
      end: (end, moved) => {
        const band = boxBetween(start, end)
        if (!moved || (band.width <= MIN_BAND && band.height <= MIN_BAND)) return
        const { resting, selected, selectedIds, suggested, chosen, isDeciding, onSelect, onChoose } = model()
        const ids = [
          ...resting.touching(band).map(position => resting.annotations[position].id),
          ...selected.filter(a => overlaps(annotationBounds(a), band)).map(a => a.id),
        ]
        const suggestions = suggested.touching(band).map(position => suggested.annotations[position].id)
        if (suggestions.length > 0 && (isDeciding || ids.length === 0)) onChoose(shift ? [...chosen.map(a => a.id), ...suggestions] : suggestions)
        else if (ids.length > 0) onSelect(shift ? [...new Set([...selectedIds, ...ids])] : ids)
      },
    }
  }

  const isStill = (p: Point, moved: boolean) => !moved || shapeAt(model(), p, view.get().scale)?.id === hit.id
  if (hit.isSuggestion) {
    const ids = chosen.map(a => a.id)
    return { end: (p, moved) => { if (isStill(p, moved)) onChoose(!shift ? [hit.id] : ids.includes(hit.id) ? ids.filter(id => id !== hit.id) : [...ids, hit.id]) } }
  }

  const isSelected = selectedIds.includes(hit.id)
  const click = () => {
    if (isSelected && ctrl && hit.type === 'polygon' && !isReadOnly) {
      const { points } = hit as PolygonAnnotation
      const index = insertionIndex(points, start)
      model().onUpdate([{ ...hit, points: [...points.slice(0, index), start, ...points.slice(index)] } as PolygonAnnotation])
    } else if (shift) {
      onSelect(isSelected ? selectedIds.filter(id => id !== hit.id) : [...selectedIds, hit.id])
    } else {
      onSelect([hit.id])
    }
  }
  if (!isSelected || isReadOnly) {
    // Pressing here and releasing elsewhere is not a click.
    return { end: (p, moved) => { if (isStill(p, moved)) click() } }
  }
  return {
    move: p => state.drag.set({ kind: 'move', dx: p.x - start.x, dy: p.y - start.y }),
    end: (p, moved) => {
      if (moved) model().onUpdate(selected.map(a => moveAnnotation(a, p.x - start.x, p.y - start.y, model().image)))
      else click()
    },
  }
}

/** Sets the first corner, or the opposite one. Returns whether it was the first. */
export function pressRectangle(model: CanvasModel, state: CanvasState, p: Point): boolean {
  const draft = state.draft.get()
  if (draft?.kind !== 'rectangle') {
    state.draft.set({ kind: 'rectangle', start: p })
    return true
  }
  state.draft.set(null)
  const box = boxBetween(draft.start, p)
  if (box.width > MIN_BOX && box.height > MIN_BOX) model.onAdd({ id: newAnnotationId(), type: 'rectangle', ...clipBox(box, model.image) })
  else model.onTooSmall()
  return false
}

export function pressPolygon(model: CanvasModel, state: CanvasState, view: CanvasView, p: Point) {
  const draft = state.draft.get()
  const points = draft?.kind === 'polygon' ? draft.points : []
  if (closesPolygon(points, p, view.get().scale)) finishPolygon(model, state, view)
  else state.draft.set({ kind: 'polygon', points: [...points, p] })
}

/** Turn the points drawn so far into a shape. Does nothing before there are three. */
export function finishPolygon(model: CanvasModel, state: CanvasState, view: CanvasView) {
  const draft = state.draft.get()
  if (draft?.kind !== 'polygon') return
  const points = withoutRepeats(draft.points, 3 / view.get().scale)
  if (points.length < 3) {
    state.draft.set({ kind: 'polygon', points })
    return
  }
  state.draft.set(null)
  model.onAdd({ id: newAnnotationId(), type: 'polygon', points: points.map(point => clampPoint(point, model.image)) })
}

export function removeHandle(model: CanvasModel, view: CanvasView, p: Point) {
  const handle = model.isReadOnly ? undefined : handleAt(model.selected, p, view.get().scale)
  if (handle && handle.polygon.points.length > 3) {
    model.onUpdate([{ ...handle.polygon, points: handle.polygon.points.filter((_, i) => i !== handle.index) }])
  }
}

/** A copy of a shape with its top left corner (boxes) or centre (polygons) at a point, or a little beside the original. */
export function pasted(original: Annotation, at: Point | null, image: Size): NewShape | undefined {
  const id = newAnnotationId()
  const bounds = annotationBounds(original)
  if (original.type === 'rectangle') {
    const corner = at ?? { x: bounds.x + 20, y: bounds.y + 20 }
    return { id, type: 'rectangle', ...clipBox({ ...bounds, ...corner }, image) }
  }
  if (original.type !== 'polygon') return undefined
  const dx = at ? at.x - bounds.x - bounds.width / 2 : 20
  const dy = at ? at.y - bounds.y - bounds.height / 2 : 20
  return { id, type: 'polygon', points: moveAnnotation(original as PolygonAnnotation, dx, dy, image).points }
}
