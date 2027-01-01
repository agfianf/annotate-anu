import { useEffect, useRef, type MouseEvent, type PointerEvent, type RefObject } from 'react'
import { edgeSpeed, halfAt } from '@/lib/tile-drag'

export interface TileDragOptions<Before> {
  /** The box that scrolls. Each tile in it has its place in the list as `data-index`. Where a tile is more than its picture, the picture has `data-picture`, and the halves are those of it. */
  view: RefObject<HTMLElement | null>
  /** The image nearest to a point of the window, also past the edges and in the gaps. */
  indexAt: (x: number, y: number) => number
  /** Where a range up to this image begins: at the image chosen last, or at itself. */
  rangeStart: (index: number) => number
  /** What stays the same when the list changes, and the place of it now, or -1. */
  idAt: (index: number) => string | undefined
  indexOf: (id: string) => number
  isSelected: (index: number) => boolean
  /** The selection as it is now, to go back to. */
  snapshot: () => Before
  restore: (before: Before) => void
  /** Selects or deselects everything from one image to another, on top of the selection before the drag. */
  dragOver: (before: Before, from: number, to: number, isChoosing: boolean) => void
  /** A drag or a press on the upper half is over. `from` is where the next range begins. */
  onEnd: (from: number | null) => void
  toggle: (index: number) => void
  onOpen: (index: number) => void
}

interface Drag<Before> {
  from: number
  /** The list can change during a drag, and the places with it. */
  fromId: string | undefined
  toId: string | null | undefined
  before: Before
  isChoosing: boolean
  /** A press on the lower half is only a drag once it reaches another image: until then it may be a click that opens. */
  isPainting: boolean
  start: { x: number; y: number }
  pointer: { x: number; y: number }
}

/** So far from where it began, a press is a drag that may scroll. A click with an unsteady hand stays below. */
const SCROLLS_AFTER = 16

const tileOf = (target: EventTarget | null) => (target instanceof Element ? target.closest<HTMLElement>('[data-index]') : null)
/** What does something of its own inside a tile, such as the button that takes a tag off. */
const isOwnControl = (target: EventTarget | null) => target instanceof Element && target.closest('[data-own-press]') !== null

/**
 * Pointer handlers that select images or objects in a gallery: a press and drag takes every image from the first to the last one touched, a click selects or opens by its half, and with Shift it selects from the image chosen last up to this one.
 * On touch a drag scrolls as usual, so there only the taps count.
 */
export function useTileDrag<Before>(given: TileDragOptions<Before>) {
  const options = useRef(given)
  useEffect(() => {
    options.current = given
  })
  const pressed = useRef<{ index: number; half: 'select' | 'open' } | null>(null)
  const wasDrag = useRef(false)
  const stopDrag = useRef<(() => void) | null>(null)
  useEffect(() => () => stopDrag.current?.(), [])

  const startDrag = (drag: Drag<Before>) => {
    const element = options.current.view.current!
    const listeners = new AbortController()
    let frame = 0
    let last = performance.now()

    /** Where the first image is now. Once it is gone, its old place has to do. */
    const startIndex = () => {
      const index = drag.fromId === undefined ? -1 : options.current.indexOf(drag.fromId)
      return index >= 0 ? index : drag.from
    }
    const paint = () => {
      const index = options.current.indexAt(drag.pointer.x, drag.pointer.y)
      const id = options.current.idAt(index)
      if (id === drag.toId || (!drag.isPainting && id === drag.fromId)) return
      drag.isPainting = true
      drag.toId = id
      element.setAttribute('data-dragging', '')
      options.current.dragOver(drag.before, startIndex(), index, drag.isChoosing)
    }
    const stop = () => {
      listeners.abort()
      cancelAnimationFrame(frame)
      element.removeAttribute('data-dragging')
      stopDrag.current = null
      wasDrag.current = drag.isPainting
      options.current.onEnd(drag.isPainting ? startIndex() : null)
    }
    // Painting waits for the frame, however many times the pointer moves in between
    const tick = (now: number) => {
      const box = element.getBoundingClientRect()
      const { start, pointer } = drag
      if (Math.hypot(pointer.x - start.x, pointer.y - start.y) > SCROLLS_AFTER) {
        const speed = edgeSpeed(pointer.y, box.top, box.bottom)
        if (speed !== 0) element.scrollBy(0, (speed * Math.min(now - last, 50)) / 1000)
      }
      if (pointer !== start) paint()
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
      },
      { signal }
    )
    window.addEventListener(
      'pointerup',
      ({ clientX, clientY }) => {
        // A quick drag can end before the first frame
        if (drag.pointer !== drag.start) {
          drag.pointer = { x: clientX, y: clientY }
          paint()
        }
        stop()
      },
      { signal }
    )
    window.addEventListener('pointercancel', stop, { signal })
    window.addEventListener(
      'keydown',
      (event) => {
        if (event.key !== 'Escape') return
        event.preventDefault()
        options.current.restore(drag.before)
        stop()
        wasDrag.current = true
      },
      { signal, capture: true }
    )
    stopDrag.current = stop
    if (drag.isPainting) paint()
    frame = requestAnimationFrame(tick)
  }

  const onPointerDown = (event: PointerEvent) => {
    wasDrag.current = false
    pressed.current = null
    const tile = tileOf(event.target)
    if (!tile || event.button !== 0 || isOwnControl(event.target)) return
    const index = Number(tile.dataset.index)
    const half = event.shiftKey ? 'select' : halfAt(event.clientY, (tile.querySelector('[data-picture]') ?? tile).getBoundingClientRect())
    pressed.current = { index, half }
    if (event.pointerType !== 'mouse') return

    stopDrag.current?.()
    const { rangeStart, idAt, isSelected, snapshot } = options.current
    const pointer = { x: event.clientX, y: event.clientY }
    const from = event.shiftKey ? rangeStart(index) : index
    startDrag({
      from,
      fromId: idAt(from),
      toId: null,
      before: snapshot(),
      isChoosing: event.shiftKey || !isSelected(index),
      isPainting: half === 'select',
      start: pointer,
      pointer,
    })
  }

  const onClick = (event: MouseEvent) => {
    // From the keyboard or a screen reader. The last press may have ended outside of the gallery, which got no click then
    if (event.detail === 0) {
      pressed.current = null
      wasDrag.current = false
    }
    const press = pressed.current
    pressed.current = null
    if (wasDrag.current) {
      wasDrag.current = false
      return
    }
    const tile = tileOf(event.target)
    if (!tile || isOwnControl(event.target)) return
    const index = Number(tile.dataset.index)
    // Without a press before it, the click comes from the keyboard, a screen reader or another tool, which have no halves.
    const { onOpen, toggle, snapshot, rangeStart, dragOver, onEnd } = options.current
    if (press?.half === 'open') onOpen(press.index)
    else if (!press && event.shiftKey) {
      const from = rangeStart(index)
      dragOver(snapshot(), from, index, true)
      onEnd(from)
    } else toggle(index)
  }

  return { onPointerDown, onClick }
}
