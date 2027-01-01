import type Konva from 'konva'
import { distance, type Point } from './geometry'
import {
  edgeAt, finishPolygon, handleAt, pressPolygon, pressRectangle, pressSelect, removeHandle, selectedPolygons, shapeAt, withPoints,
  type CanvasModel, type CanvasState, type Edge, type Gesture,
} from './gestures'
import type { Hover } from './useHover'
import type { CanvasView } from './view'

/** The pointer has to travel this many screen pixels before a press counts as a drag. */
const DRAG_DISTANCE = 3
/** From here on a press with the rectangle tool draws the whole box; below, it only sets the first corner. */
const DRAW_DISTANCE = 10
/** Wheel steps are limited so that a mouse wheel and a trackpad zoom at a similar speed. */
const WHEEL_LIMIT = 8

const limited = (value: number, limit: number) => Math.max(-limit, Math.min(limit, value))

interface CanvasPointerParts {
  view: CanvasView
  state: CanvasState
  hover: Hover
  onContextMenu: (annotationId: string, position: Point) => void
}

/** Mouse, pen and touch on the canvas: selecting, dragging, drawing, panning and zooming. */
export class CanvasPointer {
  /** Where the pointer was last seen, in canvas pixels. */
  position: Point | null = null
  private parts: CanvasPointerParts
  private element: HTMLElement | null = null
  private stage: Konva.Stage | null = null
  private current: CanvasModel | null = null
  private release: (() => void) | null = null
  private wheel = { steps: 0, frame: 0 }
  /** Top left corner of the canvas in the window. Asking for it makes the browser lay out the page, so it is kept until it may have changed. */
  private corner: Point | null = null

  constructor(parts: CanvasPointerParts) {
    this.parts = parts
  }

  get model(): CanvasModel {
    return this.current!
  }

  /** What the page shows now. Called after every render of the canvas, before anything can be pressed. */
  update(model: CanvasModel): void {
    this.current = model
  }

  attach(element: HTMLElement, stage: Konva.Stage): () => void {
    this.element = element
    this.stage = stage
    const detached = new AbortController()
    const { signal } = detached
    const forget = () => { this.corner = null }
    element.addEventListener('pointerenter', forget, { signal })
    window.addEventListener('resize', forget, { signal })
    window.addEventListener('scroll', forget, { signal, capture: true, passive: true })
    // Panels and notes that open beside or above the canvas change its size
    const observer = new ResizeObserver(forget)
    observer.observe(element)
    element.addEventListener('pointerdown', this.onDown, { signal })
    element.addEventListener('pointermove', this.onMove, { signal })
    element.addEventListener('pointerleave', this.onLeave, { signal })
    element.addEventListener('dblclick', this.onDoubleClick, { signal })
    element.addEventListener('contextmenu', this.onMenu, { signal })
    // Not passive, or the page would scroll along
    element.addEventListener('wheel', this.onWheel, { signal, passive: false })
    return () => {
      detached.abort()
      observer.disconnect()
      this.corner = null
      cancelAnimationFrame(this.wheel.frame)
      this.wheel = { steps: 0, frame: 0 }
      this.cancel()
      this.element = this.stage = null
    }
  }

  /** Give up what is being dragged. Returns whether there was anything. */
  cancel(): boolean {
    if (!this.release) return false
    this.release()
    return true
  }

  updateCursor(): void {
    if (!this.element) return
    const { view, state } = this.parts
    const { tool, isReadOnly } = this.model
    const selected = withPoints(this.model.selected, this.model.pointsOfOneOnly)
    let style = 'default'
    let edge: Edge | null = null
    if (state.panKey.get()) style = 'grab'
    else if (tool !== 'select') style = 'crosshair'
    else if (state.pointKey.get() && !isReadOnly && selectedPolygons(selected).length > 0) style = 'crosshair'
    else if (this.position && !isReadOnly && selected.length > 0) {
      const p = view.toImage(this.position), { scale } = view.get()
      if (handleAt(selected, p, scale)) style = 'pointer'
      else {
        edge = edgeAt(selected, p, scale) ?? null
        if (edge) style = 'copy'
      }
    }
    state.edge.set(edge)
    if (this.element.style.cursor !== style) this.element.style.cursor = style
  }

  private track(event: MouseEvent): Point {
    if (!this.corner) {
      const { left, top } = this.element!.getBoundingClientRect()
      this.corner = this.parts.view.origin = { x: left, y: top }
    }
    this.position = { x: event.clientX - this.corner.x, y: event.clientY - this.corner.y }
    return this.position
  }

  /** Follow the pointer until it is released, wherever on the screen that is. */
  private follow(start: Point, gesture: Gesture): void {
    const { view, state, hover } = this.parts
    const over = new AbortController()
    let moved = false
    const finish = () => {
      over.abort()
      this.release = null
      hover.pause(false)
    }
    const clearPreview = () => {
      state.drag.set(null)
      if (state.draft.get()?.kind === 'band') state.draft.set(null)
    }
    const cancel = () => {
      finish()
      gesture.cancel?.()
      clearPreview()
    }
    window.addEventListener('pointermove', event => {
      const p = this.track(event)
      moved ||= distance(p, start) >= DRAG_DISTANCE
      if (moved) gesture.move?.(view.toImage(p))
    }, over)
    window.addEventListener('pointerup', event => {
      finish()
      // The change is made before the preview goes, so that nothing jumps back in between
      gesture.end?.(view.toImage(this.track(event)), moved)
      clearPreview()
      this.updateCursor()
    }, over)
    window.addEventListener('pointercancel', cancel, over)
    this.release = cancel
    state.edge.set(null)
    hover.pause(true)
  }

  private pan(start: Point): void {
    const { view } = this.parts
    // In canvas pixels: the image moves with the pointer, so its own coordinates are no use here
    let last = start
    const step = () => {
      const p = this.position!
      view.keepMoving(1000)
      view.panBy(p.x - last.x, p.y - last.y)
      last = p
    }
    const stop = () => view.stopMoving()
    this.follow(start, { move: step, end: stop, cancel: stop })
    this.element!.style.cursor = 'grabbing'
  }

  private onDown = (event: PointerEvent): void => {
    if (this.release) return
    const { view, state, hover } = this.parts
    this.corner = null
    const at = this.track(event)
    if (event.button === 1 || (event.button === 0 && state.panKey.get())) {
      event.preventDefault()
      this.pan(at)
      return
    }
    if (event.button !== 0) return
    const p = view.toImage(at)
    const { tool, image, onMagicClick } = this.model
    if (tool === 'select') {
      // The resize handles of selected boxes are Konva's own
      if (this.stage!.getIntersection(at)) {
        hover.pause(true)
        window.addEventListener('pointerup', () => hover.pause(false), { once: true })
        return
      }
      this.follow(at, pressSelect(() => this.model, state, view, p, { shift: event.shiftKey, ctrl: event.ctrlKey || event.metaKey }))
    } else if (tool === 'rectangle') {
      if (!pressRectangle(this.model, state, p)) return
      this.follow(at, {
        move: p => state.cursor.set(p),
        end: p => { if (distance(this.position!, at) >= DRAW_DISTANCE) pressRectangle(this.model, state, p) },
        cancel: () => state.draft.set(null),
      })
    } else if (tool === 'polygon') {
      pressPolygon(this.model, state, view, p)
    } else if (tool === 'magic' && p.x >= 0 && p.y >= 0 && p.x <= image.width && p.y <= image.height) {
      onMagicClick?.(p, event.altKey ? 'exclude' : event.shiftKey ? 'include' : 'new')
    }
  }

  private onMove = (event: PointerEvent): void => {
    const at = this.track(event)
    if (this.release) return
    const { view, state, hover } = this.parts
    const p = view.toImage(at)
    const { tool } = this.model
    state.cursor.set((tool === 'rectangle' || tool === 'polygon') && !state.panKey.get() ? p : null)
    this.updateCursor()
    // Nothing is explained while drawing
    if (tool === 'select') hover.at(shapeAt(this.model, p, view.get().scale) ?? null)
  }

  private onLeave = (): void => {
    this.parts.state.cursor.set(null)
    this.parts.state.edge.set(null)
    this.parts.hover.at(null)
  }

  private onDoubleClick = (event: MouseEvent): void => {
    const { view, state } = this.parts
    if (this.model.tool === 'polygon') finishPolygon(this.model, state, view)
    // With Ctrl the two clicks were about choosing
    else if (this.model.tool === 'select' && !event.ctrlKey && !event.metaKey) removeHandle(this.model, view, view.toImage(this.track(event)))
  }

  private onMenu = (event: MouseEvent): void => {
    const { view, hover, onContextMenu } = this.parts
    // Everything in the menu changes the shape
    if (this.model.isReadOnly) return
    const hit = shapeAt(this.model, view.toImage(this.track(event)), view.get().scale)
    if (!hit) return
    event.preventDefault()
    hover.clear()
    // Nothing in it is for something that is no annotation yet
    if (hit.isSuggestion) return
    onContextMenu(hit.id, { x: event.clientX, y: event.clientY })
  }

  private onWheel = (event: WheelEvent): void => {
    const { view, hover } = this.parts
    event.preventDefault()
    this.track(event)
    hover.clear()
    this.wheel.steps += limited(event.deltaY, WHEEL_LIMIT)
    this.wheel.frame ||= requestAnimationFrame(() => {
      const steps = limited(this.wheel.steps, 3 * WHEEL_LIMIT)
      this.wheel = { steps: 0, frame: 0 }
      view.keepMoving(150)
      view.zoomTo(view.get().zoom * 1.2 ** (-steps / 10), this.position!)
    })
  }
}
