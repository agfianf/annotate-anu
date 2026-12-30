import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import type Konva from 'konva'
import { Layer, Shape } from 'react-konva'
import type { Label } from '@/types/annotations'
import type { ShownAnnotations } from './hit-test'
import type { Observable } from './observable'
import type { ShapeStyle } from './paint'
import { ShapeBitmap } from './shape-bitmap'
import type { CanvasView } from './view'

interface ShapesLayerProps {
  view: CanvasView
  shapes: ShownAnnotations
  labels: ReadonlyMap<string, Label>
  style: ShapeStyle
  hovered: Observable<string | null>
}

/** All shapes that are neither selected nor chosen: what models suggest, and the annotations in front of it. */
export const ShapesLayer = ({ suggested, suggestedStyle, ...annotations }: ShapesLayerProps & { suggested: ShownAnnotations; suggestedStyle: ShapeStyle }) => (
  <Layer listening={false}>
    {!suggested.isEmpty && <ShapesPicture {...annotations} shapes={suggested} style={suggestedStyle} />}
    <ShapesPicture {...annotations} />
  </Layer>
)

/** Many shapes drawn as one picture. Which of them the pointer is on is worked out from `shapes`, not by Konva. */
function ShapesPicture({ view, shapes, labels, style, hovered }: ShapesLayerProps) {
  const node = useRef<Konva.Shape>(null)
  const bitmap = useMemo(() => new ShapeBitmap(), [])

  useLayoutEffect(() => {
    bitmap.setContents({ shapes, labels, style })
    const showHovered = () => {
      const id = hovered.get()
      bitmap.setHovered(id === null ? null : shapes.get(id) ?? null)
      node.current?.getLayer()?.batchDraw()
    }
    showHovered()
    return hovered.subscribe(showHovered)
  }, [bitmap, shapes, labels, style, hovered])

  // The picture is sharpened once a zoom has ended.
  useEffect(() => view.moving.subscribe(() => { if (!view.moving.get()) node.current?.getLayer()?.batchDraw() }), [view])

  return (
    <Shape
      ref={node}
      listening={false}
      perfectDrawEnabled={false}
      sceneFunc={(context, shape) => {
        bitmap.draw(context._context as CanvasRenderingContext2D, view.get(), view.canvas, shape.getLayer()!.getCanvas().getPixelRatio(), view.moving.get())
      }}
    />
  )
}
