import { Sun } from '@/components/ui/icons'
import { DIM_LEVEL_MAP, type AppearanceSettings, type DimLevel } from '@/lib/appearance'

interface HighlightProps {
  settings: AppearanceSettings
  onChange: (settings: AppearanceSettings) => void
}

const LEVELS: Array<[Exclude<DimLevel, 'none'>, string]> = [['light', 'Light'], ['subtle', 'Subtle'], ['medium', 'Medium'], ['strong', 'Strong'], ['very-strong', 'Very strong']]

const HINT = 'Highlight mode: darken everything outside the annotations (H)'

/** Turns Highlight Mode on and off. It is in the head of the sidebar, because it is switched while working and not set once. */
export function HighlightToggle({ settings, onChange, compact = false }: HighlightProps & { compact?: boolean }) {
  const isOn = settings.highlightMode
  return (
    <button
      type="button" aria-pressed={isOn} aria-label="Highlight mode" title={HINT} aria-keyshortcuts="h"
      onClick={() => onChange({ ...settings, highlightMode: !isOn })}
      className={`flex items-center gap-1.5 rounded-xs text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 ${compact ? 'size-9 justify-center' : 'h-7 px-2'} ${
        isOn ? 'bg-primary text-primary-foreground hover:bg-primary-hover' : 'text-gray-600 hover:text-gray-900'
      }`}
    >
      <Sun className={compact ? 'w-5 h-5' : 'w-4 h-4'} />
      {!compact && <span className="@max-[350px]:hidden">Highlight</span>}
    </button>
  )
}

/** How dark the rest of the image gets, shown as it looks. */
export function DimLevels({ settings, onChange }: HighlightProps) {
  if (!settings.highlightMode) return null
  return (
    <div role="group" aria-label="Dim level" className="px-3 py-2 border-b border-rule shrink-0 flex items-center gap-1.5">
      <span className="text-xs text-gray-600 mr-auto">Darken the rest</span>
      {LEVELS.map(([level, name]) => {
        const isChosen = settings.dimLevel === level
        return (
          <button
            key={level} type="button" aria-pressed={isChosen} aria-label={name} title={`${name} (${Math.round(DIM_LEVEL_MAP[level] * 100)}%)`}
            onClick={() => onChange({ ...settings, dimLevel: level })}
            className={`w-8 h-6 rounded-xs border border-(--control-line) bg-[#ffffff] overflow-hidden focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 ${isChosen ? 'ring-2 ring-brand-600 ring-offset-1 ring-offset-white' : 'hover:border-gray-500'}`}
          >
            <span className="block w-full h-full bg-[#000000]" style={{ opacity: DIM_LEVEL_MAP[level] }} />
          </button>
        )
      })}
    </div>
  )
}
