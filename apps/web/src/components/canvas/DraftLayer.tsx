import type Konva from 'konva'
import { Fragment, useEffect, useRef } from 'react'
import { Layer, Rect, Shape, Text } from 'react-konva'
import type { Label, Tool } from '@/types/annotations'
import { boxBetween, type Bounds, type Point, type Size } from './geometry'
import { closesPolygon, type CanvasState, type Draft } from './gestures'
import { useObservablePart } from './observable'
import { onScreen, outlineWidth, rgba } from './paint'
import type { CanvasView } from './view'

export type PromptBox = Bounds & { id: string; labelId: string }

interface DraftLayerProps {
  view: CanvasView
  state: CanvasState
  tool: Tool
  image: Size
  color: string
  strokeWidth: number
  fillOpacity: number
  promptBoxes: readonly PromptBox[]
  labels: ReadonlyMap<string, Label>
}

/** What is being drawn, the crosshair, the selection frame and the boxes that prompt a model. */
export function DraftLayer({ view, state, tool, image, color, strokeWidth, fillOpacity, promptBoxes, labels }: DraftLayerProps) {
  const zoom = useObservablePart(view, now => now.zoom)
  const scale = useObservablePart(view, now => now.scale)
  const drawing = useRef<Konva.Shape>(null)
  // Drawn again with every move of the pointer, without React
  useEffect(() => {
    const draw = () => drawing.current?.getLayer()?.batchDraw()
    const stop = [state.draft.subscribe(draw), state.cursor.subscribe(draw)]
    return () => stop.forEach(stop => stop())
  }, [state])
  /** A size on screen in the image's own units, which this layer is drawn in. */
  const px = (size: number) => onScreen(size, zoom) / scale

  return (
    <Layer listening={false}>
      {promptBoxes.map(({ id, labelId, ...box }) => {
        const label = labels.get(labelId)
        const boxColor = label?.color || '#3b82f6'
        return (
          <Fragment key={id}>
            <Rect {...box} stroke={boxColor} strokeWidth={px(2)} dash={[px(10), px(5)]} fill={rgba(boxColor, 0.1)} />
            <Text x={box.x} y={box.y - px(20)} text={`${label?.name || 'No Label'} (Prompt)`} fontSize={px(12)} fill={boxColor} padding={px(4)} />
          </Fragment>
        )
      })}
      <Shape
        ref={drawing}
        listening={false}
        perfectDrawEnabled={false}
        sceneFunc={context => {
          const ctx = context._context as CanvasRenderingContext2D
          ctx.save()
          paintDraft(ctx, { draft: state.draft.get(), cursor: state.cursor.get(), tool, image, color, line: outlineWidth(strokeWidth, zoom) / scale, px, scale, fillOpacity })
          ctx.restore()
        }}
      />
    </Layer>
  )
}

/** Go ahead: a click here closes the shape. The hint beside it is green too. */
const CLOSING_COLOR = '#10b981'

interface DraftLook {
  draft: Draft | null
  cursor: Point | null
  tool: Tool
  image: Size
  color: string
  /** Width of the outline. */
  line: number
  px: (size: number) => number
  scale: number
  fillOpacity: number
}

function paintDraft(ctx: CanvasRenderingContext2D, { draft, cursor, tool, image, color, line, px, scale, fillOpacity }: DraftLook) {
  const path = (points: readonly Point[]) => {
    ctx.beginPath()
    points.forEach(({ x, y }, i) => i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y))
  }
  const stroke = (style: string, width: number, dash: number[]) => {
    ctx.strokeStyle = style
    ctx.lineWidth = width
    ctx.setLineDash(dash)
    ctx.stroke()
  }
  const dot = ({ x, y }: Point, radius: number, fill = color) => {
    ctx.beginPath()
    ctx.arc(x, y, radius, 0, 2 * Math.PI)
    ctx.fillStyle = fill
    ctx.fill()
  }
  const box = ({ x, y, width, height }: Bounds) => {
    ctx.beginPath()
    ctx.rect(x, y, width, height)
  }

  if (tool === 'rectangle' && draft?.kind === 'rectangle') {
    if (cursor) {
      box(boxBetween(draft.start, cursor))
      stroke(color, line, [px(5), px(5)])
    }
    dot(draft.start, px(6))
  }

  if (tool === 'polygon' && draft?.kind === 'polygon') {
    const { points } = draft
    const isClosing = !!cursor && closesPolygon(points, cursor, scale)
    const next = isClosing ? points[0] : cursor
    if (next && points.length >= 2 && fillOpacity > 0) {
      path([...points, next])
      ctx.fillStyle = rgba(color, fillOpacity)
      ctx.fill()
    }
    path(points)
    stroke(color, line, [px(5), px(5)])
    if (next) {
      path([points[points.length - 1], next])
      ctx.globalAlpha = 0.6
      stroke(color, line, [px(3), px(3)])
      ctx.globalAlpha = 1
    }
    points.forEach((point, i) => i === 0 && isClosing ? dot(point, px(8), CLOSING_COLOR) : dot(point, px(5)))
    if (cursor && !isClosing) {
      ctx.globalAlpha = 0.5
      dot(cursor, px(4))
      ctx.globalAlpha = 1
    }
  }

  if ((tool === 'rectangle' || tool === 'polygon') && cursor) {
    ctx.globalAlpha = 0.8
    for (const [from, to] of [[{ x: cursor.x, y: 0 }, { x: cursor.x, y: image.height }], [{ x: 0, y: cursor.y }, { x: image.width, y: cursor.y }]]) {
      path([from, to])
      stroke('white', px(1.5), [px(8), px(4)])
    }
    ctx.globalAlpha = 1
  }

  if (draft?.kind === 'band') {
    box(boxBetween(draft.start, draft.end))
    ctx.fillStyle = 'rgba(59, 130, 246, 0.1)'
    ctx.fill()
    stroke('#3b82f6', px(2), [px(4), px(4)])
  }
}
