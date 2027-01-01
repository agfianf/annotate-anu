import { useId, useState, type CSSProperties, type ReactNode } from 'react'
import { AlertTriangle, ChevronDown, RotateCcw, XCircle } from '@/components/ui/icons'
import Toggle from '@/components/Toggle'
import { ownLookOf, type AppearanceSettings, type TinyThresholdSettings } from '@/lib/appearance'
import { AppearancePresets } from './AppearancePresets'
import type { AppearanceSectionProps } from './types'

const SLIDER_STYLE = `
  .appearance-slider { background: linear-gradient(to right, var(--color-brand-500) var(--slider-progress), var(--track, rgb(209, 213, 219)) var(--slider-progress)); }
  .appearance-slider::-webkit-slider-thumb { appearance: none; width: 14px; height: 14px; border-radius: 50%; background: var(--knob, white); border: 2px solid var(--color-brand-500); box-shadow: 0 1px 3px rgba(0, 0, 0, 0.2); }
  .appearance-slider::-moz-range-thumb { width: 14px; height: 14px; border-radius: 50%; background: var(--knob, white); border: 2px solid var(--color-brand-500); box-shadow: 0 1px 3px rgba(0, 0, 0, 0.2); }
  .appearance-slider:focus { outline: none; }
  .appearance-slider:focus-visible::-webkit-slider-thumb { box-shadow: 0 0 0 3px color-mix(in srgb, var(--color-brand-500) 40%, transparent); }
  .appearance-slider:focus-visible::-moz-range-thumb { box-shadow: 0 0 0 3px color-mix(in srgb, var(--color-brand-500) 40%, transparent); }
`

function Slider({ label, value, min, max, step, unit, onChange }: {
  label: string; value: number; min: number; max: number; step: number; unit: string; onChange: (value: number) => void
}) {
  const id = useId()
  return (
    <div>
      <label htmlFor={id} className="text-xs text-gray-700 flex justify-between mb-1">
        <span>{label}</span>
        <span className="type-figure text-gray-900">{unit === 'px' ? value.toFixed(1) : value}{unit}</span>
      </label>
      <input
        id={id} type="range" min={min} max={max} step={step} value={value} onChange={event => onChange(+event.target.value)}
        className="appearance-slider w-full h-1.5 rounded-xs appearance-none cursor-pointer"
        style={{ '--slider-progress': `${(value - min) / (max - min) * 100}%` } as CSSProperties}
      />
    </div>
  )
}

function Switch({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  const id = useId()
  return (
    <div className="flex items-center gap-3 text-xs text-gray-700">
      <label htmlFor={id} className="flex-1 cursor-pointer">{label}</label>
      <Toggle id={id} size="sm" aria-label={label} checked={checked} onChange={onChange} />
    </div>
  )
}

/** Keeps what is typed until it is a usable number, so that "0.5" can be typed although 0 is not allowed. */
function NumberField({ label, icon, value, step, invalid = false, onChange }: {
  label: string; icon: ReactNode; value: number; step: number; invalid?: boolean; onChange: (value: number) => void
}) {
  const [draft, setDraft] = useState<string | null>(null)
  return (
    <label className="flex-1 min-w-0 text-xs text-gray-600">
      <span className="flex items-center gap-1 mb-0.5">{icon}{label}</span>
      <input
        type="number" min={0} step={step} value={draft ?? value} aria-invalid={invalid} onBlur={() => setDraft(null)}
        onChange={event => {
          setDraft(event.target.value)
          if (+event.target.value > 0) onChange(+event.target.value)
        }}
        className={`type-figure w-full rounded-xs border bg-(--field) px-1.5 py-1 text-gray-900 focus:border-brand-600 focus:outline-none focus:ring-1 focus:ring-brand-600 ${invalid ? 'border-red-600' : 'border-(--control-line)'}`}
      />
    </label>
  )
}

function TinyShapes({ settings, onChange }: { settings: TinyThresholdSettings; onChange: (settings: TinyThresholdSettings) => void }) {
  const percent = settings.unit === 'percentage'
  const [warning, critical, factor] = percent
    ? ['percentageWarning', 'percentageCritical', 1] as const
    : ['pixelsWarning', 'pixelsCritical', 1000] as const
  const invalid = settings[critical] >= settings[warning]
  const step = percent ? 0.1 : 0.5
  return (
    <div className="border-t border-rule pt-3 space-y-1.5">
      <div className="flex items-center justify-between">
        <span className="flex items-center gap-1.5 text-xs font-medium text-gray-700"><AlertTriangle className="w-3.5 h-3.5 text-amber-500" />Tiny Detection</span>
        <span className="flex rounded-xs overflow-hidden border border-rule text-xs" role="group" aria-label="Unit of the thresholds">
          {([['percentage', '%'], ['pixels', 'k px']] as const).map(([unit, name]) => (
            <button
              key={unit} type="button" aria-pressed={settings.unit === unit} onClick={() => onChange({ ...settings, unit })}
              className={`px-2 py-0.5 font-medium transition-colors ${settings.unit === unit ? 'bg-primary text-primary-foreground' : 'bg-white text-gray-700 hover:bg-band'}`}
            >
              {name}
            </button>
          ))}
        </span>
      </div>
      <div className="flex gap-2">
        <NumberField key={warning} label="Warning" icon={<AlertTriangle className="w-3 h-3 text-amber-500" />} step={step} value={settings[warning] / factor} onChange={value => onChange({ ...settings, [warning]: value * factor })} />
        <NumberField key={critical} label="Critical" icon={<XCircle className="w-3 h-3 text-red-500" />} step={step} value={settings[critical] / factor} invalid={invalid} onChange={value => onChange({ ...settings, [critical]: value * factor })} />
      </div>
      {invalid && <p role="alert" className="text-xs text-red-700">Critical must be smaller than Warning</p>}
      <p className="text-xs text-gray-600">{percent ? 'Threshold as % of image area' : 'Threshold in thousands of pixels (k px)'}</p>
    </div>
  )
}

/** How the shapes look. The presets are always there, one click away; what they are made of is behind the name. */
export function AppearanceSection({ settings, defaults, onChange, isExpanded, onToggle }: AppearanceSectionProps) {
  const set = <K extends keyof AppearanceSettings>(key: K) => (value: AppearanceSettings[K]) => onChange({ ...settings, [key]: value })
  return (
    <section aria-label="Appearance" className="shrink-0 border-t border-rule">
      <button type="button" onClick={onToggle} aria-expanded={isExpanded} aria-label="Appearance" title={isExpanded ? 'Hide the details' : 'Set the details by hand'} className="flex h-9 w-full items-center justify-between border-b border-rule bg-band px-3 text-gray-600 transition-colors hover:text-gray-900 focus-visible:-outline-offset-2">
        <span className="type-column">Appearance</span>
        <span className="flex items-center gap-1 text-xs font-medium">Details<ChevronDown className={`size-4 ${isExpanded ? '' : '-rotate-90'}`} /></span>
      </button>

      <div className="px-3 py-2.5"><AppearancePresets settings={settings} onChange={onChange} /></div>

      {isExpanded && (
        <div className="max-h-72 space-y-3 overflow-y-auto border-t border-rule px-3 py-3">
          <style>{SLIDER_STYLE}</style>
          <Slider label="Fill Opacity" value={settings.fillOpacity} min={0} max={100} step={1} unit="%" onChange={set('fillOpacity')} />
          <Slider label="Selected Opacity" value={settings.selectedOpacity} min={0} max={100} step={1} unit="%" onChange={set('selectedOpacity')} />
          <Slider label="Border Width" value={settings.strokeWidth} min={1} max={6} step={0.1} unit="px" onChange={set('strokeWidth')} />
          <Switch label="Show Labels" checked={settings.showLabels} onChange={set('showLabels')} />
          <Switch label="Show Polygons" checked={settings.showPolygons} onChange={set('showPolygons')} />
          <Switch label="Show Boxes" checked={settings.showRectangles} onChange={set('showRectangles')} />
          <Switch label="Hover Tooltip" checked={settings.showHoverTooltips} onChange={set('showHoverTooltips')} />

          <TinyShapes settings={settings.tinyThresholdSettings} onChange={set('tinyThresholdSettings')} />

          {/* A look that was set by hand stays among the presets */}
          <button type="button" onClick={() => onChange({ ...defaults, ownLook: ownLookOf(settings) })} className="flex items-center gap-1.5 rounded-xs text-xs font-medium text-gray-600 transition-colors hover:text-gray-900">
            <RotateCcw className="size-3.5" />
            Reset to defaults
          </button>
        </div>
      )}
    </section>
  )
}
