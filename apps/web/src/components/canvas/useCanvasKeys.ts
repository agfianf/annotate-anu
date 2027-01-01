import { useEffect, useRef, type RefObject } from 'react'
import toast from 'react-hot-toast'
import type { Annotation } from '@/types/annotations'
import { newAnnotationId } from '@/lib/annotation-store'
import { plural } from '@/lib/plural'
import { isDialogOpen, isTyping } from '@/lib/shortcuts'
import { annotationBounds, clipBox, moveAnnotation, type Point } from './geometry'
import { copiesOf, finishPolygon, pasted, selectedPolygons, withPoints, type CanvasState } from './gestures'
import { movedPoints, NO_POINTS, stillChosen, withoutPoints } from './points'
import type { CanvasPointer } from './pointer'
import type { CanvasView } from './view'

const ARROWS: Record<string, Point> = {
  ArrowLeft: { x: -1, y: 0 }, ArrowRight: { x: 1, y: 0 }, ArrowUp: { x: 0, y: -1 }, ArrowDown: { x: 0, y: 1 },
}

interface CanvasKeysOptions {
  container: RefObject<HTMLDivElement | null>
  imageId: string | null
  view: CanvasView
  state: CanvasState
  pointer: CanvasPointer
}

const isMenuOpen = () => document.querySelector('[role="menu"], [role="listbox"], [data-popover]') !== null

/** Take the chosen points out of their polygons, in one step to undo. */
export function removePoints({ model }: CanvasPointer, state: CanvasState): void {
  const polygons = selectedPolygons(withPoints(model.selected, model.pointsOfOneOnly))
  const { changed, tooFew } = withoutPoints(polygons, stillChosen(state.points.get(), polygons))
  if (tooFew > 0) toast.error('A polygon needs three points, so nothing was removed from it. Escape lets go of the points, and then Delete removes the whole polygon.')
  if (changed.length === 0) return
  state.points.set(NO_POINTS)
  model.onUpdate(changed)
}

/** Keys that act on the canvas itself. Tools, images, undo and zoom are the page's (useKeyboardShortcuts). */
export function useCanvasKeys({ container, imageId, view, state, pointer }: CanvasKeysOptions) {
  const copied = useRef<readonly Annotation[]>([])

  useEffect(() => {
    /** Space presses a button that was reached with the keyboard, but pans when a button merely kept the focus after a click. */
    let focusByKeyboard = false

    const copy = () => {
      const { selected } = pointer.model
      if (selected.length === 0) return
      copied.current = selected
      toast.success(`${plural(selected.length, 'annotation')} copied`)
    }

    const paste = () => {
      const { image, onAddCopies } = pointer.model
      const copies = pasted(copied.current, imageId, pointer.position && view.toImage(pointer.position), image)
      if (copies.length === 0) {
        if (copied.current.length > 0) toast.error('Nothing pasted: that place is outside this image')
        return
      }
      const added = onAddCopies?.(copies) ?? 0
      if (added > 0) toast.success(`${plural(added, 'annotation')} pasted`)
    }

    const duplicate = () => {
      const { selected, image, onAddCopies } = pointer.model
      onAddCopies?.(copiesOf(selected, 10, image))
    }

    /** A box in the middle of what is visible, to be moved and sized with the arrow keys. */
    const addBox = () => {
      const { image, onAdd } = pointer.model
      const middle = view.toImage({ x: view.canvas.width / 2, y: view.canvas.height / 2 })
      const width = view.canvas.width / 4 / view.get().scale, height = view.canvas.height / 4 / view.get().scale
      onAdd({ id: newAnnotationId(), type: 'rectangle', ...clipBox({ x: middle.x - width / 2, y: middle.y - height / 2, width, height }, image) })
    }

    /** The selected polygons that show their points, and which of these are chosen. */
    const points = () => {
      const { selected, tool, isReadOnly, pointsOfOneOnly } = pointer.model
      const polygons = tool === 'select' && !isReadOnly ? selectedPolygons(withPoints(selected, pointsOfOneOnly)) : []
      return { polygons, chosen: stillChosen(state.points.get(), polygons) }
    }

    /** Keys that are about the chosen points, as long as there are any, and not about the whole shape. Returns whether this was one. */
    const onPointsKey = (event: KeyboardEvent, onCanvas: boolean): boolean => {
      const { polygons, chosen } = points()
      if (chosen.size === 0) return false
      if (event.key === 'Delete' || event.key === 'Backspace') {
        // The menu of a shape deletes that one, which need not be the one with the points
        if (event.target instanceof Element && event.target.closest('[role="menu"]')) return false
        removePoints(pointer, state)
        return true
      }
      if (event.key === 'Escape' && !isMenuOpen()) {
        if (!pointer.cancel()) state.points.set(NO_POINTS)
        return true
      }
      if (!(event.key in ARROWS) || !onCanvas || event.altKey) return false
      const { x, y } = ARROWS[event.key]
      const step = event.shiftKey ? 10 : 1
      pointer.model.onUpdate(movedPoints(polygons, chosen, { x: x * step, y: y * step }, pointer.model.image))
      return true
    }

    const nudge = ({ x, y }: Point, event: KeyboardEvent) => {
      const { selected, image, onUpdate } = pointer.model
      const step = event.shiftKey ? 10 : 1
      if (!event.altKey) {
        onUpdate(selected.map(a => moveAnnotation(a, x * step, y * step, image)))
        return
      }
      const boxes = selected.filter(a => a.type === 'rectangle')
      if (boxes.length === 0) return
      onUpdate(boxes.map(a => {
        const b = annotationBounds(a)
        return { ...a, ...clipBox({ ...b, width: Math.max(1, b.width + x * step), height: Math.max(1, b.height + y * step) }, image) }
      }))
    }

    /** Returns whether the key was used. */
    const onKey = (event: KeyboardEvent): boolean => {
      const { tool, selected, selectedIds, chosen, isReadOnly, onSelect } = pointer.model
      const draft = state.draft.get()
      const command = event.ctrlKey || event.metaKey
      const onCanvas = event.target === document.body || event.target === container.current
      if (onPointsKey(event, onCanvas)) return true
      if (event.key === 'Escape') {
        if (pointer.cancel()) return true
        if (draft && draft.kind === tool) {
          state.draft.set(null)
          return true
        }
        // A menu or tooltip that is open closes first
        if ((selectedIds.length === 0 && chosen.length === 0) || isMenuOpen()) return false
        onSelect([])
        return true
      }
      if (command && event.key === 'c') { copy(); return false }
      if (command && event.key === 'v') {
        if (!isReadOnly) paste()
        return true
      }
      if (command && event.key === 'd' && selected.length > 0) {
        if (!isReadOnly) duplicate()
        return true
      }
      if (draft?.kind === 'polygon' && tool === 'polygon') {
        if (event.key === 'Enter') { finishPolygon(pointer.model, state, view); return true }
        if (event.key === 'Backspace' || (command && event.key === 'z' && !event.shiftKey)) {
          state.draft.set(draft.points.length > 1 ? { kind: 'polygon', points: draft.points.slice(0, -1) } : null)
          return true
        }
      }
      if (event.key === 'Enter' && tool === 'rectangle' && !draft && onCanvas) { addBox(); return true }
      if (event.key in ARROWS && onCanvas && !command) {
        const { onStep } = pointer.model
        const { x } = ARROWS[event.key]
        if (onStep) {
          // Going to another image would lose the shape that is being drawn
          if (x !== 0 && !event.altKey && !event.shiftKey && draft?.kind !== tool) onStep(x)
          return true
        }
        if (selected.length > 0 && !isReadOnly) { nudge(ARROWS[event.key], event); return true }
      }
      if (event.key === ' ' && !(focusByKeyboard && !onCanvas)) {
        if (!state.panKey.get()) {
          state.panKey.set(true)
          pointer.updateCursor()
        }
        return true
      }
      return false
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Tab') focusByKeyboard = true
      if (event.key === 'Control' || event.key === 'Meta') setPointKey(points().polygons.length > 0)
      if (isTyping(event.target) || isDialogOpen() || !onKey(event)) return
      event.preventDefault()
      event.stopPropagation()
    }
    const releasePan = () => {
      if (!state.panKey.get()) return false
      state.panKey.set(false)
      pointer.updateCursor()
      return true
    }
    const setPointKey = (isHeld: boolean) => {
      if (state.pointKey.get() === isHeld) return
      state.pointKey.set(isHeld)
      pointer.updateCursor()
    }
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key === 'Control' || event.key === 'Meta') setPointKey(false)
      if (event.key === ' ' && releasePan()) event.preventDefault()
    }
    const onBlur = () => {
      releasePan()
      setPointKey(false)
    }
    const onPointerDown = () => { focusByKeyboard = false }

    // In the capture phase, so that a key used here does not reach the page's shortcuts as well.
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('keyup', onKeyUp, true)
    window.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('keyup', onKeyUp, true)
      window.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('blur', onBlur)
    }
  }, [container, imageId, view, state, pointer])
}
