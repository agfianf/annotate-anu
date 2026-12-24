import { useEffect, useRef } from 'react'
import { isDialogOpen, isTyping, shortcutFor, type Shortcut } from '../lib/shortcuts'

type Handlers = Partial<Record<Shortcut, () => void>> & {
  /** Digit keys, with the position from 0. */
  label?: (position: number) => void
}

/** The page's keys. Those that act on the canvas itself are in components/canvas/useCanvasKeys. */
export function useKeyboardShortcuts(handlers: Handlers) {
  const latest = useRef(handlers)
  useEffect(() => { latest.current = handlers })

  useEffect(() => {
    /** The dropdown that was opened with the pointer, until something else gets the focus. */
    let opened: EventTarget | null = null
    let isChosen = false
    /** A dropdown keeps the focus after a choice, and would take the next shortcut as another choice. */
    const giveBackFocus = (dropdown: HTMLSelectElement) => {
      opened = null
      if (!dropdown.closest('form, [role="dialog"]')) dropdown.blur()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLSelectElement && (event.key === 'Enter' || event.key === 'Escape') && !event.altKey) {
        isChosen = true
        giveBackFocus(event.target)
        return
      }
      isChosen = false
      if (isTyping(event.target)) return
      const shortcut = shortcutFor(event)
      if (shortcut === null || (shortcut !== 'help' && isDialogOpen())) return
      const { label, ...actions } = latest.current
      const run = typeof shortcut === 'number' ? label && (() => label(shortcut)) : actions[shortcut]
      if (!run) return
      event.preventDefault()
      run()
    }
    const onPointerDown = ({ target }: PointerEvent) => { opened = target }
    // Going through a closed dropdown with the arrow keys makes a choice with each of them, so there the focus stays until Enter or Escape.
    const onChange = ({ target }: Event) => { if (target instanceof HTMLSelectElement && (target === opened || isChosen)) giveBackFocus(target) }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('change', onChange)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('change', onChange)
    }
  }, [])
}
