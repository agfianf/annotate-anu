import type { Annotation, Label, Tool } from '@/types/annotations'
import { AnnotationTooltip } from './AnnotationTooltip'
import { annotationBounds, type Size } from './geometry'
import { closesPolygon, withDrag, type CanvasState } from './gestures'
import { useObservable } from './observable'
import { FALLBACK_COLOR } from './paint'
import type { Hover } from './useHover'
import type { CanvasView } from './view'
import { getTextColorForBackground } from '@/lib/colors'

const chip = 'absolute px-1.5 py-0.5 rounded text-[11px] font-mono pointer-events-none leading-tight whitespace-nowrap'

/** Corner coordinates of the only selected shape. */
export function CornerCoordinates({ annotation, label, view, state }: { annotation: Annotation; label: Label | undefined; view: CanvasView; state: CanvasState }) {
  const { x, y, scale } = useObservable(view)
  const drag = useObservable(state.drag)
  if (drag?.kind === 'move' || annotation.type === 'point') return null
  const box = annotationBounds(withDrag(annotation, drag))
  const left = Math.round(box.x), top = Math.round(box.y)
  const right = Math.round(box.x + box.width), bottom = Math.round(box.y + box.height)
  const backgroundColor = label?.color || FALLBACK_COLOR
  const color = getTextColorForBackground(backgroundColor)
  return (
    <>
      <div className={chip} style={{ backgroundColor, color, left: x + left * scale - 20, top: y + top * scale - 30 }}>x1={left}, y1={top}</div>
      <div className={chip} style={{ backgroundColor, color, left: x + right * scale + 2, top: y + bottom * scale + 10 }}>x2={right}, y2={bottom}</div>
    </>
  )
}

/** Image position under the pointer while drawing. */
export function CursorCoordinates({ view, state }: { view: CanvasView; state: CanvasState }) {
  const { x, y, scale } = useObservable(view)
  const cursor = useObservable(state.cursor)
  if (!cursor) return null
  return (
    <div className={`${chip} bg-gray-800/95 text-white`} style={{ left: x + cursor.x * scale + 8, top: y + cursor.y * scale - 20 }}>
      x={Math.round(cursor.x)}, y={Math.round(cursor.y)}
    </div>
  )
}

export function DrawingHint({ tool, view, state }: { tool: Tool; view: CanvasView; state: CanvasState }) {
  const draft = useObservable(state.draft)
  const cursor = useObservable(state.cursor)
  if (!draft || draft.kind !== tool) return null
  const closing = draft.kind === 'polygon' && cursor && closesPolygon(draft.points, cursor, view.get().scale)
  return (
    <div role="status" className="absolute bottom-4 left-1/2 -translate-x-1/2 bg-gray-800 text-white px-4 py-2 rounded shadow-lg text-sm pointer-events-none whitespace-nowrap">
      {draft.kind === 'rectangle' ? 'Click or release at the opposite corner • Escape to cancel'
        : closing ? <span className="text-green-400 font-semibold">Click to close polygon</span>
          : 'Click to add points • Double-click or Enter to finish • Backspace removes the last • Escape to cancel'}
    </div>
  )
}

interface HoverTooltipProps {
  hover: Hover
  annotations: readonly Annotation[]
  labels: ReadonlyMap<string, Label>
  image: Size
  view: CanvasView
}

export function HoverTooltip({ hover, annotations, ...rest }: HoverTooltipProps) {
  const id = useObservable(hover.shown)
  const annotation = id === null ? undefined : annotations.find(a => a.id === id)
  return annotation ? <PlacedTooltip key={annotation.id} {...{ hover, annotation, ...rest }} /> : null
}

function PlacedTooltip({ hover, annotation, labels, image, view }: Omit<HoverTooltipProps, 'annotations'> & { annotation: Annotation }) {
  // The view does not change while a tooltip is open
  const box = view.toCanvas(annotationBounds(annotation))
  return (
    <AnnotationTooltip
      annotation={annotation}
      label={labels.get(annotation.labelId)}
      box={{ ...box, x: box.x + view.origin.x, y: box.y + view.origin.y }}
      image={image}
      onPointerEnter={() => hover.tooltip(true)}
      onPointerLeave={() => hover.tooltip(false)}
    />
  )
}
