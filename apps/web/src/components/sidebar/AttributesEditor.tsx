import { useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, Plus, Trash2, X } from '@/components/ui/icons'
import { usePopover } from '@/hooks/usePopover'
import type { AttributeValue } from '@/types/annotations'

type ValueType = 'text' | 'number' | 'boolean'
interface Line { id: number; name: string; type: ValueType; value: AttributeValue }

const WIDTH = 296
const HEIGHT = 340
const MARGIN = 16

const typeOf = (value: AttributeValue): ValueType => typeof value === 'boolean' ? 'boolean' : typeof value === 'number' ? 'number' : 'text'

function convert(value: AttributeValue, type: ValueType): AttributeValue {
  if (type === 'boolean') return typeof value === 'string' ? value === 'true' : Boolean(value)
  if (type === 'number') return Number.isFinite(parseFloat(String(value))) ? parseFloat(String(value)) : 0
  return String(value)
}

/** Below the button it was opened with, or above it where the window ends. */
function besideAnchor(anchor: HTMLElement) {
  const { left, top, bottom } = anchor.getBoundingClientRect()
  return {
    left: Math.max(MARGIN, Math.min(left, innerWidth - WIDTH - MARGIN)),
    ...(bottom + HEIGHT > innerHeight ? { bottom: Math.max(MARGIN, innerHeight - top + 8) } : { top: bottom + 8 }),
  }
}

const fieldClass = 'min-w-0 px-1.5 py-1 text-xs rounded border border-gray-300 bg-white text-gray-800 focus:border-brand-600 focus:outline-none focus:ring-1 focus:ring-brand-600'

interface AttributesEditorProps {
  attributes: Record<string, AttributeValue>
  anchor: HTMLElement
  onSave: (attributes: Record<string, AttributeValue>) => void
  onClose: () => void
}

/** Names and values of an annotation's attributes, to be edited freely. */
export function AttributesEditor({ attributes, anchor, onSave, onClose }: AttributesEditorProps) {
  const element = usePopover(onClose, anchor)
  const [position] = useState(() => besideAnchor(anchor))
  const [lines, setLines] = useState<Line[]>(() => Object.entries(attributes).map(([name, value], id) => ({ id, name, value, type: typeOf(value) })))
  const change = (id: number, patch: Partial<Line>) => setLines(lines.map(line => line.id === id ? { ...line, ...patch } : line))
  const names = lines.map(line => line.name.trim()).filter(Boolean)
  const isRepeated = new Set(names).size < names.length

  return createPortal(
    <div ref={element} role="dialog" aria-label="Attributes" className="even-borders fixed z-[9999] bg-white rounded-lg shadow-2xl border border-gray-200" style={{ width: WIDTH, ...position }}>
      <form
        onSubmit={event => {
          event.preventDefault()
          if (!isRepeated) onSave(Object.fromEntries(lines.filter(line => line.name.trim()).map(line => [line.name.trim(), line.value])))
        }}
      >
        <div className="flex items-center justify-between px-3 py-2 border-b border-gray-200">
          <h3 className="text-xs font-medium text-gray-800">Attributes</h3>
          <button type="button" onClick={onClose} className="p-0.5 rounded text-gray-600 hover:bg-gray-100" title="Close" aria-label="Close"><X className="w-3.5 h-3.5" /></button>
        </div>
        <div className="p-3 space-y-2 max-h-64 overflow-y-auto">
          {lines.length === 0 && <p className="text-xs text-gray-600 text-center py-2">No attributes yet</p>}
          {lines.map(({ id, name, type, value }, i) => (
            <div key={id} className="flex gap-1.5 items-center">
              <input type="text" autoFocus={!name} placeholder="Key" aria-label={`Name of attribute ${i + 1}`} value={name} onChange={event => change(id, { name: event.target.value })} className={`w-20 ${fieldClass}`} />
              <select
                value={type} aria-label={`Type of attribute ${i + 1}`} className={`w-[68px] ${fieldClass}`}
                onChange={event => change(id, { type: event.target.value as ValueType, value: convert(value, event.target.value as ValueType) })}
              >
                <option value="text">Text</option>
                <option value="number">Num</option>
                <option value="boolean">Bool</option>
              </select>
              {type === 'boolean' ? (
                <select value={String(value)} aria-label={`Value of attribute ${i + 1}`} onChange={event => change(id, { value: event.target.value === 'true' })} className={`flex-1 ${fieldClass}`}>
                  <option value="true">True</option>
                  <option value="false">False</option>
                </select>
              ) : type === 'number' ? (
                // Uncontrolled, so that "-" and "1." can be typed on the way to a number
                <input type="number" step="any" placeholder="Value" aria-label={`Value of attribute ${i + 1}`} defaultValue={String(value)} onChange={event => change(id, { value: convert(event.target.value, 'number') })} className={`flex-1 ${fieldClass}`} />
              ) : (
                <input type="text" placeholder="Value" aria-label={`Value of attribute ${i + 1}`} value={String(value)} onChange={event => change(id, { value: event.target.value })} className={`flex-1 ${fieldClass}`} />
              )}
              <button type="button" onClick={() => setLines(lines.filter(line => line.id !== id))} className="p-1 rounded text-gray-600 hover:text-red-700 hover:bg-red-50" title="Remove attribute" aria-label={`Remove attribute ${name || i + 1}`}><Trash2 className="w-3.5 h-3.5" /></button>
            </div>
          ))}
          <button
            type="button" onClick={() => setLines([...lines, { id: Math.max(-1, ...lines.map(line => line.id)) + 1, name: '', value: '', type: 'text' }])}
            className="w-full py-1.5 text-xs font-medium rounded transition-colors text-brand-800 hover:bg-brand-50 flex items-center justify-center gap-1 border border-dashed border-brand-500"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Attribute
          </button>
          {isRepeated && <p role="alert" className="text-xs text-red-700">Two attributes have the same name</p>}
        </div>
        <div className="flex gap-2 px-3 py-2 border-t border-gray-200 text-xs font-medium">
          <button type="button" onClick={onClose} className="flex-1 py-1.5 rounded transition-colors text-gray-700 hover:bg-gray-100">Cancel</button>
          <button type="submit" disabled={isRepeated} className="flex-1 py-1.5 rounded transition-colors bg-primary hover:bg-primary-hover disabled:bg-gray-400 text-primary-foreground flex items-center justify-center gap-1"><Check className="w-3.5 h-3.5" />Save</button>
        </div>
      </form>
    </div>,
    document.body,
  )
}
