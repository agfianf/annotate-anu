/** What is drawn on an image of Explore: the boxes and outlines of its labels and of the open suggestions, in pixels of the picture as it stands on the screen. */

import { getTextColorForBackground } from './colors'
import type { AnnotationSummary, BboxPreview, PolygonPreview } from './data-management-client'
import { boxPath, outlinePath } from './shape-paths'

export interface DrawnShape {
  labelId?: string
  name: string
  color: string
  confidence?: number | null
  /** A model suggests it and nobody has decided yet. */
  isSuggestion: boolean
  /** Whether it met the filters, when those ask for something in an annotation. A suggestion never does. */
  isMatch?: boolean
  /** The corners of an outline, in shares of the image. A box has none. */
  points?: readonly [number, number][]
  left: number
  top: number
  right: number
  bottom: number
}

interface Shown {
  boxes: boolean
  outlines: boolean
  isShown?: (labelId?: string, confidence?: number) => boolean
}

const about = ({ label_id, label_name, label_color, confidence, is_match }: BboxPreview | PolygonPreview, isSuggestion: boolean) => ({
  labelId: label_id, name: label_name ?? '', color: label_color, confidence, isSuggestion, isMatch: !isSuggestion && is_match === true,
})

const boxShape = (box: BboxPreview, isSuggestion: boolean): DrawnShape => ({ ...about(box, isSuggestion), left: box.x_min, top: box.y_min, right: box.x_max, bottom: box.y_max })

function outlineShape(outline: PolygonPreview, isSuggestion: boolean): DrawnShape {
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity]
  for (const [x, y] of outline.points) {
    if (x < left) left = x
    if (x > right) right = x
    if (y < top) top = y
    if (y > bottom) bottom = y
  }
  return { ...about(outline, isSuggestion), points: outline.points, left, top, right, bottom }
}

/** In shares of the image. The outline of a preview has fewer points than the original, so its edges are not exactly those of the box. */
const SAME_EDGE = 0.012
const isBoxOf = (box: DrawnShape, outline: DrawnShape) =>
  box.labelId === outline.labelId &&
  // The box of an outline says the same about the filters. One that does not was drawn by itself
  box.isMatch === outline.isMatch &&
  Math.abs(box.left - outline.left) < SAME_EDGE && Math.abs(box.top - outline.top) < SAME_EDGE && Math.abs(box.right - outline.right) < SAME_EDGE && Math.abs(box.bottom - outline.bottom) < SAME_EDGE

/** The server sends the box of every outline too. Where the outline is drawn, its box says nothing more. */
export function shapesOf(summary: AnnotationSummary | undefined, { boxes, outlines, isShown }: Shown): DrawnShape[] {
  if (!summary) return []
  const shapes: DrawnShape[] = []
  // The server sends null for what was not asked for
  const add = (boxList: readonly BboxPreview[] | null | undefined, outlineList: readonly PolygonPreview[] | null | undefined, isSuggestion: boolean) => {
    const drawnOutlines = outlines && outlineList ? outlineList.filter(({ points }) => points.length > 0).map((outline) => outlineShape(outline, isSuggestion)) : []
    const drawnBoxes = boxes && boxList ? boxList.map((box) => boxShape(box, isSuggestion)).filter((box) => !drawnOutlines.some((outline) => isBoxOf(box, outline))) : []
    shapes.push(...drawnBoxes, ...drawnOutlines)
  }
  add(summary.bboxes, summary.polygons, false)
  add(summary.suggestions?.bboxes, summary.suggestions?.polygons, true)
  return isShown ? shapes.filter(({ labelId, confidence }) => isShown(labelId, confidence ?? undefined)) : shapes
}

const tenth = (value: number) => Math.round(value * 10) / 10
/** Corners closer to each other than this, in px, cannot be told apart. Most of an outline goes on a small picture. */
const SAME_CORNER = 0.8

export function pathOf({ points, left, top, right, bottom }: DrawnShape, width: number, height: number): string {
  if (!points) return boxPath({ x_min: tenth(left * width), y_min: tenth(top * height), x_max: tenth(right * width), y_max: tenth(bottom * height) })
  const corners: [number, number][] = []
  for (const [x, y] of points) {
    const corner: [number, number] = [tenth(x * width), tenth(y * height)]
    const last = corners.at(-1)
    if (!last || Math.hypot(corner[0] - last[0], corner[1] - last[1]) >= SAME_CORNER) corners.push(corner)
  }
  return outlinePath(corners)
}

export interface Painted {
  /** A wider line below all others, by its colour: light below dark labels and dark below light ones, so that a label shows on any picture. */
  halos: [color: string, path: string][]
  /** One path for all shapes of a colour: a page can show thousands of shapes. */
  lines: [color: string, path: string][]
  /** The same for the suggestions, which are dashed. */
  dashes: [color: string, path: string][]
}

/** In px. The ring around something that is hard to see, and below which size it is. A low tile gets a smaller one, which then covers less of the picture. */
export const ringFor = (height: number) => Math.round(Math.min(Math.max(height * 0.14, 20), 44))
export const isTiny = ({ left, top, right, bottom }: DrawnShape, width: number, height: number) => Math.max((right - left) * width, (bottom - top) * height) < ringFor(height) * 0.64

export interface Ring {
  x: number
  y: number
  color: string
}

/** Rings point at a few. Covering more than a quarter of a picture, they would hide it and point at nothing. */
const mostRings = (width: number, height: number) => Math.max(3, Math.min(24, Math.floor((width * height) / 4 / ringFor(height) ** 2)))

/** Where the rings of the tiny shapes go, in px: nowhere when there are too many. What lies in a ring already gets no other one, and at the edge of the picture a ring moves in until all of it is there. */
export function ringsFor(shapes: readonly DrawnShape[], width: number, height: number): Ring[] {
  const radius = ringFor(height) / 2
  const most = mostRings(width, height)
  const rings: Ring[] = []
  const inside = (at: number, size: number) => tenth(Math.min(Math.max(at, radius + 1), Math.max(size - radius - 1, size / 2)))
  for (const shape of shapes) {
    if (!isTiny(shape, width, height)) continue
    const x = ((shape.left + shape.right) / 2) * width
    const y = ((shape.top + shape.bottom) / 2) * height
    if (rings.some((ring) => ring.color === shape.color && Math.hypot(ring.x - x, ring.y - y) < radius * 0.7)) continue
    if (rings.length === most) return []
    rings.push({ x: inside(x, width), y: inside(y, height), color: shape.color })
  }
  return rings
}

/** Clockwise like all other paths, see `shape-paths.ts`. */
export const ringPath = ({ x, y }: Ring, radius: number) => `M${tenth(x - radius)} ${y}a${radius} ${radius} 0 0 1 ${2 * radius} 0a${radius} ${radius} 0 0 1 ${-2 * radius} 0Z`

const append = (paths: Map<string, string>, color: string, path: string) => paths.set(color, (paths.get(color) ?? '') + path)

export function paint(shapes: readonly DrawnShape[], width: number, height: number): Painted {
  const [halos, lines, dashes] = [new Map<string, string>(), new Map<string, string>(), new Map<string, string>()]
  for (const shape of shapes) {
    const path = pathOf(shape, width, height)
    append(halos, getTextColorForBackground(shape.color), path)
    append(shape.isSuggestion ? dashes : lines, shape.color, path)
  }
  return { halos: [...halos], lines: [...lines], dashes: [...dashes] }
}

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export interface NameTag extends Rect {
  text: string
  color: string
}

let context: CanvasRenderingContext2D | null | undefined
const widths = new Map<string, number>()
/** At 100 px, so that one measurement serves every size. */
function widthOf(text: string): number {
  let width = widths.get(text)
  if (width === undefined) {
    context ??= typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d')
    if (context) {
      context.font = `600 100px ${getComputedStyle(document.body).fontFamily}`
      width = context.measureText(text).width
    } else width = text.length * 58
    if (widths.size > 2000) widths.clear()
    widths.set(text, width)
  }
  return width
}

/** As much of a text as fits, with … for the rest. */
function fitted(text: string, size: number, room: number): { text: string; width: number } | null {
  const width = (widthOf(text) * size) / 100
  if (width <= room) return { text, width }
  const length = Math.floor((text.length * room) / width) - 1
  if (length < 3) return null
  const short = `${text.slice(0, length).trimEnd()}…`
  return { text: short, width: Math.min((widthOf(short) * size) / 100, room) }
}

const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

export const wordsOf = ({ name, confidence }: DrawnShape, withConfidence: boolean) => (withConfidence && confidence != null ? `${name} ${Math.round(confidence * 100)}%` : name)

/** Too small to be worth a name, in px. */
const NAMELESS = 14

/**
 * Where the names go: on top of each shape, else inside its upper edge, else below it. The largest shapes choose first, and a name that would cover another is left out.
 * `taken` is where something else stands already.
 */
export function placeNames(shapes: readonly DrawnShape[], width: number, height: number, { size, withConfidence, taken = [] }: { size: number; withConfidence: boolean; taken?: Rect[] }): NameTag[] {
  const tags: NameTag[] = []
  const used = [...taken]
  const tagHeight = size + 5
  const padding = 4
  const bySize = shapes
    .filter(({ name, left, right, top, bottom }) => name && Math.max((right - left) * width, (bottom - top) * height) >= NAMELESS)
    .sort((a, b) => (b.right - b.left) * (b.bottom - b.top) - (a.right - a.left) * (a.bottom - a.top))
  for (const shape of bySize) {
    const words = fitted(wordsOf(shape, withConfidence), size, Math.min(width - 2 * padding, size * 16))
    if (!words) continue
    const tagWidth = words.width + 2 * padding
    const x = tenth(Math.min(Math.max(shape.left * width - 0.5, 0), width - tagWidth))
    const places = [shape.top * height - tagHeight, shape.top * height, shape.bottom * height]
    const place = places
      .map((y) => ({ x, y: tenth(y), width: tagWidth, height: tagHeight }))
      .find((rect) => rect.y >= 0 && rect.y + tagHeight <= height && !used.some((other) => overlaps(rect, other)))
    if (!place) continue
    used.push(place)
    tags.push({ ...place, text: words.text, color: shape.color })
  }
  return tags
}

function isInside(points: readonly [number, number][], x: number, y: number): boolean {
  let inside = false
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [ax, ay] = points[i]
    const [bx, by] = points[j]
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside
  }
  return inside
}

/** The smallest shape below a point, in shares of the image: a large one often lies around the one that is meant. */
export function shapeAt(shapes: readonly DrawnShape[], x: number, y: number): DrawnShape | null {
  let found: DrawnShape | null = null
  let area = Infinity
  for (const shape of shapes) {
    const { left, top, right, bottom, points } = shape
    const size = (right - left) * (bottom - top)
    if (size < area && x >= left && x <= right && y >= top && y <= bottom && (!points || isInside(points, x, y))) {
      found = shape
      area = size
    }
  }
  return found
}

export interface DrawnLabel {
  key: string
  name: string
  color: string
  count: number
  suggested: number
}

export const labelKey = ({ labelId, name }: Pick<DrawnShape, 'labelId' | 'name'>) => labelId ?? name

/** The labels of an image, the most frequent first. */
export function labelsOf(shapes: readonly DrawnShape[]): DrawnLabel[] {
  const labels = new Map<string, DrawnLabel>()
  for (const shape of shapes) {
    const key = labelKey(shape)
    const label = labels.get(key) ?? { key, name: shape.name || 'No label', color: shape.color, count: 0, suggested: 0 }
    if (shape.isSuggestion) label.suggested++
    else label.count++
    labels.set(key, label)
  }
  return [...labels.values()].sort((a, b) => b.count + b.suggested - (a.count + a.suggested) || a.name.localeCompare(b.name))
}
