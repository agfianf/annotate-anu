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
    const onKeyDown = (event: KeyboardEvent) => {
      if (isTyping(event.target)) return
      const shortcut = shortcutFor(event)
      if (shortcut === null || (shortcut !== 'help' && isDialogOpen())) return
      const { label, ...actions } = latest.current
      const run = typeof shortcut === 'number' ? label && (() => label(shortcut)) : actions[shortcut]
      if (!run) return
      event.preventDefault()
      run()
    }
    /** A dropdown gets the focus back after a choice. With the pointer, the next keys are for the canvas again. */
    const onClick = ({ target }: MouseEvent) => {
      if (!(target instanceof Element) || !target.closest('[role="option"]')) return
      requestAnimationFrame(() => {
        const active = document.activeElement
        if (active instanceof HTMLButtonElement && active.role === 'combobox' && !active.closest('form, [role="dialog"]')) active.blur()
      })
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('click', onClick, true)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('click', onClick, true)
    }
  }, [])
}
