import { useMemo } from 'react'
import { Layer, Shape } from 'react-konva'
import type { ShownOverlaps } from '@/hooks/useOverlaps'
import type { Overlap } from '@/lib/overlaps'
import type { Annotation, Label, PolygonAnnotation } from '@/types/annotations'
import { annotationBounds, distance, pointsBounds, type Point } from './geometry'
import { useObservablePart } from './observable'
import { FALLBACK_COLOR, traceShape } from './paint'
import type { CanvasView } from './view'

const DARK = '#0e0e10'
const LIGHT = '#ffffff'
/** A shared area that is smaller than this on screen gets a ring around it, so that it is found. */
const SMALL = 14

/** Light and dark stripes, which are seen on any picture and are no label's colour. */
function stripes(density: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  const size = Math.round(8 * density)
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = LIGHT
  ctx.fillRect(0, 0, size, size)
  ctx.strokeStyle = DARK
  ctx.lineWidth = size / 2 / Math.SQRT2
  ctx.beginPath()
  for (const shift of [-size, 0, size]) {
    ctx.moveTo(shift - size / 2, size * 1.5)
    ctx.lineTo(shift + size * 1.5, -size / 2)
  }
  ctx.stroke()
  return canvas
}

const middle = (points: readonly Point[]): Point => {
  const { x, y, width, height } = pointsBounds(points)
  return { x: x + width / 2, y: y + height / 2 }
}

/** Where the letter of a shape stands: at the corner that is farthest from what it shares. */
function letterPlace(annotation: Annotation, pair: Overlap): Point {
  const shared = middle(pair.shared.length > 0 ? pair.shared.flat() : pair.contacts)
  const { x, y, width, height } = annotationBounds(annotation)
  const corners = annotation.type === 'polygon' ? (annotation as PolygonAnnotation).points : [{ x, y }, { x: x + width, y }, { x: x + width, y: y + height }, { x, y: y + height }]
  return corners.reduce((best, p) => distance(p, shared) > distance(best, shared) ? p : best)
}

interface OverlapLayerProps {
  view: CanvasView
  labels: ReadonlyMap<string, Label>
  overlaps: ShownOverlaps
}

/** Marks what shapes share, and the two that are being looked at with their letters. */
export function OverlapLayer({ view, labels, overlaps: { pairs, pair, outlines, isForAll } }: OverlapLayerProps) {
  const scale = useObservablePart(view, now => now.scale)
  const pattern = useMemo(() => stripes(window.devicePixelRatio || 1), [])

  return (
    <Layer listening={false}>
      <Shape
        perfectDrawEnabled={false}
        sceneFunc={context => {
          const ctx = context._context as CanvasRenderingContext2D
          const px = (size: number) => size / scale
          const fill = ctx.createPattern(pattern, 'repeat')!
          fill.setTransform(new DOMMatrix().scale(px(1) / (window.devicePixelRatio || 1)))
          const trace = (points: readonly Point[]) => {
            points.forEach(({ x, y }, i) => i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y))
            ctx.closePath()
          }
          const stroke = (color: string, width: number, dash: number[] = []) => {
            ctx.setLineDash(dash.map(px))
            ctx.lineWidth = px(width)
            ctx.strokeStyle = color
            ctx.stroke()
          }
          const ring = ({ x, y }: Point, radius: number) => {
            ctx.beginPath()
            ctx.arc(x, y, px(radius), 0, 2 * Math.PI)
            stroke(DARK, 4)
            stroke(LIGHT, 2)
          }
          ctx.save()
          ctx.lineJoin = 'round'
          if (pair && !isForAll) {
            for (const shape of [pair.larger, pair.smaller]) {
              ctx.beginPath()
              traceShape(ctx, shape, 1)
              stroke(LIGHT, 5)
              stroke(labels.get(shape.labelId)?.color || FALLBACK_COLOR, 2.5)
            }
          }
          for (const each of pairs) {
            ctx.globalAlpha = isForAll || each === pair ? 1 : 0.55
            if (each.shared.length > 0) {
              ctx.beginPath()
              each.shared.forEach(trace)
              ctx.fillStyle = fill
              ctx.fill()
              stroke(DARK, 2.5)
              stroke(LIGHT, 1)
              const { width, height } = pointsBounds(each.shared.flat())
              if (Math.max(width, height) * scale < SMALL) ring(middle(each.shared.flat()), SMALL)
            }
            // First all dark, then all light, so that many of them in a row are one line
            for (const [color, radius] of [[DARK, 5.5], [LIGHT, 3.5]] as const) {
              ctx.fillStyle = color
              for (const { x, y } of each.contacts) {
                ctx.beginPath()
                ctx.arc(x, y, px(radius), 0, 2 * Math.PI)
                ctx.fill()
              }
            }
          }
          ctx.globalAlpha = 1
          if (outlines) {
            ctx.beginPath()
            outlines.forEach(trace)
            ctx.fillStyle = 'rgba(59, 130, 246, 0.35)'
            ctx.fill()
            stroke(LIGHT, 5)
            stroke('#2563eb', 3)
          }
          if (pair && !isForAll) {
            ctx.font = `600 ${px(12)}px Inter, sans-serif`
            ctx.textAlign = 'center'
            ctx.textBaseline = 'middle'
            for (const [letter, shape] of [['A', pair.larger], ['B', pair.smaller]] as const) {
              const { x, y } = letterPlace(shape, pair)
              ctx.fillStyle = DARK
              ctx.fillRect(x - px(9), y - px(9), px(18), px(18))
              ctx.fillStyle = LIGHT
              ctx.fillText(letter, x, y + px(1))
            }
          }
          ctx.restore()
        }}
      />
    </Layer>
  )
}
