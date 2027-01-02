import { useEffect, useRef, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { addLayer, isInOrAbove, isTopLayer, pressHasClosed } from '@/lib/layers'

/** For something that opens on top of the page: it gets the focus (on `data-start`, what is chosen, or the first button), closes with Escape or a press outside, and gives the focus back. Returns the ref for its element. `Floating` does this and finds the place too. */
export function usePopover(onClose: () => void, anchor?: HTMLElement | null) {
  const element = useRef<HTMLDivElement>(null)
  const close = useRef(onClose)
  useEffect(() => { close.current = onClose })

  useEffect(() => {
    const popover = element.current!
    // Escape closes it before it does anything on the canvas
    popover.dataset.popover = ''
    const removeLayer = addLayer(popover)
    const before = document.activeElement
    const start = popover.querySelector<HTMLElement>('[data-start], [aria-checked="true"]') ?? popover.querySelector<HTMLElement>('input, button')
    start?.focus({ preventScroll: true })
    const onPointerDown = ({ target }: PointerEvent) => {
      if (isInOrAbove(popover, target as Node) || anchor?.contains(target as Node)) return
      if (isTopLayer(popover)) pressHasClosed()
      close.current()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      // A search that had text in it used this Escape to empty itself
      if (event.key !== 'Escape' || event.defaultPrevented || !isTopLayer(popover)) return
      event.preventDefault()
      event.stopPropagation()
      close.current()
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      removeLayer()
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown)
      // Unless the user has moved on to something else
      const isLost = document.activeElement === document.body || popover.contains(document.activeElement)
      if (isLost && before instanceof HTMLElement) before.focus({ preventScroll: true })
    }
  }, [anchor])

  return element
}

/** Arrow keys, Home and End move between the buttons of a menu. */
export function onMenuKeyDown(event: ReactKeyboardEvent<HTMLElement>) {
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>('button')]
  const at = items.indexOf(document.activeElement as HTMLElement)
  const next = { ArrowDown: at + 1, ArrowUp: at - 1 + items.length, Home: 0, End: items.length - 1 }[event.key]
  if (next === undefined || items.length === 0) return
  event.preventDefault()
  event.stopPropagation()
  items[next % items.length].focus()
}
