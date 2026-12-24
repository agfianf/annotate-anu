import { useEffect, useRef, type KeyboardEvent as ReactKeyboardEvent } from 'react'

/** For something that opens on top of the page: it gets the focus (on `data-start`, what is chosen, or the first button), closes with Escape or a press outside, and gives the focus back. Returns the ref for its element. */
export function usePopover(onClose: () => void, anchor?: HTMLElement | null) {
  const element = useRef<HTMLDivElement>(null)
  const close = useRef(onClose)
  useEffect(() => { close.current = onClose })

  useEffect(() => {
    const popover = element.current!
    // Escape closes it before it does anything on the canvas
    popover.dataset.popover = ''
    const before = document.activeElement
    const start = popover.querySelector<HTMLElement>('[data-start], [aria-checked="true"]') ?? popover.querySelector<HTMLElement>('input, button')
    start?.focus({ preventScroll: true })
    const onPointerDown = ({ target }: PointerEvent) => {
      if (!popover.contains(target as Node) && !anchor?.contains(target as Node)) close.current()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      close.current()
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKeyDown)
    return () => {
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
