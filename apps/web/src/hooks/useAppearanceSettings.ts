import { useState } from 'react'
import { DEFAULT_APPEARANCE, migrated, type AppearanceSettings } from '@/lib/appearance'
import { useDebouncedPersist } from './useDebouncedPersist'

const STORAGE_KEY = 'annotationAppearanceSettings'

function load(): AppearanceSettings {
  try {
    return { ...DEFAULT_APPEARANCE, ...migrated(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}')) }
  } catch {
    return DEFAULT_APPEARANCE
  }
}

/** How the annotations are drawn, kept for the next visit. */
export function useAppearanceSettings() {
  const [settings, setSettings] = useState(load)
  useDebouncedPersist(STORAGE_KEY, settings)
  return [settings, setSettings] as const
}
