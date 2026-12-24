import { Fragment } from 'react'
import { Circle, Layer, Line, Rect, Text } from 'react-konva'
import type { Label, Tool } from '@/types/annotations'
import { boxBetween, type Bounds, type Point, type Size } from './geometry'
import { closesPolygon, type CanvasState } from './gestures'
import { useObservable } from './observable'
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

const flat = (points: readonly Point[]) => points.flatMap(p => [p.x, p.y])

/** What is being drawn, the crosshair, the selection frame and the boxes that prompt a model. */
export function DraftLayer({ view, state, tool, image, color, strokeWidth, fillOpacity, promptBoxes, labels }: DraftLayerProps) {
  const { scale, zoom } = useObservable(view)
  const draft = useObservable(state.draft)
  const cursor = useObservable(state.cursor)
  /** A size on screen in the image's own units, which this layer is drawn in. */
  const px = (size: number) => onScreen(size, zoom) / scale
  const line = outlineWidth(strokeWidth, zoom) / scale
  const drawing = tool === 'rectangle' || tool === 'polygon'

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

      {tool === 'rectangle' && draft?.kind === 'rectangle' && (
        <>
          {cursor && <Rect {...boxBetween(draft.start, cursor)} stroke={color} strokeWidth={line} dash={[px(5), px(5)]} />}
          <Circle {...draft.start} radius={px(6)} fill={color} />
        </>
      )}

      {tool === 'polygon' && draft?.kind === 'polygon' && (
        <PolygonDraft points={draft.points} cursor={cursor} closing={!!cursor && closesPolygon(draft.points, cursor, scale)} {...{ color, line, px, fillOpacity }} />
      )}

      {drawing && cursor && (
        <>
          <Line points={[cursor.x, 0, cursor.x, image.height]} stroke="white" strokeWidth={px(1.5)} dash={[px(8), px(4)]} opacity={0.8} />
          <Line points={[0, cursor.y, image.width, cursor.y]} stroke="white" strokeWidth={px(1.5)} dash={[px(8), px(4)]} opacity={0.8} />
        </>
      )}

      {draft?.kind === 'band' && (
        <Rect {...boxBetween(draft.start, draft.end)} stroke="#3b82f6" strokeWidth={px(2)} dash={[px(4), px(4)]} fill="rgba(59, 130, 246, 0.1)" />
      )}
    </Layer>
  )
}

interface PolygonDraftProps {
  points: readonly Point[]
  cursor: Point | null
  /** The next click closes the outline. */
  closing: boolean
  color: string
  line: number
  px: (size: number) => number
  fillOpacity: number
}

/** Go ahead: a click here closes the shape. The hint beside it is green too. */
const CLOSING_COLOR = '#10b981'

function PolygonDraft({ points, cursor, closing, color, line, px, fillOpacity }: PolygonDraftProps) {
  const next = closing ? points[0] : cursor
  return (
    <>
      {next && points.length >= 2 && fillOpacity > 0 && <Line points={flat([...points, next])} fill={rgba(color, fillOpacity)} closed />}
      <Line points={flat(points)} stroke={color} strokeWidth={line} dash={[px(5), px(5)]} />
      {next && <Line points={flat([points[points.length - 1], next])} stroke={color} strokeWidth={line} dash={[px(3), px(3)]} opacity={0.6} />}
      {points.map((point, i) => i === 0 && closing
        ? <Circle key={i} {...point} radius={px(8)} fill={CLOSING_COLOR} />
        : <Circle key={i} {...point} radius={px(5)} fill={color} />)}
      {cursor && !closing && <Circle {...cursor} radius={px(4)} fill={color} opacity={0.5} />}
    </>
  )
}
