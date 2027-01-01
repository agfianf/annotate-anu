import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import Konva from 'konva'
import { Group, Layer, Rect, Shape, Transformer } from 'react-konva'
import type { Annotation, Label } from '@/types/annotations'
import { annotationBounds, boxBetween, clipBox, type Bounds, type Point, type Size } from './geometry'
import { isChosen, withFrame } from './points'
import { selectedPolygons, withDrag, withPoints, type CanvasState } from './gestures'
import { FALLBACK_COLOR, onScreen, paintChosen, paintShapes, type ShapeStyle } from './paint'
import type { CanvasView } from './view'

const LABELS_FROM = 0.3
const HANDLE_SIZE = 12
/** Of points that are chosen. */
const CHOSEN_FILL = '#ffffff'
const CHOSEN_LINE = '#0e0e10'
/** Boxes that can be resized together; with more, the frame around them would need too long to follow. */
const MAX_RESIZED = 300

interface SelectionLayerProps {
  view: CanvasView
  state: CanvasState
  image: Size
  /** Visible selected shapes in drawing order. */
  selected: readonly Annotation[]
  /** Visible suggestions that are being decided on. */
  chosen: readonly Annotation[]
  labels: ReadonlyMap<string, Label>
  style: ShapeStyle
  /** Shows the handles. */
  canEdit: boolean
  /** With several shapes selected, no polygon shows its points. */
  pointsOfOneOnly: boolean
  onUpdate: (annotations: Annotation[]) => void
}

/** A frame is being drawn around points. */
function isPointFrame(state: CanvasState): boolean {
  const draft = state.draft.get()
  return draft?.kind === 'band' && !!draft.points
}

/** The selected shapes with their handles and the chosen suggestions, in front of all others. */
export function SelectionLayer({ view, state, image, selected, chosen, labels, style, canEdit, pointsOfOneOnly, onUpdate }: SelectionLayerProps) {
  const layer = useRef<Konva.Layer>(null)
  const frames = useRef<Konva.Group>(null)
  const transformer = useRef<Konva.Transformer>(null)
  const boxes = useMemo(() => {
    const boxes = canEdit ? selected.filter(a => a.type === 'rectangle') : []
    return boxes.length > MAX_RESIZED ? [] : boxes
  }, [selected, canEdit])
  const color = (selected.length === 1 && labels.get(selected[0].labelId)?.color) || FALLBACK_COLOR

  useLayoutEffect(() => {
    // Back to the stored shape: Konva resizes by scaling, and the result may have been cut off at the edges.
    const nodes = frames.current?.getChildren() ?? []
    nodes.forEach((node, i) => node.setAttrs({ ...annotationBounds(boxes[i]), scaleX: 1, scaleY: 1 }))
    transformer.current?.nodes(nodes)
  }, [boxes])

  useEffect(() => {
    const draw = () => {
      const drag = state.drag.get()
      frames.current?.position(drag?.kind === 'move' ? { x: drag.dx, y: drag.dy } : { x: 0, y: 0 })
      layer.current?.batchDraw()
    }
    // A frame shows what it would choose, and one for whole shapes changes nothing here
    let wasFrame = false
    const drawFrame = () => {
      const isFrame = isPointFrame(state)
      if (isFrame || wasFrame) layer.current?.batchDraw()
      wasFrame = isFrame
    }
    const stop = [state.drag.subscribe(draw), state.edge.subscribe(draw), state.points.subscribe(draw), state.draft.subscribe(drawFrame)]
    return () => stop.forEach(stop => stop())
  }, [state])

  const resized = () => {
    const sizes = new Map<string, Bounds>()
    frames.current?.getChildren().forEach((node, i) => {
      const width = node.width() * node.scaleX(), height = node.height() * node.scaleY()
      // A side pulled past the opposite one turns the box over.
      sizes.set(boxes[i].id, { x: node.x() + Math.min(0, width), y: node.y() + Math.min(0, height), width: Math.abs(width), height: Math.abs(height) })
    })
    return sizes
  }

  return (
    // Only the frame with the handles takes part in finding what the pointer is on, which costs a read of pixels with every move
    <Layer ref={layer} listening={boxes.length > 0}>
      {chosen.length > 0 && (
        <Shape
          listening={false}
          perfectDrawEnabled={false}
          sceneFunc={(context, shape) => paintChosen(context._context as CanvasRenderingContext2D, chosen, view.get(), shape.getLayer()!.getCanvas().getPixelRatio(), style.strokeWidth)}
        />
      )}
      <Shape
        listening={false}
        perfectDrawEnabled={false}
        sceneFunc={(context, shape) => {
          if (selected.length === 0) return
          const ctx = context._context as CanvasRenderingContext2D
          const pixelRatio = shape.getLayer()!.getCanvas().getPixelRatio()
          const drag = state.drag.get()
          const now = view.get()
          const moved = drag?.kind === 'move' ? { ...now, x: now.x + drag.dx * now.scale, y: now.y + drag.dy * now.scale } : now
          const shapes = selected.map(a => withDrag(a, drag))
          paintShapes(ctx, shapes, { view: moved, pixelRatio, labels, style, isActive: () => true, labelsFrom: drag?.kind === 'move' ? Infinity : LABELS_FROM })
          if (drag?.kind === 'move' || !canEdit) return
          ctx.save()
          ctx.setTransform(pixelRatio, 0, 0, pixelRatio, now.x * pixelRatio, now.y * pixelRatio)
          ctx.strokeStyle = 'white'
          ctx.lineWidth = onScreen(2, now.zoom)
          const radius = onScreen(6, now.zoom)
          const polygons = selectedPolygons(withPoints(shapes, pointsOfOneOnly))
          const draft = state.draft.get()
          const choice = draft?.kind === 'band' && draft.points ? withFrame(state.points.get(), polygons, boxBetween(draft.start, draft.end), draft.points === 'takeOut') : state.points.get()
          const dot = ({ x, y }: Point, radius: number) => {
            ctx.beginPath()
            ctx.arc(x * now.scale, y * now.scale, radius, 0, 2 * Math.PI)
            ctx.fill()
            ctx.stroke()
          }
          for (const polygon of polygons) {
            ctx.fillStyle = labels.get(polygon.labelId)?.color || FALLBACK_COLOR
            polygon.points.forEach((point, i) => { if (!isChosen(choice, polygon, i)) dot(point, radius) })
          }
          if (choice.size > 0) {
            // In front, larger and the other way round, so that they stand out from any colour of a label
            ctx.fillStyle = CHOSEN_FILL
            ctx.strokeStyle = CHOSEN_LINE
            ctx.lineWidth = onScreen(3, now.zoom)
            for (const polygon of polygons) polygon.points.forEach((point, i) => { if (isChosen(choice, polygon, i)) dot(point, onScreen(7, now.zoom)) })
            ctx.lineWidth = onScreen(2, now.zoom)
          }
          const edge = state.edge.get()
          if (edge && !drag && selected.includes(edge.polygon)) {
            // The other way round, because this point does not exist yet
            ctx.fillStyle = 'white'
            ctx.strokeStyle = labels.get(edge.polygon.labelId)?.color || FALLBACK_COLOR
            ctx.beginPath()
            ctx.arc(edge.point.x * now.scale, edge.point.y * now.scale, onScreen(5, now.zoom), 0, 2 * Math.PI)
            ctx.fill()
            ctx.stroke()
          }
          ctx.restore()
        }}
      />
      <Group ref={frames}>
        {boxes.map(annotation => <Rect key={annotation.id} {...annotationBounds(annotation)} listening={false} />)}
      </Group>
      {boxes.length > 0 && (
        <Transformer
          ref={transformer}
          rotateEnabled={false}
          keepRatio={false}
          ignoreStroke
          anchorSize={HANDLE_SIZE}
          anchorCornerRadius={HANDLE_SIZE / 2}
          anchorFill={color}
          anchorStroke="white"
          anchorStrokeWidth={2}
          borderStroke={color}
          borderStrokeWidth={1.5}
          onTransform={() => state.drag.set({ kind: 'resize', boxes: resized() })}
          onTransformEnd={() => {
            const sizes = resized()
            onUpdate(boxes.map(a => ({ ...a, ...clipBox(sizes.get(a.id)!, image) })))
            state.drag.set(null)
          }}
        />
      )}
    </Layer>
  )
}
