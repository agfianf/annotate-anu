import { useEffect, useRef, type MouseEvent, type PointerEvent, type RefObject } from 'react'
import { useFileSelectionStore } from '../stores/fileSelectionStore'
import type { FileItem } from '../types'
import { edgeSpeed, halfAt, indexAt, type Grid } from '../utils/gallery'
import { isChosen, type Selection } from '../utils/selection'
import { useSelectionActions } from './useSelectionActions'

interface Drag {
  from: number
  to: number | null
  before: Selection
  isChoosing: boolean
  /** A press on the lower half is only a drag once it reaches another image: until then it may be a click that opens. */
  isPainting: boolean
  start: { x: number; y: number }
  pointer: { x: number; y: number }
}

/** So far from where it began, a press is a drag that may scroll. A click with an unsteady hand stays below. */
const SCROLLS_AFTER = 16

const tileOf = (target: EventTarget | null) => (target instanceof Element ? target.closest<HTMLElement>('[data-index]') : null)

interface DragSelectOptions {
  /** The box that scrolls. */
  view: RefObject<HTMLElement | null>
  /** The box in it that holds all rows, however far it is scrolled. */
  content: RefObject<HTMLElement | null>
  items: readonly FileItem[]
  grid: Grid
  /** Where the first row begins in the content. */
  top: number
  onOpen: (index: number) => void
}

/**
 * Pointer handlers that select images: a press and drag takes every image from the first to the last one touched, a click selects or opens by its half, and with Shift it selects from the last image chosen up to this one.
 * On touch a drag scrolls as usual, so there only the taps count.
 */
export function useDragSelect({ view, content, items, grid, top, onOpen }: DragSelectOptions) {
  const actions = useSelectionActions()
  const options = useRef({ items, grid, top })
  useEffect(() => {
    options.current = { items, grid, top }
  })
  /** The path of the image that was chosen last, where a range begins. Places in the list change when something is deleted or uploaded. */
  const anchor = useRef<string | null>(null)
  /** Where a range up to this image begins: at the image itself when nothing is chosen, or the last one is gone. */
  const rangeStart = (index: number) => {
    const last = useFileSelectionStore.getState().selection.size > 0 ? items.findIndex(({ path }) => path === anchor.current) : -1
    return last >= 0 ? last : index
  }
  const pressed = useRef<{ index: number; half: 'select' | 'open' } | null>(null)
  const wasDrag = useRef(false)
  const stopDrag = useRef<(() => void) | null>(null)
  useEffect(() => () => stopDrag.current?.(), [])

  const startDrag = (drag: Drag) => {
    const element = view.current!
    const listeners = new AbortController()
    let frame = 0
    let last = performance.now()

    const paint = () => {
      const { items, grid, top } = options.current
      const box = element.getBoundingClientRect()
      const inner = content.current!.getBoundingClientRect()
      // Outside of the gallery the image at the nearest edge counts.
      const y = Math.min(Math.max(drag.pointer.y, box.top), box.bottom - 1) - inner.top - top
      const index = indexAt(drag.pointer.x, y, items.length, grid, (row) =>
        [...element.querySelectorAll(`[data-row="${row}"] [data-index]`)].map((tile) => tile.getBoundingClientRect().left)
      )
      if (index === drag.to || (!drag.isPainting && index === drag.from)) return
      drag.isPainting = true
      drag.to = index
      element.setAttribute('data-dragging', '')
      actions.dragOver(drag.before, items, drag.from, index, drag.isChoosing)
    }
    const stop = () => {
      listeners.abort()
      cancelAnimationFrame(frame)
      element.removeAttribute('data-dragging')
      stopDrag.current = null
      wasDrag.current = drag.isPainting
      if (drag.isPainting) anchor.current = options.current.items[drag.from]?.path ?? null
    }
    const tick = (now: number) => {
      const box = element.getBoundingClientRect()
      const { start, pointer } = drag
      if (Math.hypot(pointer.x - start.x, pointer.y - start.y) > SCROLLS_AFTER) {
        element.scrollBy(0, (edgeSpeed(pointer.y, box.top, box.bottom) * Math.min(now - last, 50)) / 1000)
        paint()
      }
      last = now
      frame = requestAnimationFrame(tick)
    }

    const { signal } = listeners
    window.addEventListener(
      'pointermove',
      ({ buttons, clientX, clientY }) => {
        // Let go outside of the window, where nothing tells about it.
        if (!(buttons & 1)) return stop()
        drag.pointer = { x: clientX, y: clientY }
        paint()
      },
      { signal }
    )
    window.addEventListener('pointerup', stop, { signal })
    window.addEventListener('pointercancel', stop, { signal })
    window.addEventListener(
      'keydown',
      (event) => {
        if (event.key !== 'Escape') return
        event.preventDefault()
        useFileSelectionStore.getState().setSelection(drag.before)
        stop()
        wasDrag.current = true
      },
      { signal, capture: true }
    )
    stopDrag.current = stop
    if (drag.isPainting) paint()
    frame = requestAnimationFrame(tick)
  }

  /** From the image chosen last up to this one, or only this one when there is none. */
  const selectUpTo = (index: number) => {
    const from = rangeStart(index)
    actions.choose(items.slice(Math.min(from, index), Math.max(from, index) + 1))
    anchor.current = items[from].path
  }

  const toggle = (index: number) => {
    actions.toggle(items[index])
    anchor.current = items[index].path
  }

  const onPointerDown = (event: PointerEvent) => {
    wasDrag.current = false
    pressed.current = null
    const tile = tileOf(event.target)
    if (!tile || event.button !== 0) return
    const index = Number(tile.dataset.index)
    const half = event.shiftKey ? 'select' : halfAt(event.clientY, tile.getBoundingClientRect())
    pressed.current = { index, half }
    if (event.pointerType !== 'mouse') return

    stopDrag.current?.()
    const before = useFileSelectionStore.getState().selection
    const pointer = { x: event.clientX, y: event.clientY }
    startDrag({
      from: event.shiftKey ? rangeStart(index) : index,
      to: null,
      before,
      isChoosing: event.shiftKey || !isChosen(before, items[index].path),
      isPainting: half === 'select',
      start: pointer,
      pointer,
    })
  }

  const onClick = (event: MouseEvent) => {
    const press = pressed.current
    pressed.current = null
    if (wasDrag.current) {
      wasDrag.current = false
      return
    }
    const tile = tileOf(event.target)
    if (!tile) return
    const index = Number(tile.dataset.index)
    // Without a press before it, the click comes from a screen reader or another tool, which has no halves.
    if (press?.half === 'open') onOpen(press.index)
    else toggle(index)
  }

  return { onPointerDown, onClick, toggle, selectUpTo }
}
