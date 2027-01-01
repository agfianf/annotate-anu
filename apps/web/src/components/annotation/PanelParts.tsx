/** What the panels of the AI tools are made of. */

import { useId, useState, type ComponentType, type ReactNode, type Ref } from 'react'
import Toggle from '@/components/Toggle'
import { Button } from '@/components/ui/button'
import { HelpCircle, Loader2, X } from '@/components/ui/icons'
import type { Label } from '@/types/annotations'
import type { useMaskSettings } from './panel-state'

type Icon = ComponentType<{ className?: string }>

interface PanelProps {
  icon: Icon
  title: string
  /** What the tool does, behind the question mark. */
  intro: ReactNode
  onClose: () => void
  /** Always in view below the rest. */
  footer?: ReactNode
  children: ReactNode
}

export function Panel({ icon: Icon, title, intro, onClose, footer, children }: PanelProps) {
  const [isExplained, setIsExplained] = useState(false)
  const introId = useId()
  return (
    <section aria-label={title} className="flex flex-col h-full">
      <div className="flex h-[46px] shrink-0 items-center gap-2 border-b border-rule bg-band pl-4 pr-2">
        <Icon className="size-4 text-gray-600" />
        <h2 className="type-column text-gray-600">{title}</h2>
        <button
          onClick={() => setIsExplained(!isExplained)} aria-expanded={isExplained} aria-controls={introId} title="What it does" aria-label={`What ${title} does`}
          className="rounded-xs p-1 text-gray-600 transition-colors hover:text-gray-900"
        >
          <HelpCircle className="w-4 h-4" />
        </button>
        <span className="flex-1" />
        <button onClick={onClose} className="rounded-xs p-1 text-gray-600 transition-colors hover:text-gray-900" title="Close" aria-label={`Close ${title}`}><X className="w-5 h-5" /></button>
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-5">
        <p id={introId} hidden={!isExplained} className="border-l-2 border-brand-500 pl-3 text-sm text-gray-700">{intro}</p>
        {children}
      </div>
      {footer && <div className="shrink-0 px-4 py-3 border-t border-rule">{footer}</div>}
    </section>
  )
}

interface RunButtonProps {
  icon: Icon
  /** What it is doing, while it does. */
  busy?: string | false
  /** Why it cannot run, shown below the button. */
  blocked?: string | false
  onClick: () => void
  children: ReactNode
}

export function RunButton({ icon: Icon, busy, blocked, onClick, children }: RunButtonProps) {
  const hint = useId()
  return (
    <div>
      <Button className="w-full" onClick={onClick} disabled={!!busy || !!blocked} aria-describedby={blocked ? hint : undefined}>
        {busy ? <Loader2 className="animate-spin" /> : <Icon />}
        {busy || children}
      </Button>
      {blocked && !busy && <p id={hint} className="text-xs text-gray-600 text-center mt-2">{blocked}</p>}
    </div>
  )
}

interface FieldProps {
  name: string
  hint?: string
  disabled?: boolean
}

export function TextField({ name, hint, disabled, field, value, onChange, onEnter, placeholder, presets }: FieldProps & {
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
        ref={field} id={id} type="text" value={value} onChange={event => onChange(event.target.value)} placeholder={placeholder} className="field"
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
            <button key={preset} type="button" onClick={() => onChange(preset)} disabled={disabled} className="px-2 py-1 text-xs rounded-xs border border-(--control-line) text-gray-700 transition-colors hover:bg-band disabled:opacity-50">{preset}</button>
          ))}
        </div>
      )}
    </div>
  )
}

export function LabelField({ name, hint, disabled, labels, value, onChange }: FieldProps & { labels: Label[]; value: string; onChange: (labelId: string) => void }) {
  const id = useId()
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium text-gray-700 mb-2">{name}</label>
      <div className="flex items-center gap-2">
        <span className="size-4 shrink-0 rounded-xs border border-gray-400/50" style={{ backgroundColor: labels.find(l => l.id === value)?.color }} />
        <select id={id} value={value} onChange={event => onChange(event.target.value)} disabled={disabled} className="field">
          <option value="">Select a label...</option>
          {labels.map(label => <option key={label.id} value={label.id}>{label.name}</option>)}
        </select>
      </div>
      {hint && <p className="mt-1 text-xs text-gray-600">{hint}</p>}
    </div>
  )
}

export function Slider({ name, hint, disabled, value, onChange, min = 0, max = 1, step = 0.05 }: FieldProps & { value: number; onChange: (value: number) => void; min?: number; max?: number; step?: number }) {
  const id = useId()
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium text-gray-700 mb-2">{name}</label>
      <input id={id} type="range" min={min} max={max} step={step} value={value} onChange={event => onChange(+event.target.value)} disabled={disabled} className="block w-full cursor-pointer accent-brand-600" />
      {hint && <p className="mt-1 text-xs text-gray-600">{hint}</p>}
    </div>
  )
}

export function Switch({ name, disabled, value, onChange }: FieldProps & { value: boolean; onChange: (value: boolean) => void }) {
  const id = useId()
  return (
    <div className="flex items-center gap-2 text-sm font-medium text-gray-700">
      <label htmlFor={id} className={`flex-1 ${disabled ? 'cursor-not-allowed' : 'cursor-pointer'}`}>{name}</label>
      <Toggle id={id} size="sm" aria-label={name} checked={value} onChange={onChange} disabled={disabled} />
    </div>
  )
}

/** Side by side, with the explanation of the chosen one only. */
export function Choices<T extends string>({ name, disabled, options, value, onChange }: FieldProps & { options: ReadonlyArray<{ value: T; name: string; description: string }>; value: T; onChange: (value: T) => void }) {
  const group = useId()
  return (
    <fieldset disabled={disabled}>
      <legend className="text-sm font-medium text-gray-700 mb-2">{name}</legend>
      <div className="flex divide-x divide-(--control-line) rounded-xs border border-(--control-line)">
        {options.map(option => {
          const isOn = value === option.value
          return (
            <label
              key={option.value} title={option.description}
              className={`flex-1 px-1.5 py-2 text-xs font-medium text-center cursor-pointer transition-colors has-focus-visible:outline-2 has-focus-visible:outline-offset-1 has-focus-visible:outline-tint ${isOn ? 'bg-primary text-primary-foreground' : 'text-gray-700 hover:bg-band hover:text-gray-900'}`}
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

export function MaskSettings({ disabled, settings, change }: Pick<FieldProps, 'disabled'> & Pick<ReturnType<typeof useMaskSettings>, 'settings' | 'change'>) {
  const { threshold, maskThreshold, isSimplified, tolerance } = settings
  const common = { disabled }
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
