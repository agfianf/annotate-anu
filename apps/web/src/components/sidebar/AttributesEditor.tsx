import { useState } from 'react'
import { Choice } from '@/components/ui/Choice'
import { Floating } from '@/components/ui/Floating'
import { Check, Plus, Trash2, X } from '@/components/ui/icons'
import type { AttributeValue } from '@/types/annotations'

type ValueType = 'text' | 'number' | 'boolean'
interface Line { id: number; name: string; type: ValueType; value: AttributeValue }

const typeOf = (value: AttributeValue): ValueType => typeof value === 'boolean' ? 'boolean' : typeof value === 'number' ? 'number' : 'text'

function convert(value: AttributeValue, type: ValueType): AttributeValue {
  if (type === 'boolean') return typeof value === 'string' ? value === 'true' : Boolean(value)
  if (type === 'number') return Number.isFinite(parseFloat(String(value))) ? parseFloat(String(value)) : 0
  return String(value)
}

const fieldClass = 'min-w-0 px-1.5 py-1 text-xs rounded-xs border border-(--control-line) bg-white text-gray-800 focus:border-brand-600 focus:outline-none focus:ring-1 focus:ring-brand-600'

interface AttributesEditorProps {
  attributes: Record<string, AttributeValue>
  anchor: HTMLElement
  onSave: (attributes: Record<string, AttributeValue>) => void
  onClose: () => void
}

/** Names and values of an annotation's attributes, to be edited freely. */
export function AttributesEditor({ attributes, anchor, onSave, onClose }: AttributesEditorProps) {
  const [lines, setLines] = useState<Line[]>(() => Object.entries(attributes).map(([name, value], id) => ({ id, name, value, type: typeOf(value) })))
  const change = (id: number, patch: Partial<Line>) => setLines(lines.map(line => line.id === id ? { ...line, ...patch } : line))
  const names = lines.map(line => line.name.trim()).filter(Boolean)
  const isRepeated = new Set(names).size < names.length

  return (
    <Floating anchor={anchor} onClose={onClose} role="dialog" aria-label="Attributes" className="w-74">
      <form
        className="flex min-h-0 flex-col"
        onSubmit={event => {
          event.preventDefault()
          if (!isRepeated) onSave(Object.fromEntries(lines.filter(line => line.name.trim()).map(line => [line.name.trim(), line.value])))
        }}
      >
        <div className="flex shrink-0 items-center justify-between px-3 py-2 border-b border-rule">
          <h3 className="text-xs font-medium text-gray-800">Attributes</h3>
          <button type="button" onClick={onClose} className="p-0.5 rounded-xs text-gray-600 hover:bg-band" title="Close" aria-label="Close"><X className="w-3.5 h-3.5" /></button>
        </div>
        <div className="min-h-0 max-h-64 space-y-2 overflow-y-auto p-3">
          {lines.length === 0 && <p className="text-xs text-gray-600 text-center py-2">No attributes yet</p>}
          {lines.map(({ id, name, type, value }, i) => (
            <div key={id} className="flex gap-1.5 items-center">
              <input type="text" autoFocus={!name} placeholder="Key" aria-label={`Name of attribute ${i + 1}`} value={name} onChange={event => change(id, { name: event.target.value })} className={`w-20 ${fieldClass}`} />
              <Choice
                isSmall label={`Type of attribute ${i + 1}`} value={type} className="w-[76px] shrink-0"
                onChange={next => change(id, { type: next as ValueType, value: convert(value, next as ValueType) })}
                options={[{ value: 'text', name: 'Text' }, { value: 'number', name: 'Num' }, { value: 'boolean', name: 'Bool' }]}
              />
              {type === 'boolean' ? (
                <Choice isSmall isWide label={`Value of attribute ${i + 1}`} value={String(value)} onChange={next => change(id, { value: next === 'true' })} className="flex-1" options={[{ value: 'true', name: 'True' }, { value: 'false', name: 'False' }]} />
              ) : type === 'number' ? (
                // Uncontrolled, so that "-" and "1." can be typed on the way to a number
                <input type="number" step="any" placeholder="Value" aria-label={`Value of attribute ${i + 1}`} defaultValue={String(value)} onChange={event => change(id, { value: convert(event.target.value, 'number') })} className={`flex-1 ${fieldClass}`} />
              ) : (
                <input type="text" placeholder="Value" aria-label={`Value of attribute ${i + 1}`} value={String(value)} onChange={event => change(id, { value: event.target.value })} className={`flex-1 ${fieldClass}`} />
              )}
              <button type="button" onClick={() => setLines(lines.filter(line => line.id !== id))} className="p-1 rounded-xs text-gray-600 hover:text-red-700 hover:bg-red-50" title="Remove attribute" aria-label={`Remove attribute ${name || i + 1}`}><Trash2 className="w-3.5 h-3.5" /></button>
            </div>
          ))}
          <button
            type="button" onClick={() => setLines([...lines, { id: Math.max(-1, ...lines.map(line => line.id)) + 1, name: '', value: '', type: 'text' }])}
            className="w-full py-1.5 text-xs font-medium rounded-xs transition-colors text-brand-800 hover:bg-brand-50 flex items-center justify-center gap-1 border border-dashed border-brand-500"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Attribute
          </button>
          {isRepeated && <p role="alert" className="text-xs text-red-700">Two attributes have the same name</p>}
        </div>
        <div className="flex shrink-0 gap-2 px-3 py-2 border-t border-rule text-xs font-medium">
          <button type="button" onClick={onClose} className="flex-1 py-1.5 rounded-xs transition-colors text-gray-700 hover:bg-band">Cancel</button>
          <button type="submit" disabled={isRepeated} className="flex-1 py-1.5 rounded-xs transition-colors bg-primary hover:bg-primary-hover disabled:opacity-50 text-primary-foreground flex items-center justify-center gap-1"><Check className="w-3.5 h-3.5" />Save</button>
        </div>
      </form>
    </Floating>
  )
}
