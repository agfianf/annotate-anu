import type Konva from 'konva'
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import toast from 'react-hot-toast'
import { Image as KonvaImage, Layer, Rect, Shape, Stage } from 'react-konva'
import { AlertTriangle, Loader2 } from '@/components/ui/icons'
import type { CanvasImage } from '@/hooks/useCanvasImage'
import type { ShownOverlaps } from '@/hooks/useOverlaps'
import type { ImageStatus } from '@/lib/image-cache'
import type { Annotation, AttributeValue, Label, Tool } from '@/types/annotations'
import { AnnotationContextMenu } from './canvas/AnnotationContextMenu'
import { CornerCoordinates, CursorCoordinates, DrawingHint, HoverTooltip, PointsBar, SuggestionButtons } from './canvas/CanvasOverlays'
import { DraftLayer, type PromptBox } from './canvas/DraftLayer'
import type { Point, Size } from './canvas/geometry'
import { CanvasState, selectedPolygons, withPoints, type Copy, type MagicPart, type NewShape } from './canvas/gestures'
import { AnnotationIndex } from './canvas/hit-test'
import { useObservablePart } from './canvas/observable'
import { FALLBACK_COLOR, HighlightMask, onScreen, type ShapeStyle } from './canvas/paint'
import { SelectionLayer } from './canvas/SelectionLayer'
import { ShapesLayer } from './canvas/ShapesLayer'
import { CanvasPointer } from './canvas/pointer'
import { OverlapLayer } from './canvas/OverlapLayer'
import { NO_POINTS, stillChosen } from './canvas/points'
import { removePoints, useCanvasKeys } from './canvas/useCanvasKeys'
import { useHover } from './canvas/useHover'
import type { CanvasView } from './canvas/view'
import { ZoomControls } from './canvas/ZoomControls'
import { DIM_LEVEL_MAP, type AppearanceSettings } from '@/lib/appearance'
import { plural } from '@/lib/plural'

interface CanvasProps {
  /** Zoom and pan. Owned by the page, which has buttons and keys for them. */
  view: CanvasView
  imageId: string
  image: CanvasImage | undefined
  /** Stands in for the image until that has arrived. */
  preview: CanvasImage | undefined
  imageStatus: ImageStatus
  onRetryImage: () => void
  /** Known before the image itself has arrived. */
  imageSize: Size
  tool: Tool
  annotations: Annotation[]
  labels: Label[]
  selectedLabelId: string | null
  selectedIds: string[]
  /** What models found on the image and nobody decided on yet. */
  suggestions: readonly Annotation[]
  chosenIds: readonly string[]
  /** Suggestions that a model is less sure of than this are pale. */
  percent: number
  isDeciding: boolean
  onChoose: (ids: string[]) => void
  onAccept: () => void
  onReject: () => void
  promptBoxes: readonly PromptBox[]
  appearance: AppearanceSettings
  /** Shapes that overlap, while somebody looks for them. */
  overlaps?: ShownOverlaps
  saveError: boolean
  /** Shapes can be looked at and selected, nothing more. */
  isReadOnly: boolean
  /** With several shapes selected, no polygon shows its points: a set selects its matches, and they have to stay visible. */
  pointsOfOneOnly: boolean
  /** What the left and right arrow key do, when they are not to move the selected shapes. */
  onStep?: (by: number) => void
  onSelect: (ids: string[]) => void
  onAdd: (shape: NewShape) => void
  onAddCopies: (copies: Copy[]) => number
  onUpdate: (annotations: Annotation[]) => void
  onMagicClick: (point: Point, part: MagicPart) => void
  onDelete: (id: string) => void
  onLabelChange: (id: string, labelId: string) => void
  onAttributesChange: (id: string, attributes: Record<string, AttributeValue>) => void
}

const DIM_FOR_OVERLAPS = 0.5

const tooSmall = () => { toast.error('Rectangle too small (minimum 5x5 pixels)') }

const Canvas = memo(function Canvas({
  view, imageId, image, preview, imageStatus, onRetryImage, imageSize, tool, annotations, labels, selectedLabelId, selectedIds, promptBoxes, appearance, overlaps, saveError, isReadOnly, pointsOfOneOnly, onStep,
  suggestions, chosenIds, percent, isDeciding, onChoose, onAccept, onReject,
  onSelect, onAdd, onAddCopies, onUpdate, onMagicClick, onDelete, onLabelChange, onAttributesChange,
}: CanvasProps) {
  const container = useRef<HTMLDivElement>(null)
  const stage = useRef<Konva.Stage>(null)
  const [size, setSize] = useState<Size>({ width: 0, height: 0 })
  const [state] = useState(() => new CanvasState())
  const [menu, setMenu] = useState<{ id: string; position: Point } | null>(null)

  const { showPolygons, showRectangles, showLabels, highlightMode, dimLevel } = appearance
  const labelsById = useMemo(() => new Map(labels.map(label => [label.id, label])), [labels])
  const style = useMemo<ShapeStyle>(() => ({
    strokeWidth: Math.max(1, appearance.strokeWidth),
    fillOpacity: appearance.fillOpacity / 100,
    activeOpacity: appearance.selectedOpacity / 100,
    showLabels,
  }), [appearance.strokeWidth, appearance.fillOpacity, appearance.selectedOpacity, showLabels])

  const suggestedStyle = useMemo<ShapeStyle>(() => ({ ...style, suggestedFrom: percent }), [style, percent])

  // Shapes the user has not hidden, by themselves or as a kind
  const isShown = useCallback(
    (a: Annotation) => a.isVisible !== false && (a.type === 'rectangle' ? showRectangles : a.type === 'polygon' && showPolygons),
    [showRectangles, showPolygons],
  )
  const shown = useMemo(() => annotations.filter(isShown), [annotations, isShown])
  // The surest on top
  const shownSuggestions = useMemo(
    () => suggestions.filter(a => isShown(a) && labelsById.has(a.labelId)).sort((a, b) => (a.confidence ?? 0) - (b.confidence ?? 0)),
    [suggestions, isShown, labelsById],
  )
  // Where everything is does not change with the selection, which only leaves something out
  const suggestionIndex = useMemo(() => new AnnotationIndex(shownSuggestions), [shownSuggestions])
  const chosen = useMemo(() => suggestionIndex.pick(chosenIds), [suggestionIndex, chosenIds])
  const suggested = useMemo(() => suggestionIndex.without(chosen), [suggestionIndex, chosen])
  const inLight = useMemo(() => shownSuggestions.length > 0 ? [...shown, ...shownSuggestions] : shown, [shown, shownSuggestions])
  // Among many shapes those that overlap are found by the dark around them
  const overlapping = useMemo(() => overlaps && [...new Set(overlaps.pairs.flatMap(({ smaller, larger }) => [smaller, larger]))], [overlaps])
  const highlight = highlightMode ? DIM_LEVEL_MAP[dimLevel] : 0
  const index = useMemo(() => new AnnotationIndex(shown.filter(a => labelsById.has(a.labelId))), [shown, labelsById])
  const selected = useMemo(() => index.pick(selectedIds), [index, selectedIds])
  const resting = useMemo(() => index.without(selected), [index, selected])

  const hover = useHover(appearance.showHoverTooltips && tool === 'select', imageId)
  const pointer = useMemo(
    () => new CanvasPointer({ view, state, hover, onContextMenu: (id, position) => setMenu({ id, position }) }),
    [view, state, hover],
  )
  useLayoutEffect(() => {
    pointer.update({ tool, image: imageSize, resting, selected, selectedIds, suggested, chosen, isDeciding, isReadOnly, pointsOfOneOnly, onStep, onSelect, onChoose, onAdd, onAddCopies, onUpdate, onMagicClick, onTooSmall: tooSmall })
  })
  useEffect(() => pointer.attach(container.current!, stage.current!), [pointer])
  useEffect(() => pointer.updateCursor(), [pointer, tool])
  useCanvasKeys({ container, imageId, view, state, pointer })

  // Points of a polygon that was let go, or has others since, are not chosen any more
  useEffect(() => {
    const polygons = tool === 'select' && !isReadOnly ? selectedPolygons(withPoints(selected, pointsOfOneOnly)) : []
    state.points.set(stillChosen(state.points.get(), polygons))
    if (polygons.length === 0) state.pointKey.set(false)
  }, [state, selected, tool, isReadOnly, pointsOfOneOnly])

  // The stage fills its container
  useLayoutEffect(() => {
    const element = container.current!
    const measure = () => {
      const next = { width: element.clientWidth, height: element.clientHeight }
      view.setCanvas(next)
      setSize(now => now.width === next.width && now.height === next.height ? now : next)
    }
    measure()
    // In the same frame: the view has moved already, and the stage must not be drawn at its old size in between
    const observer = new ResizeObserver(() => flushSync(measure))
    observer.observe(element)
    return () => observer.disconnect()
  }, [view])

  useLayoutEffect(() => view.setImage({ width: imageSize.width, height: imageSize.height }), [view, imageSize.width, imageSize.height])

  // Konva redraws every layer when the stage moves
  useLayoutEffect(() => {
    const place = () => {
      const { x, y, scale } = view.get()
      stage.current?.setAttrs({ x, y, scaleX: scale, scaleY: scale })
    }
    place()
    return view.subscribe(place)
  }, [view, size])

  // Nothing begun on one image goes on with the next
  useEffect(() => () => {
    pointer.cancel()
    state.draft.set(null)
    state.edge.set(null)
    state.points.set(NO_POINTS)
    setMenu(null)
  }, [imageId, pointer, state])

  const onlySelected = selected.length === 1 && selectedIds.length === 1 ? selected[0] : undefined
  const menuFor = menu && annotations.find(a => a.id === menu.id)

  return (
    // Everything beside the stage is outside the element that listens, so that a click on it is not one on the image.
    <div className="w-full h-full bg-gray-950 relative overflow-hidden">
      <div
        ref={container}
        tabIndex={0}
        role="application"
        aria-label={`Image with ${plural(annotations.length, 'annotation')}, ${selectedIds.length} selected${suggestions.length > 0 ? `, and ${plural(suggestions.length, 'suggestion')}` : ''}.${isReadOnly ? '' : ' Arrow keys move the selection, with Alt they resize it, with Shift by 10 pixels. With Ctrl or Command held, a drag chooses points of a selected polygon.'}`}
        className="absolute inset-0 touch-none select-none outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500"
      >
        <Stage ref={stage} width={size.width} height={size.height} className="absolute inset-0">
          <ImageLayer view={view} image={image ?? preview} size={imageSize} highlight={overlapping?.length ? Math.max(highlight, DIM_FOR_OVERLAPS) : highlight} shown={overlapping?.length ? overlapping : inLight} />
          <ShapesLayer view={view} shapes={resting} labels={labelsById} style={style} hovered={hover.shown} suggested={suggested} suggestedStyle={suggestedStyle} />
          {overlaps && <OverlapLayer view={view} labels={labelsById} overlaps={overlaps} />}
          <SelectionLayer view={view} state={state} image={imageSize} selected={selected} chosen={chosen} labels={labelsById} style={style} canEdit={tool === 'select' && !isReadOnly} pointsOfOneOnly={pointsOfOneOnly} onUpdate={onUpdate} />
          <DraftLayer
            view={view} state={state} tool={tool} image={imageSize} labels={labelsById} promptBoxes={promptBoxes}
            color={(selectedLabelId && labelsById.get(selectedLabelId)?.color) || FALLBACK_COLOR}
            strokeWidth={style.strokeWidth} fillOpacity={style.fillOpacity}
          />
        </Stage>
      </div>

      <CursorCoordinates view={view} state={state} />
      <ZoomControls view={view} image={image ?? preview} size={imageSize} />
      {onlySelected && <CornerCoordinates annotation={onlySelected} label={labelsById.get(onlySelected.labelId)} view={view} state={state} />}
      <DrawingHint tool={tool} view={view} state={state} />
      <PointsBar state={state} onRemove={() => removePoints(pointer, state)} />
      {chosen.length > 0 && <SuggestionButtons chosen={chosen} labels={labelsById} view={view} onAccept={isReadOnly ? undefined : onAccept} onReject={isReadOnly ? undefined : onReject} />}
      {/* The buttons of a chosen suggestion say what it is */}
      <HoverTooltip hover={hover} find={id => index.get(id) ?? suggested.get(id)} labels={labelsById} image={imageSize} view={view} />

      {!image && imageStatus === 'loading' && (
        <div role="status" className="absolute bottom-4 right-4 flex items-center gap-2 px-3 py-2 rounded-xs bg-gray-800/90 text-white text-sm pointer-events-none">
          <Loader2 className="w-4 h-4 animate-spin" />
          Loading image...
        </div>
      )}
      {imageStatus === 'error' && (
        <div role="alert" className="absolute bottom-4 right-4 flex items-center gap-3 px-4 py-3 rounded-xs bg-white text-gray-900 text-sm shadow-lg border border-red-300">
          This image could not be loaded.
          <button onClick={onRetryImage} className="px-3 py-1 rounded-xs bg-primary hover:bg-primary-hover text-primary-foreground">Try again</button>
        </div>
      )}
      {saveError && (
        <div role="alert" className={`absolute right-4 z-20 flex items-center gap-2 px-3 py-2 rounded-xs shadow-lg border-2 bg-red-600 border-red-400 text-white pointer-events-none ${overlaps ? 'top-24' : 'top-4'}`}>
          <AlertTriangle className="w-5 h-5" />
          <span className="font-semibold text-sm">Changes on this image are not saved yet</span>
        </div>
      )}

      {menuFor && (
        <AnnotationContextMenu
          annotation={menuFor} label={labelsById.get(menuFor.labelId)} labels={labels} position={menu.position} onClose={() => setMenu(null)}
          onDelete={onDelete} onUpdate={onUpdate} onLabelChange={onLabelChange} onAttributesChange={onAttributesChange}
        />
      )}
    </div>
  )
})

export default Canvas

interface ImageLayerProps {
  view: CanvasView
  image: CanvasImage | undefined
  size: Size
  /** How dark everything outside the shapes is, 0 for not at all. */
  highlight: number
  shown: readonly Annotation[]
}

function ImageLayer({ view, image, size, highlight, shown }: ImageLayerProps) {
  // Not where the image is: the stage moves by itself, and this would render with every step of a pan
  const zoom = useObservablePart(view, now => now.zoom)
  const scale = useObservablePart(view, now => now.scale)
  const mask = useMemo(() => new HighlightMask(), [])
  return (
    <Layer listening={false}>
      {image && <KonvaImage image={image} width={size.width} height={size.height} />}
      <Rect width={size.width} height={size.height} stroke="#4b5563" strokeWidth={onScreen(2, zoom) / scale} />
      {image && highlight > 0 && (
        <Shape
          perfectDrawEnabled={false}
          sceneFunc={context => context.drawImage(mask.get(shown, highlight, size, scale / zoom), 0, 0, size.width, size.height)}
        />
      )}
    </Layer>
  )
}
