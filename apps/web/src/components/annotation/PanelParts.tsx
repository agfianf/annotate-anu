/** What the panels of the AI tools are made of. Each tool has its colour. */

import { useId, useState, type ComponentType, type ReactNode, type Ref } from 'react'
import { HelpCircle, Loader2, X } from '@/components/ui/icons'
import type { Label } from '@/types/annotations'
import type { useMaskSettings } from './panel-state'

const COLORS = {
  purple: { icon: 'text-purple-600', intro: 'bg-purple-50 border-purple-200 text-purple-800', field: 'focus:border-purple-600 focus:ring-purple-600', control: 'accent-purple-600', on: 'bg-purple-600 text-white', button: 'text-white bg-purple-600 hover:bg-purple-700' },
  blue: { icon: 'text-blue-600', intro: 'bg-blue-50 border-blue-200 text-blue-800', field: 'focus:border-blue-600 focus:ring-blue-600', control: 'accent-blue-600', on: 'bg-blue-600 text-white', button: 'text-white bg-blue-600 hover:bg-blue-700' },
  orange: { icon: 'text-orange-600', intro: 'bg-orange-50 border-orange-200 text-orange-900', field: 'focus:border-orange-600 focus:ring-orange-600', control: 'accent-orange-600', on: 'bg-orange-700 text-white', button: 'text-white bg-orange-700 hover:bg-orange-800' },
  violet: { icon: 'text-violet-600', intro: 'bg-violet-50 border-violet-200 text-violet-800', field: 'focus:border-violet-600 focus:ring-violet-600', control: 'accent-violet-600', on: 'bg-violet-600 text-white', button: 'text-white bg-violet-600 hover:bg-violet-700' },
  cyan: { icon: 'text-cyan-700', intro: 'bg-cyan-50 border-cyan-200 text-cyan-900', field: 'focus:border-cyan-700 focus:ring-cyan-700', control: 'accent-cyan-700', on: 'bg-cyan-700 text-white', button: 'text-white bg-cyan-700 hover:bg-cyan-800' },
  teal: { icon: 'text-teal-700', intro: 'bg-teal-50 border-teal-200 text-teal-900', field: 'focus:border-teal-700 focus:ring-teal-700', control: 'accent-teal-700', on: 'bg-teal-700 text-white', button: 'text-white bg-teal-700 hover:bg-teal-800' },
  indigo: { icon: 'text-indigo-600', intro: 'bg-indigo-50 border-indigo-200 text-indigo-800', field: 'focus:border-indigo-600 focus:ring-indigo-600', control: 'accent-indigo-600', on: 'bg-indigo-600 text-white', button: 'text-white bg-indigo-600 hover:bg-indigo-700' },
  primary: { icon: 'text-gray-900', intro: '', field: '', control: '', on: 'bg-primary text-primary-foreground', button: 'text-primary-foreground bg-primary hover:bg-primary-hover' },
}
export type PanelColor = keyof typeof COLORS
type Icon = ComponentType<{ className?: string }>

interface PanelProps {
  color: PanelColor
  icon: Icon
  title: string
  /** What the tool does, behind the question mark. */
  intro: ReactNode
  onClose: () => void
  /** Always in view below the rest. */
  footer?: ReactNode
  children: ReactNode
}

export function Panel({ color, icon: Icon, title, intro, onClose, footer, children }: PanelProps) {
  const [isExplained, setIsExplained] = useState(false)
  const introId = useId()
  return (
    <section aria-label={title} className="flex flex-col h-full">
      <div className="shrink-0 px-4 py-3 border-b border-gray-200 flex items-center gap-2">
        <Icon className={`w-5 h-5 ${COLORS[color].icon}`} />
        <h2 className="text-lg font-semibold text-gray-900">{title}</h2>
        <button
          onClick={() => setIsExplained(!isExplained)} aria-expanded={isExplained} aria-controls={introId} title="What it does" aria-label={`What ${title} does`}
          className="p-1 rounded hover:bg-gray-100 transition-colors text-gray-500 hover:text-gray-900"
        >
          <HelpCircle className="w-4 h-4" />
        </button>
        <span className="flex-1" />
        <button onClick={onClose} className="p-1 rounded hover:bg-gray-100 transition-colors text-gray-600 hover:text-gray-900" title="Close" aria-label={`Close ${title}`}><X className="w-5 h-5" /></button>
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-5">
        <p id={introId} hidden={!isExplained} className={`text-sm border rounded-lg p-3 ${COLORS[color].intro}`}>{intro}</p>
        {children}
      </div>
      {footer && <div className="shrink-0 px-4 py-3 border-t border-gray-200">{footer}</div>}
    </section>
  )
}

interface RunButtonProps {
  color: PanelColor
  icon: Icon
  /** What it is doing, while it does. */
  busy?: string | false
  /** Why it cannot run, shown below the button. */
  blocked?: string | false
  onClick: () => void
  children: ReactNode
}

export function RunButton({ color, icon: Icon, busy, blocked, onClick, children }: RunButtonProps) {
  const hint = useId()
  return (
    <div>
      <button
        type="button" onClick={onClick} disabled={!!busy || !!blocked} aria-describedby={blocked ? hint : undefined}
        className={`w-full h-10 px-4 rounded-md text-sm font-medium flex items-center justify-center gap-2 transition-colors ${COLORS[color].button} disabled:bg-gray-200 disabled:text-gray-600 disabled:cursor-not-allowed`}
      >
        {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Icon className="w-4 h-4" />}
        {busy || children}
      </button>
      {blocked && !busy && <p id={hint} className="text-xs text-gray-600 text-center mt-2">{blocked}</p>}
    </div>
  )
}

const fieldClass = (color: PanelColor) => `w-full px-3 py-2 bg-white border border-gray-300 rounded-lg text-gray-900 placeholder-gray-500 focus:outline-none focus:ring-1 ${COLORS[color].field}`

interface FieldProps {
  color: PanelColor
  name: string
  hint?: string
  disabled?: boolean
}

export function TextField({ color, name, hint, disabled, field, value, onChange, onEnter, placeholder, presets }: FieldProps & {
  field?: Ref<HTMLInputElement>
  value: string; onChange: (value: string) => void; onEnter: () => void; placeholder: string
  /** Common answers, to be chosen with one click. */
  presets?: string[]
}) {
  const id = useId()
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium text-gray-700 mb-2">{name}</label>
      <input
        ref={field} id={id} type="text" value={value} onChange={event => onChange(event.target.value)} placeholder={placeholder} className={fieldClass(color)}
        // Not disabled, which would take the focus away
        readOnly={disabled}
        onKeyDown={event => {
          if (event.key === 'Enter' && !disabled && !event.nativeEvent.isComposing) onEnter()
          // Back to the shortcuts of the page
          else if (event.key === 'Escape') event.currentTarget.blur()
        }}
      />
      {hint && <p className="mt-1 text-xs text-gray-600">{hint}</p>}
      {presets && (
        <div className="mt-2 flex flex-wrap gap-1">
          {presets.map(preset => (
            <button key={preset} type="button" onClick={() => onChange(preset)} disabled={disabled} className="px-2 py-1 text-xs bg-gray-100 hover:bg-gray-200 text-gray-700 rounded transition-colors disabled:opacity-50">{preset}</button>
          ))}
        </div>
      )}
    </div>
  )
}

export function LabelField({ color, name, hint, disabled, labels, value, onChange }: FieldProps & { labels: Label[]; value: string; onChange: (labelId: string) => void }) {
  const id = useId()
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium text-gray-700 mb-2">{name}</label>
      <div className="flex items-center gap-2">
        <span className="w-4 h-4 shrink-0 rounded border border-gray-400/50" style={{ backgroundColor: labels.find(l => l.id === value)?.color }} />
        <select id={id} value={value} onChange={event => onChange(event.target.value)} disabled={disabled} className={fieldClass(color)}>
          <option value="">Select a label...</option>
          {labels.map(label => <option key={label.id} value={label.id}>{label.name}</option>)}
        </select>
      </div>
      {hint && <p className="mt-1 text-xs text-gray-600">{hint}</p>}
    </div>
  )
}

export function Slider({ color, name, hint, disabled, value, onChange, min = 0, max = 1, step = 0.05 }: FieldProps & { value: number; onChange: (value: number) => void; min?: number; max?: number; step?: number }) {
  const id = useId()
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium text-gray-700 mb-2">{name}</label>
      <input id={id} type="range" min={min} max={max} step={step} value={value} onChange={event => onChange(+event.target.value)} disabled={disabled} className={`block w-full cursor-pointer ${COLORS[color].control}`} />
      {hint && <p className="mt-1 text-xs text-gray-600">{hint}</p>}
    </div>
  )
}

export function Switch({ color, name, disabled, value, onChange }: FieldProps & { value: boolean; onChange: (value: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={value} onClick={() => onChange(!value)} disabled={disabled} className="w-full flex items-center justify-between gap-2 text-left text-sm font-medium text-gray-700 rounded">
      {name}
      <span className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${value ? COLORS[color].on : 'bg-gray-400'}`}>
        <span className={`absolute top-[3px] h-3.5 w-3.5 rounded-full bg-knob shadow-sm transition-all duration-200 ${value ? 'left-[19px]' : 'left-[3px]'}`} />
      </span>
    </button>
  )
}

/** Side by side, with the explanation of the chosen one only. */
export function Choices<T extends string>({ color, name, disabled, options, value, onChange }: FieldProps & { options: ReadonlyArray<{ value: T; name: string; description: string }>; value: T; onChange: (value: T) => void }) {
  const group = useId()
  return (
    <fieldset disabled={disabled}>
      <legend className="text-sm font-medium text-gray-700 mb-2">{name}</legend>
      <div className="flex gap-1 rounded-lg bg-gray-100 p-1 dark:bg-canvas">
        {options.map(option => {
          const isOn = value === option.value
          return (
            <label
              key={option.value} title={option.description}
              className={`flex-1 px-1.5 py-1.5 rounded-md text-xs font-medium text-center cursor-pointer transition-colors has-focus-visible:outline-2 has-focus-visible:outline-offset-1 has-focus-visible:outline-tint ${isOn ? COLORS[color].on : 'text-gray-700 hover:bg-white hover:text-gray-900'}`}
            >
              <input type="radio" name={group} checked={isOn} onChange={() => onChange(option.value)} className="sr-only" />
              {option.name}
            </label>
          )
        })}
      </div>
      <p className="mt-1.5 text-xs text-gray-600">{options.find(option => option.value === value)?.description}</p>
    </fieldset>
  )
}

export function MaskSettings({ color, disabled, settings, change }: Pick<FieldProps, 'color' | 'disabled'> & Pick<ReturnType<typeof useMaskSettings>, 'settings' | 'change'>) {
  const { threshold, maskThreshold, isSimplified, tolerance } = settings
  const common = { color, disabled }
  return (
    <div className="space-y-4">
      <Slider {...common} name={`Detection Threshold: ${threshold.toFixed(2)}`} hint="Higher values = more confident detections (fewer results)" value={threshold} onChange={threshold => change({ threshold })} />
      <Slider {...common} name={`Mask Threshold: ${maskThreshold.toFixed(2)}`} hint="Controls segmentation mask precision" value={maskThreshold} onChange={maskThreshold => change({ maskThreshold })} />
      <Switch {...common} name="Polygon Simplification" value={isSimplified} onChange={isSimplified => change({ isSimplified })} />
      {isSimplified
        ? <Slider {...common} name={`Tolerance: ${tolerance.toFixed(1)}`} hint="Reduces polygon points (higher = simpler polygons)" min={0.1} max={10} step={0.1} value={tolerance} onChange={tolerance => change({ tolerance })} />
        : <p className="text-xs text-gray-600">Off: polygons have full detail</p>}
    </div>
  )
}
