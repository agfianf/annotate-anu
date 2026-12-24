import { useState, type KeyboardEvent, type PointerEvent } from 'react'
import { DEFAULT_SIDEBAR_WIDTH, MAX_SIDEBAR_WIDTH, MIN_SIDEBAR_WIDTH, SIDEBAR_WIDTH_KEY } from './types'

const limited = (width: number) => Math.round(Math.max(MIN_SIDEBAR_WIDTH, Math.min(MAX_SIDEBAR_WIDTH, width)))

/** Width of the sidebar at the right edge of the window, kept for the next visit. Spread `handle` on the bar to drag. */
export function useSidebarWidth() {
  const [width, setWidth] = useState(() => limited(Number(localStorage.getItem(SIDEBAR_WIDTH_KEY)) || DEFAULT_SIDEBAR_WIDTH))
  const keep = (next: number) => {
    setWidth(limited(next))
    localStorage.setItem(SIDEBAR_WIDTH_KEY, `${limited(next)}`)
  }
  return {
    width,
    handle: {
      role: 'separator',
      'aria-orientation': 'vertical' as const,
      'aria-label': 'Sidebar width',
      'aria-valuenow': width,
      'aria-valuemin': MIN_SIDEBAR_WIDTH,
      'aria-valuemax': MAX_SIDEBAR_WIDTH,
      tabIndex: 0,
      onPointerDown: (event: PointerEvent<HTMLElement>) => {
        event.preventDefault()
        event.currentTarget.setPointerCapture(event.pointerId)
      },
      onPointerMove: (event: PointerEvent<HTMLElement>) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) keep(window.innerWidth - event.clientX)
      },
      onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
        event.preventDefault()
        event.stopPropagation()
        keep(width + (event.key === 'ArrowLeft' ? 20 : -20))
      },
    },
  }
}
