import { useSyncExternalStore } from 'react'

/** Tailwind's `lg`: below it the details cover the page instead of standing next to the list. */
const query = () => window.matchMedia('(max-width: 1023.98px)')

function subscribe(onChange: () => void) {
  const mediaQuery = query()
  mediaQuery.addEventListener('change', onChange)
  return () => mediaQuery.removeEventListener('change', onChange)
}

export const doDetailsCover = () => query().matches

export const useDetailsCover = () => useSyncExternalStore(subscribe, doDetailsCover)
