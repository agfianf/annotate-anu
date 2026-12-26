/** Whether the main menu shows its names in full or is the narrow strip of icons. Kept for the next visit. */

import { useState, useSyncExternalStore } from 'react'

const STORAGE_KEY = 'mainNav'

/** Tailwind's `2xl`: from here on there is room for the open menu, so it is open until somebody closes it. */
const query = () => window.matchMedia('(min-width: 1536px)')

function subscribe(onChange: () => void) {
  const mediaQuery = query()
  mediaQuery.addEventListener('change', onChange)
  return () => mediaQuery.removeEventListener('change', onChange)
}

function readChoice(): boolean | null {
  try {
    const stored = localStorage.getItem(STORAGE_KEY)
    return stored === 'open' ? true : stored === 'closed' ? false : null
  } catch {
    return null
  }
}

export function useMainNav() {
  const hasRoom = useSyncExternalStore(subscribe, () => query().matches)
  const [choice, setChoice] = useState(readChoice)
  const isOpen = choice ?? hasRoom

  const toggle = () => {
    setChoice(!isOpen)
    try {
      localStorage.setItem(STORAGE_KEY, isOpen ? 'closed' : 'open')
    } catch {
      // Private mode or a full store: the choice lasts until the page is loaded again.
    }
  }
  return { isOpen, toggle }
}
