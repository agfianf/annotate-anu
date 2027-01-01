import { useLayoutEffect, useRef } from 'react'
import type { Annotation, Label, Tool } from '@/types/annotations'
import { AnnotationTooltip } from './AnnotationTooltip'
import { annotationBounds, type Size } from './geometry'
import { closesPolygon, sizeOfDraft, withDrag, type CanvasState } from './gestures'
import { useObservable, useObservablePart } from './observable'
import { countChosen, NO_POINTS } from './points'
import { FALLBACK_COLOR } from './paint'
import type { Hover } from './useHover'
import type { CanvasView } from './view'
import { getTextColorForBackground } from '@/lib/colors'
import { plural } from '@/lib/plural'
import { percentOf } from '@/lib/suggestions'

const chip = 'absolute px-1.5 py-0.5 rounded-xs text-[11px] font-mono pointer-events-none leading-tight whitespace-nowrap'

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

interface SuggestionButtonsProps {
  chosen: readonly Annotation[]
  labels: ReadonlyMap<string, Label>
  view: CanvasView
  /** Missing when nothing can be decided. */
  onAccept?: () => void
  onReject?: () => void
}

const Key = ({ name, className }: { name: string; className: string }) => <kbd className={`grid h-4 min-w-4 px-0.5 place-items-center rounded-xs font-sans text-[10px] font-semibold leading-3 ${className}`}>{name}</kbd>
const decideButton = 'flex h-7 items-center gap-1.5 rounded-xs px-2 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-white'
/** Pixels between the buttons and the shape or the edge of the canvas. */
const GAP = 10
const EDGE = 6

/** What the chosen suggestion says, with the buttons that decide on it, above it wherever it goes. */
export function SuggestionButtons({ chosen, labels, view, onAccept, onReject }: SuggestionButtonsProps) {
  const { x, y, scale } = useObservable(view)
  const element = useRef<HTMLDivElement>(null)
  const boxes = chosen.map(annotationBounds)
  const left = Math.min(...boxes.map(b => b.x)), right = Math.max(...boxes.map(b => b.x + b.width))
  const top = Math.min(...boxes.map(b => b.y)), bottom = Math.max(...boxes.map(b => b.y + b.height))
  useLayoutEffect(() => {
    const { style, offsetWidth, offsetHeight } = element.current!
    const { width, height } = view.canvas
    const above = y + top * scale - offsetHeight - GAP
    const place = above >= EDGE ? above : y + bottom * scale + GAP
    style.left = `${Math.round(Math.max(EDGE, Math.min(width - offsetWidth - EDGE, x + (left + right) / 2 * scale - offsetWidth / 2)))}px`
    style.top = `${Math.round(Math.max(EDGE, Math.min(height - offsetHeight - EDGE, place)))}px`
  })
  const label = labels.get(chosen[0].labelId)
  const percent = percentOf(chosen[0])
  return (
    <div ref={element} role="group" aria-label="Decide on this suggestion" className="absolute flex h-9 items-center rounded-xs bg-[#0e0e10] pl-2.5 pr-1 text-xs font-medium text-white shadow-lg shadow-black/35">
      <span className="flex items-center gap-1.5 whitespace-nowrap pr-3">
        {chosen.length === 1 && <span className="h-2 w-2 shrink-0 rounded-xs" style={{ backgroundColor: label?.color || FALLBACK_COLOR }} />}
        {chosen.length === 1 ? <><span className="max-w-40 truncate">{label?.name || 'Unknown'}</span>{percent !== null && `${percent}%`}</> : `${chosen.length} suggestions`}
      </span>
      {onAccept && <button type="button" onClick={onAccept} className={`${decideButton} bg-[#ffffff] text-[#0e0e10] hover:bg-[#e5e7eb]`}>Accept<Key name="A" className="bg-[#e5e7eb] text-[#364153]" /></button>}
      {onReject && <button type="button" onClick={onReject} className={`${decideButton} ml-0.5 hover:bg-[#2a2a30]`}>Reject<Key name="X" className="bg-[#3a3a41] text-[#d3d3d9]" /></button>}
    </div>
  )
}

/** Image position under the pointer while drawing. */
export function CursorCoordinates({ view, state }: { view: CanvasView; state: CanvasState }) {
  const element = useRef<HTMLDivElement>(null)
  // Written straight to the element, because it changes with every move of the pointer
  useLayoutEffect(() => {
    const place = () => {
      const { style } = element.current!
      const cursor = state.cursor.get()
      style.display = cursor ? '' : 'none'
      if (!cursor) return
      const { x, y, scale } = view.get()
      style.transform = `translate(${x + cursor.x * scale + 8}px, ${y + cursor.y * scale - 20}px)`
      element.current!.textContent = `x=${Math.round(cursor.x)}, y=${Math.round(cursor.y)}`
    }
    place()
    const stop = [view.subscribe(place), state.cursor.subscribe(place)]
    return () => stop.forEach(stop => stop())
  }, [view, state])
  return <div ref={element} className={`${chip} left-0 top-0 bg-gray-800/95 text-white`} />
}

export function DrawingHint({ tool, view, state }: { tool: Tool; view: CanvasView; state: CanvasState }) {
  const draft = useObservable(state.draft)
  const closing = useObservablePart(state.cursor, cursor => draft?.kind === 'polygon' && !!cursor && closesPolygon(draft.points, cursor, view.get().scale))
  if (!draft || draft.kind !== tool) return null
  return (
    <div role="status" className="absolute bottom-3 left-1/2 -translate-x-1/2 w-max max-w-[calc(100%-24rem)] min-w-48 bg-[#0e0e10] text-white px-4 py-2 rounded-xs shadow-lg text-sm text-center pointer-events-none flex flex-col items-center gap-0.5">
      <DraftSize state={state} />
      {draft.kind === 'rectangle' ? 'Click or release at the opposite corner. Escape cancels.'
        : closing ? <span className="text-green-400 font-semibold">Click to close polygon</span>
          : 'Double-click or Enter finishes, Backspace removes the last point, Escape cancels.'}
    </div>
  )
}

/** What Ctrl is for while it is held beside a selected polygon, and then what can be done with the points that were chosen. */
export function PointsBar({ state, onRemove }: { state: CanvasState; onRemove: () => void }) {
  const count = useObservablePart(state.points, countChosen)
  const isHeld = useObservable(state.pointKey)
  const isDragging = useObservablePart(state.drag, drag => drag !== null)
  if ((count === 0 && !isHeld) || isDragging) return null
  return (
    <div role="group" aria-label="Chosen points" className={`absolute bottom-3 left-1/2 flex min-h-9 w-max max-w-[calc(100%-24rem)] min-w-48 -translate-x-1/2 items-center rounded-xs bg-[#0e0e10] pl-3 text-xs font-medium text-white shadow-lg shadow-black/35 ${count > 0 ? 'pr-1' : 'pointer-events-none pr-3'}`}>
      <span role="status" className="py-1.5 pr-3">{count > 0 ? <>{plural(count, 'point')}<span className="font-normal text-[#d3d3d9]"> · drag one to move {count === 1 ? 'it' : 'them all'}</span></> : 'Drag around points to choose them, or click one'}</span>
      {count > 0 && <button type="button" onClick={onRemove} className={`${decideButton} bg-[#ffffff] text-[#0e0e10] hover:bg-[#e5e7eb]`}>Remove<Key name="Del" className="bg-[#e5e7eb] text-[#364153]" /></button>}
      {count > 0 && <button type="button" onClick={() => state.points.set(NO_POINTS)} className={`${decideButton} ml-0.5 hover:bg-[#2a2a30]`}>Let go<Key name="Esc" className="bg-[#3a3a41] text-[#d3d3d9]" /></button>}
    </div>
  )
}

function DraftSize({ state }: { state: CanvasState }) {
  const element = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const show = () => { element.current!.textContent = sizeOfDraft(state.draft.get(), state.cursor.get()) }
    show()
    const stop = [state.draft.subscribe(show), state.cursor.subscribe(show)]
    return () => stop.forEach(stop => stop())
  }, [state])
  // Not read out with every move
  return <span ref={element} aria-hidden="true" className="font-mono text-xs tabular-nums text-gray-300 empty:hidden" />
}

interface HoverTooltipProps {
  hover: Hover
  find: (id: string) => Annotation | undefined
  labels: ReadonlyMap<string, Label>
  image: Size
  view: CanvasView
}

export function HoverTooltip({ hover, find, ...rest }: HoverTooltipProps) {
  const id = useObservable(hover.shown)
  const annotation = id === null ? undefined : find(id)
  return annotation ? <PlacedTooltip key={annotation.id} {...{ hover, annotation, ...rest }} /> : null
}

function PlacedTooltip({ hover, annotation, labels, image, view }: Omit<HoverTooltipProps, 'find'> & { annotation: Annotation }) {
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
