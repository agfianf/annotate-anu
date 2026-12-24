import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import type Konva from 'konva'
import { Layer, Shape } from 'react-konva'
import type { Label } from '@/types/annotations'
import type { AnnotationIndex } from './hit-test'
import type { Observable } from './observable'
import type { ShapeStyle } from './paint'
import { ShapeBitmap } from './shape-bitmap'
import type { CanvasView } from './view'

interface ShapesLayerProps {
  view: CanvasView
  index: AnnotationIndex
  labels: ReadonlyMap<string, Label>
  style: ShapeStyle
  hovered: Observable<string | null>
}

/** All shapes that are not selected, drawn as one picture. Which of them the pointer is on is worked out from `index`, not by Konva. */
export function ShapesLayer({ view, index, labels, style, hovered }: ShapesLayerProps) {
  const layer = useRef<Konva.Layer>(null)
  const bitmap = useMemo(() => new ShapeBitmap(), [])

  useLayoutEffect(() => {
    bitmap.setContents({ index, labels, style })
    const showHovered = () => {
      const id = hovered.get()
      bitmap.setHovered(id === null ? null : index.annotations.find(a => a.id === id) ?? null)
      layer.current?.batchDraw()
    }
    showHovered()
    return hovered.subscribe(showHovered)
  }, [bitmap, index, labels, style, hovered])

  // The picture is sharpened once a zoom has ended.
  useEffect(() => view.moving.subscribe(() => { if (!view.moving.get()) layer.current?.batchDraw() }), [view])

  return (
    <Layer ref={layer} listening={false}>
      <Shape
        listening={false}
        perfectDrawEnabled={false}
        sceneFunc={(context, shape) => {
          bitmap.draw(context._context as CanvasRenderingContext2D, view.get(), view.canvas, shape.getLayer()!.getCanvas().getPixelRatio(), view.moving.get())
        }}
      />
    </Layer>
  )
}
