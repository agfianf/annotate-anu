import { useSyncExternalStore } from 'react'
import { getChoice, getTheme, setChoice, subscribe } from '@/lib/theme'

/** The theme on the screen, what the user chose (which can be "like the device"), and how to choose. */
export function useTheme() {
  const theme = useSyncExternalStore(subscribe, getTheme)
  const choice = useSyncExternalStore(subscribe, getChoice)
  return { theme, choice, setChoice }
}
