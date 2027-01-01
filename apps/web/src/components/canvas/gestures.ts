import { newAnnotationId } from '../../lib/annotation-store.ts'
import type { Annotation, PolygonAnnotation, RectangleAnnotation, Tool } from '../../types/annotations'
import {
  annotationArea, annotationBounds, boxBetween, clampPoint, clipBox, distance, distanceToSegment, insertionIndex, moveAnnotation, nearestOnSegment, outlineArea, overlaps, union, withoutRepeats,
  type Bounds, type Point, type Size,
} from './geometry.ts'
import { hitsAnnotation, type ShownAnnotations } from './hit-test.ts'
import { Observable } from './observable.ts'
import { isChosen, movedPoints, NO_POINTS, stillChosen, toggled, withFrame, withinImage, withMovedPoints, type PointChoice } from './points.ts'
import type { CanvasView } from './view.ts'

export type NewShape = Pick<RectangleAnnotation, 'id' | 'type' | 'x' | 'y' | 'width' | 'height'> | Pick<PolygonAnnotation, 'id' | 'type' | 'points'>

/** A new shape that takes its label and attributes from another. */
export type Copy = NewShape & Pick<Annotation, 'labelId' | 'attributes'>

/** A change of selected shapes that is shown but not made yet. */
export type Drag =
  | { kind: 'move'; dx: number; dy: number }
  | { kind: 'point'; id: string; index: number; point: Point }
  | { kind: 'newPoint'; id: string; index: number; point: Point }
  | { kind: 'points'; of: PointChoice; by: Point }
  | { kind: 'resize'; boxes: ReadonlyMap<string, Bounds> }

/** Something being drawn. */
export type Draft =
  | { kind: 'rectangle'; start: Point }
  | { kind: 'polygon'; points: Point[] }
  | { kind: 'band'; start: Point; end: Point; /** It is around points of the selected polygons, which it adds or takes out. */ points?: 'add' | 'takeOut' }

/** A place on an outline, between two of its points. */
export interface Edge { polygon: PolygonAnnotation; index: number; point: Point }

/** What changes on every pointer move, kept apart from React so that only the parts showing it are drawn again. */
export class CanvasState {
  readonly drag = new Observable<Drag | null>(null)
  readonly draft = new Observable<Draft | null>(null)
  /** Pointer position in the image while a drawing tool is in use. */
  readonly cursor = new Observable<Point | null>(null)
  /** Where a press would add a point to a selected polygon. */
  readonly edge = new Observable<Edge | null>(null)
  /** Space is held, so dragging moves the image with any tool. */
  readonly panKey = new Observable(false)
  /** Points of the selected polygons that are moved and deleted together. */
  readonly points = new Observable<PointChoice>(NO_POINTS)
  /** Ctrl or Command is held, so a press is about points of the selected polygons. */
  readonly pointKey = new Observable(false)
}

/** What the gestures work on. */
export interface CanvasModel {
  tool: Tool
  image: Size
  /** Visible shapes that are not selected. */
  resting: ShownAnnotations
  /** Visible shapes that are selected, in drawing order. */
  selected: readonly Annotation[]
  selectedIds: readonly string[]
  /** Visible suggestions that are not chosen. */
  suggested: ShownAnnotations
  /** Visible suggestions that are chosen. */
  chosen: readonly Annotation[]
  /** The list beside the image shows the suggestions, so a frame drawn around shapes is meant for them. */
  isDeciding: boolean
  onChoose: (ids: string[]) => void
  /** Shapes can be selected but not changed. */
  isReadOnly?: boolean
  /** The points of a polygon are only for the one that is selected alone. */
  pointsOfOneOnly?: boolean
  /** Takes the left and right arrow key to another image. There while nobody has taken hold of a shape here, so that a key does not move what the page selected by itself. */
  onStep?: (by: number) => void
  onSelect: (ids: string[]) => void
  onAdd: (shape: NewShape) => void
  /** Returns how many were added. */
  onAddCopies?: (copies: Copy[]) => number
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
/** Screen pixels around the outline of a selected polygon where a press adds a point. */
const EDGE_RADIUS = 5
/** Shorter edges on screen get no new points, or there would be no place left to take hold of the shape. */
const MIN_EDGE = 28
const MIN_WITH_EDGES = 36
/** Screen pixels around the first point of a polygon where a click closes it. */
const CLOSE_RADIUS = 10
/** Screen pixels from the outline within which a click with Ctrl adds a point. Farther inside it would pull a spike into the shape. */
const ADD_RADIUS = 14
/** Image pixels. */
const MIN_BOX = 5
const MIN_BAND = 5

/** With more points than this on the selected polygons, their handles would cover the image; they are neither drawn nor draggable. */
export const MAX_HANDLES = 5000

export function selectedPolygons(selected: readonly Annotation[]): PolygonAnnotation[] {
  const polygons = selected.filter((a): a is PolygonAnnotation => a.type === 'polygon')
  return polygons.reduce((sum, p) => sum + p.points.length, 0) > MAX_HANDLES ? [] : polygons
}

/** The selected shapes whose points can be taken hold of. Points of several small polygons would hide what they enclose. */
export function withPoints(selected: readonly Annotation[], ofOneOnly = false): readonly Annotation[] {
  return ofOneOnly && selected.length > 1 ? [] : selected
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

/** The edge of a selected polygon under the pointer, if it is long enough for another point. */
export function edgeAt(selected: readonly Annotation[], p: Point, scale: number): Edge | undefined {
  let nearest = EDGE_RADIUS / scale
  let found: Edge | undefined
  for (const polygon of selectedPolygons(selected)) {
    const { width, height } = annotationBounds(polygon)
    if (Math.min(width, height) * scale < MIN_WITH_EDGES) continue
    const { points } = polygon
    for (let i = 0; i < points.length; i++) {
      const a = points[i], b = points[(i + 1) % points.length]
      if (distance(a, b) * scale < MIN_EDGE) continue
      const point = nearestOnSegment(p, a, b)
      const d = distance(p, point)
      if (d <= nearest) {
        nearest = d
        found = { polygon, index: i + 1, point }
      }
    }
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

const whole = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })

/** How large the shape would be if it ended at the pointer. */
export function sizeOfDraft(draft: Draft | null, cursor: Point | null): string {
  if (draft?.kind === 'rectangle' && cursor) {
    const { width, height } = boxBetween(draft.start, cursor)
    return `${whole.format(width)} × ${whole.format(height)} px`
  }
  if (draft?.kind !== 'polygon') return ''
  const { points } = draft
  const count = `${points.length} point${points.length === 1 ? '' : 's'}`
  const outline = cursor ? [...points, cursor] : points
  return outline.length < 3 ? count : `${count}, ${whole.format(outlineArea(outline))} px²`
}

/** The annotation as it will be when the drag ends, except that a moved shape is not cut off at the edges yet. */
export function withDrag(annotation: Annotation, drag: Drag | null): Annotation {
  if (drag?.kind === 'point' && drag.id === annotation.id) return movePoint(annotation as PolygonAnnotation, drag.index, drag.point)
  if (drag?.kind === 'newPoint' && drag.id === annotation.id) return addPoint(annotation as PolygonAnnotation, drag.index, drag.point)
  if (drag?.kind === 'points' && annotation.type === 'polygon') return withMovedPoints(annotation, drag.of, drag.by)
  if (drag?.kind === 'resize' && drag.boxes.has(annotation.id)) return { ...annotation, ...drag.boxes.get(annotation.id) } as RectangleAnnotation
  return annotation
}

function movePoint(polygon: PolygonAnnotation, index: number, point: Point): PolygonAnnotation {
  return { ...polygon, points: polygon.points.map((old, i) => i === index ? point : old) }
}

function addPoint(polygon: PolygonAnnotation, index: number, point: Point): PolygonAnnotation {
  return { ...polygon, points: [...polygon.points.slice(0, index), point, ...polygon.points.slice(index)] }
}

/** Drag all the chosen points. */
function dragPoints(model: () => CanvasModel, state: CanvasState, polygons: readonly PolygonAnnotation[], chosen: PointChoice, start: Point, click?: () => void): Gesture {
  const by = (p: Point) => ({ x: p.x - start.x, y: p.y - start.y })
  return {
    move: p => state.drag.set({ kind: 'points', of: chosen, by: withinImage(chosen, polygons, by(p), model().image) }),
    end: (p, moved) => {
      if (moved) model().onUpdate(movedPoints(polygons, chosen, by(p), model().image))
      else click?.()
    },
  }
}

/** With Ctrl held, the points of the selected polygons are meant: a frame around them chooses them, and a click adds one or takes it out. */
function pressPoints(model: () => CanvasModel, state: CanvasState, polygons: readonly PolygonAnnotation[], chosen: PointChoice, start: Point, scale: number, shift: boolean): Gesture {
  const handle = handleAt(polygons, start, scale)
  const toggle = handle && (() => state.points.set(toggled(chosen, handle.polygon, handle.index)))
  if (handle && !shift && isChosen(chosen, handle.polygon, handle.index)) return dragPoints(model, state, polygons, chosen, start, toggle)
  const points = shift ? 'takeOut' : 'add'
  return {
    move: end => state.draft.set({ kind: 'band', start, end, points }),
    end: (end, moved) => {
      if (moved) return state.points.set(withFrame(chosen, polygons, boxBetween(start, end), shift))
      if (toggle) return toggle()
      const near = polygons.map(polygon => {
        const index = insertionIndex(polygon.points, start)
        return { polygon, index, distance: distanceToSegment(start, polygon.points[index - 1], polygon.points[index % polygon.points.length]) }
      }).sort((a, b) => a.distance - b.distance)[0]
      if (near.distance * scale <= ADD_RADIUS) {
        state.points.set(NO_POINTS)
        model().onUpdate([addPoint(near.polygon, near.index, clampPoint(start, model().image))])
        return
      }
      // Somewhere else it is a click like any other, except that it does not let go of what is being worked on
      const hit = shapeAt(model(), start, scale)
      if (hit && !hit.isSuggestion && !polygons.some(({ id }) => id === hit.id)) model().onSelect([hit.id])
    },
  }
}

export function pressSelect(model: () => CanvasModel, state: CanvasState, view: CanvasView, start: Point, { shift, ctrl }: Modifiers): Gesture {
  const { selected, selectedIds, chosen, isReadOnly, pointsOfOneOnly, onSelect, onChoose } = model()
  const grips = withPoints(selected, pointsOfOneOnly)
  const { scale } = view.get()

  const polygons = isReadOnly ? [] : selectedPolygons(grips)
  const points = stillChosen(state.points.get(), polygons)
  if (ctrl && polygons.length > 0) return pressPoints(model, state, polygons, points, start, scale, shift)

  const handle = isReadOnly ? undefined : handleAt(grips, start, scale)
  if (handle && isChosen(points, handle.polygon, handle.index)) return dragPoints(model, state, polygons, points, start)
  if (handle) {
    state.points.set(NO_POINTS)
    const { polygon, index } = handle
    const grip = polygon.points[index]
    const at = (p: Point) => ({ x: grip.x + p.x - start.x, y: grip.y + p.y - start.y })
    return {
      move: p => state.drag.set({ kind: 'point', id: polygon.id, index, point: at(p) }),
      end: (p, moved) => { if (moved) model().onUpdate([movePoint(polygon, index, clampPoint(at(p), model().image))]) },
    }
  }

  const edge = isReadOnly || shift ? undefined : edgeAt(grips, start, scale)
  if (edge) {
    state.points.set(NO_POINTS)
    const { polygon, index, point } = edge
    const at = (p: Point) => ({ x: point.x + p.x - start.x, y: point.y + p.y - start.y })
    return {
      move: p => state.drag.set({ kind: 'newPoint', id: polygon.id, index, point: at(p) }),
      end: p => model().onUpdate([addPoint(polygon, index, clampPoint(at(p), model().image))]),
    }
  }

  const hit = shapeAt(model(), start, scale)
  if (!hit) {
    // First the points are let go, and the polygon they belong to with the next click
    if (points.size > 0) state.points.set(NO_POINTS)
    else if (!shift && (selectedIds.length > 0 || chosen.length > 0)) onSelect([])
    return {
      move: end => state.draft.set({ kind: 'band', start, end }),
      end: (end, moved) => {
        const band = boxBetween(start, end)
        if (!moved || (band.width <= MIN_BAND && band.height <= MIN_BAND)) return
        const { resting, selected, selectedIds, suggested, chosen, isDeciding, onSelect, onChoose } = model()
        const ids = [
          ...resting.touching(band).map(({ id }) => id),
          ...selected.filter(a => overlaps(annotationBounds(a), band)).map(a => a.id),
        ]
        const suggestions = suggested.touching(band).map(({ id }) => id)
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
    if (isSelected && points.size > 0 && !shift) {
      state.points.set(NO_POINTS)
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
  const handle = model.isReadOnly ? undefined : handleAt(withPoints(model.selected, model.pointsOfOneOnly), p, view.get().scale)
  if (handle && handle.polygon.points.length > 3) {
    model.onUpdate([{ ...handle.polygon, points: handle.polygon.points.filter((_, i) => i !== handle.index) }])
  }
}

/** How far copies lie beside what they were made from, in image pixels. */
const BESIDE = 20

/**
 * Copies that keep their labels, attributes and places to each other. A single box is put with its top left corner at the point, anything else with its middle. Without a point they are moved by the given distance. What does not fit on the image is left out.
 */
export function copiesOf(originals: readonly Annotation[], to: Point | number, image: Size): Copy[] {
  const shapes = originals.filter(({ type }) => type !== 'point')
  if (shapes.length === 0) return []
  const all = shapes.map(annotationBounds).reduce(union)
  const isBox = shapes.length === 1 && shapes[0].type === 'rectangle'
  let dx = typeof to === 'number' ? to : to.x - all.x - (isBox ? 0 : all.width / 2)
  let dy = typeof to === 'number' ? to : to.y - all.y - (isBox ? 0 : all.height / 2)
  const back = (dx: number, dy: number) => ({ dx: within(dx, -all.x, image.width - all.x - all.width), dy: within(dy, -all.y, image.height - all.y - all.height) })
  // At the pointer a single one may be cut off at the edge, as long as there is something left of it. Otherwise they are moved back onto the image
  const isCutOff = shapes.length === 1 && typeof to !== 'number' && isOnImage(all, dx, dy, image, MIN_BOX)
  if (!isCutOff) ({ dx, dy } = back(dx, dy))
  // In the corner there is no room on this side, and a copy right on top of its original would not be seen
  if (typeof to === 'number' && to !== 0 && dx === 0 && dy === 0) ({ dx, dy } = back(-to, -to))
  return shapes.filter(shape => isOnImage(annotationBounds(shape), dx, dy, image, 1)).map(original => {
    const { labelId, attributes } = original
    const more = { id: newAnnotationId(), labelId, ...(attributes && { attributes: { ...attributes } }) }
    const moved = moveAnnotation(original, dx, dy, image)
    if (moved.type === 'polygon') return { ...more, type: 'polygon', points: (moved as PolygonAnnotation).points }
    const { x, y, width, height } = moved as RectangleAnnotation
    return { ...more, type: 'rectangle', x, y, width, height }
  })
}

/** Whether at least so many pixels of something are on the image after it has moved, or all of it when it is smaller. */
function isOnImage({ x, y, width, height }: Bounds, dx: number, dy: number, image: Size, least: number): boolean {
  const inside = (from: number, size: number, end: number) => Math.min(from + size, end) - Math.max(from, 0) >= Math.min(least, size) - 1e-6
  return inside(x + dx, width, image.width) && inside(y + dy, height, image.height)
}

const within = (value: number, least: number, most: number) => least > most ? value : Math.max(least, Math.min(most, value))

/**
 * What pasting makes: on the image it was copied from at the pointer, or beside the originals. On another image it goes to the same place, because the images of a video or a series show the same thing there.
 */
export function pasted(originals: readonly Annotation[], imageId: string | null, at: Point | null, image: Size): Copy[] {
  const isElsewhere = originals.some(original => original.imageId !== imageId)
  return copiesOf(originals, isElsewhere ? 0 : at ?? BESIDE, image)
}
