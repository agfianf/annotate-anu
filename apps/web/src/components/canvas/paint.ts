import type { Annotation, Label, PolygonAnnotation } from '../../types/annotations'
import { isAtLeast } from '../../lib/suggestions.ts'
import { annotationBounds, type Bounds, type Point, type Size } from './geometry.ts'
import type { View } from './view.ts'

export const FALLBACK_COLOR = '#f97316'

export interface ShapeStyle {
  strokeWidth: number
  /** 0–1, of shapes that are neither selected nor under the pointer. */
  fillOpacity: number
  /** 0–1, of shapes that are selected or under the pointer. */
  activeOpacity: number
  showLabels: boolean
  /** Of suggestions, which are drawn in dashes: those that the model is less sure of than this, in percent, are pale. */
  suggestedFrom?: number
}

export function rgba(hex: string, alpha: number): string {
  const value = parseInt(hex.slice(1, 7), 16)
  return `rgba(${value >> 16 & 255}, ${value >> 8 & 255}, ${value & 255}, ${alpha})`
}

/** A size in screen pixels that shrinks with the image when it is zoomed out, but does not grow when zoomed in. */
export const onScreen = (size: number, zoom: number) => size * Math.min(zoom, 1)

/** Outlines get thinner while zooming in, down to 2 pixels, so that they do not hide what they surround. */
export const outlineWidth = (width: number, zoom: number) => zoom <= 1 ? width : Math.max(width / zoom, 2)

/** Sharper corners than about 45 degrees are cut off; pointed, the short edges of small outlines would become spikes. */
const MITER_LIMIT = 2.6

/** How far a shape's outline can reach beyond its points. */
export const outlineReach = (width: number) => width / 2 * MITER_LIMIT + 1

const LABEL_SIZE = 14
const LABEL_RISE = 20
const LABEL_PADDING = 4
export const LABEL_HEIGHT = LABEL_RISE + LABEL_PADDING

const fontMetrics = new Map<string, number>()

/** Distance from the top of a line of text to its baseline, as Konva places it. */
function baseline(ctx: CanvasRenderingContext2D, size: number): number {
  let value = fontMetrics.get(ctx.font)
  if (value === undefined) {
    const { fontBoundingBoxAscent, fontBoundingBoxDescent } = ctx.measureText('M')
    value = (fontBoundingBoxAscent - fontBoundingBoxDescent) / 2 + size / 2
    fontMetrics.set(ctx.font, value)
  }
  return value
}

const labelFont = (zoom: number) => `normal normal ${onScreen(LABEL_SIZE, zoom)}px Arial`

/** Width of the widest label, which is how far a label can reach to the right of its shape. */
export function widestLabel(ctx: CanvasRenderingContext2D, labels: Iterable<Label>, zoom: number): number {
  ctx.save()
  ctx.font = labelFont(zoom)
  let widest = 0
  for (const { name } of labels) widest = Math.max(widest, ctx.measureText(name).width)
  ctx.restore()
  return widest + 2 * LABEL_PADDING
}

/** Points closer together on screen than this are drawn as one. */
const FINEST_DETAIL = 0.7

/** Add a closed outline to the current path. Coordinates are image pixels times `scale`. */
export function traceShape(ctx: CanvasRenderingContext2D, annotation: Annotation, scale: number, finest = 0) {
  if (annotation.type === 'rectangle') {
    const { x, y, width, height } = annotationBounds(annotation)
    ctx.rect(x * scale, y * scale, width * scale, height * scale)
    return
  }
  const { points } = annotation as PolygonAnnotation
  let lastX = points[0].x * scale, lastY = points[0].y * scale
  ctx.moveTo(lastX, lastY)
  for (let i = 1; i < points.length; i++) {
    const x = points[i].x * scale, y = points[i].y * scale
    if (Math.abs(x - lastX) + Math.abs(y - lastY) < finest) continue
    ctx.lineTo(x, y)
    lastX = x
    lastY = y
  }
  ctx.closePath()
}

const drawable = (annotation: Annotation) =>
  annotation.type === 'rectangle' || (annotation.type === 'polygon' && (annotation as PolygonAnnotation).points.length > 0)

export interface PaintOptions {
  view: View
  pixelRatio: number
  labels: ReadonlyMap<string, Label>
  style: ShapeStyle
  isActive: (annotation: Annotation) => boolean
  /** Labels are left out below this zoom. */
  labelsFrom: number
}

/** Draw annotations in order, each with its label, so that later ones cover earlier ones. */
export function paintShapes(ctx: CanvasRenderingContext2D, annotations: Iterable<Annotation>, options: PaintOptions) {
  const { view: { scale, zoom, x, y }, pixelRatio, labels, style, isActive, labelsFrom } = options
  const withLabels = style.showLabels && zoom >= labelsFrom
  ctx.save()
  ctx.setTransform(pixelRatio, 0, 0, pixelRatio, x * pixelRatio, y * pixelRatio)
  ctx.lineWidth = outlineWidth(style.strokeWidth, zoom)
  ctx.miterLimit = MITER_LIMIT
  ctx.font = labelFont(zoom)
  const textY = onScreen(LABEL_PADDING - LABEL_RISE, zoom) + baseline(ctx, onScreen(LABEL_SIZE, zoom))
  for (const annotation of annotations) {
    if (!drawable(annotation)) continue
    const label = labels.get(annotation.labelId)
    const color = label?.color || FALLBACK_COLOR
    const isPale = style.suggestedFrom !== undefined && !isAtLeast(annotation, style.suggestedFrom) && !isActive(annotation)
    const opacity = isActive(annotation) ? style.activeOpacity : isPale ? 0 : style.fillOpacity
    ctx.beginPath()
    traceShape(ctx, annotation, scale, FINEST_DETAIL / pixelRatio)
    if (opacity > 0) {
      ctx.fillStyle = rgba(color, opacity)
      ctx.fill()
    }
    if (style.suggestedFrom !== undefined) {
      ctx.globalAlpha = isPale ? 0.65 : 1
      strokeDashes(ctx, isPale ? null : 'rgba(255, 255, 255, 0.8)', color)
    } else {
      ctx.strokeStyle = color
      ctx.stroke()
    }
    if (withLabels) {
      const anchor = labelAnchor(annotation)
      ctx.fillStyle = 'white'
      ctx.fillText(label?.name || 'Unknown', anchor.x * scale + onScreen(LABEL_PADDING, zoom), anchor.y * scale + textY)
    }
    ctx.globalAlpha = 1
  }
  ctx.restore()
}

/** Dashes over a line, if there is one, so that they are seen on any picture. */
function strokeDashes(ctx: CanvasRenderingContext2D, line: string | null, dashes: string, more = 0) {
  const width = ctx.lineWidth
  if (line) {
    ctx.lineWidth = width + more
    ctx.strokeStyle = line
    ctx.stroke()
    ctx.lineWidth = width
  }
  ctx.strokeStyle = dashes
  ctx.setLineDash([6, 4])
  ctx.stroke()
  ctx.setLineDash([])
}

/** Draw the suggestions that are being decided on, white on dark so that none of the others looks like them. */
export function paintChosen(ctx: CanvasRenderingContext2D, suggestions: readonly Annotation[], { scale, zoom, x, y }: View, pixelRatio: number, strokeWidth: number) {
  ctx.save()
  ctx.setTransform(pixelRatio, 0, 0, pixelRatio, x * pixelRatio, y * pixelRatio)
  ctx.lineWidth = outlineWidth(strokeWidth, zoom) + 0.5
  ctx.miterLimit = MITER_LIMIT
  ctx.fillStyle = 'rgba(255, 255, 255, 0.18)'
  for (const suggestion of suggestions) {
    if (!drawable(suggestion)) continue
    ctx.beginPath()
    traceShape(ctx, suggestion, scale, FINEST_DETAIL / pixelRatio)
    ctx.fill()
    strokeDashes(ctx, 'rgba(14, 14, 16, 0.6)', '#ffffff', 2.5)
  }
  ctx.restore()
}

/** The point a shape's label stands above. */
export function labelAnchor(annotation: Annotation): Point {
  return annotation.type === 'polygon' ? (annotation as PolygonAnnotation).points[0] : annotationBounds(annotation)
}

/** Darkens everything outside the annotations. Drawn once at the size of the fitted image and reused until something it shows changes. */
export class HighlightMask {
  private readonly canvas = document.createElement('canvas')
  private shown: unknown[] = []

  get(annotations: readonly Annotation[], opacity: number, image: Size, pixelsPerImagePixel: number): HTMLCanvasElement {
    const { canvas } = this
    const inputs = [annotations, opacity, image.width, image.height, pixelsPerImagePixel]
    if (inputs.every((input, i) => input === this.shown[i])) return canvas
    this.shown = inputs
    canvas.width = Math.max(1, Math.round(image.width * pixelsPerImagePixel))
    canvas.height = Math.max(1, Math.round(image.height * pixelsPerImagePixel))
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = `rgba(0, 0, 0, ${opacity})`
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.globalCompositeOperation = 'destination-out'
    ctx.fillStyle = 'black'
    for (const annotation of annotations) {
      if (!drawable(annotation)) continue
      ctx.beginPath()
      traceShape(ctx, annotation, pixelsPerImagePixel)
      ctx.fill()
    }
    return canvas
  }
}

/** Part of the canvas in whole device pixels, so that repainting it leaves no seam. */
export function wholePixels(area: Bounds, pixelRatio: number): Bounds {
  const x = Math.floor(area.x * pixelRatio) / pixelRatio
  const y = Math.floor(area.y * pixelRatio) / pixelRatio
  return {
    x,
    y,
    width: Math.ceil((area.x + area.width) * pixelRatio) / pixelRatio - x,
    height: Math.ceil((area.y + area.height) * pixelRatio) / pixelRatio - y,
  }
}
