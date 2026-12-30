import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, Edit3, Pentagon, Trash2 } from '@/components/ui/icons'
import { onMenuKeyDown, usePopover } from '@/hooks/usePopover'
import { shortcutFor } from '@/lib/shortcuts'
import type { Annotation, AttributeValue, Label, LabelAttributeDefinition, PolygonAnnotation } from '@/types/annotations'
import { annotationBounds, simplified, type Point } from './geometry'
import { FALLBACK_COLOR } from './paint'
import { keepInside } from './placement'

type Attributes = Record<string, AttributeValue>

interface AnnotationContextMenuProps {
  annotation: Annotation
  label: Label | undefined
  labels: Label[]
  /** Where it was asked for, in the window. */
  position: Point
  onClose: () => void
  onDelete: (id: string) => void
  onUpdate: (annotations: Annotation[]) => void
  onLabelChange: (id: string, labelId: string) => void
  onAttributesChange: (id: string, attributes: Attributes) => void
}

const itemClass = 'w-full px-3 py-1.5 flex items-center gap-2 text-xs text-left transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-600'

const Swatch = ({ color }: { color: string }) => <span className="w-3 h-3 rounded-sm shrink-0 border border-gray-400/50" style={{ backgroundColor: color }} />

/** How far the outline may move, as a share of the diagonal of the shape. */
const SIMPLER: Array<[name: string, tolerance: number]> = [['Simplify', 0.002], ['Simplify more', 0.01]]

/** The outline with fewer points, where that makes a difference. */
function simplerOutlines(annotation: Annotation) {
  if (annotation.type !== 'polygon') return []
  const { points } = annotation as PolygonAnnotation
  const { width, height } = annotationBounds(annotation)
  let fewest = points.length
  return SIMPLER.flatMap(([name, tolerance]) => {
    const fewer = simplified(points, Math.hypot(width, height) * tolerance)
    if (fewer.length >= fewest) return []
    fewest = fewer.length
    return [{ name, points: fewer }]
  })
}

/** What the right mouse button offers for an annotation. */
export function AnnotationContextMenu({ annotation, label, labels, position, onClose, onDelete, onUpdate, onLabelChange, onAttributesChange }: AnnotationContextMenuProps) {
  const [isEditing, setIsEditing] = useState(false)
  const element = usePopover(isEditing ? () => setIsEditing(false) : onClose)
  useLayoutEffect(() => {
    const { style, offsetWidth, offsetHeight } = element.current!
    const { x, y } = keepInside(position, { width: offsetWidth, height: offsetHeight }, { width: innerWidth, height: innerHeight })
    style.setProperty('left', `${x}px`)
    style.setProperty('top', `${y}px`)
  }, [element, position, isEditing])
  // Back from the attributes the field that had the focus is gone, and keys would go to the shape that is selected on the canvas
  const editItem = useRef<HTMLButtonElement>(null)
  const wasEditing = useRef(false)
  useLayoutEffect(() => {
    if (wasEditing.current && !isEditing) editItem.current?.focus({ preventScroll: true })
    wasEditing.current = isEditing
  }, [isEditing])

  const choose = (labelId: string) => {
    if (labelId !== annotation.labelId) onLabelChange(annotation.id, labelId)
    onClose()
  }
  const remove = () => {
    onDelete(annotation.id)
    onClose()
  }
  const simpler = useMemo(() => simplerOutlines(annotation), [annotation])
  const definitions = label?.attributeDefinitions ?? []
  const attributeCount = Object.keys(annotation.attributes ?? {}).length
  return createPortal(
    <div ref={element} className="even-borders fixed z-[9999] w-56 rounded-lg shadow-xl border border-gray-200 bg-white overflow-hidden">
      {isEditing ? (
        <DefinedAttributes
          definitions={definitions} attributes={annotation.attributes ?? {}} onCancel={() => setIsEditing(false)}
          onSave={attributes => {
            onAttributesChange(annotation.id, attributes)
            onClose()
          }}
        />
      ) : (
        <div role="menu" aria-label={`Annotation ${label?.name ?? ''}`} className="py-1"
          onKeyDown={event => {
            const shortcut = shortcutFor(event)
            if (typeof shortcut !== 'number' && shortcut !== 'delete') return onMenuKeyDown(event)
            // They are about the annotation of this menu, which need not be the selected one
            event.stopPropagation()
            if (shortcut === 'delete') remove()
            else if (labels[shortcut]) choose(labels[shortcut].id)
          }}
        >
          <p className="px-3 py-1.5 flex items-center gap-2 text-xs font-medium text-gray-800 border-b border-gray-200">
            <Swatch color={label?.color || FALLBACK_COLOR} />
            <span className="truncate">{label?.name || 'Unknown'}</span>
          </p>
          {definitions.length > 0 && (
            <button ref={editItem} role="menuitem" onClick={() => setIsEditing(true)} className={`${itemClass} text-gray-700 hover:bg-gray-100`}>
              <Edit3 className="w-3.5 h-3.5" />
              Edit Attributes
              {attributeCount > 0 && <span className="ml-auto px-1.5 bg-purple-100 text-purple-800 rounded">{attributeCount}</span>}
            </button>
          )}
          <p id="change-label" className="px-3 pt-2 pb-1 text-xs text-gray-600 font-medium">Change Label</p>
          <div role="group" aria-labelledby="change-label" className="max-h-40 overflow-y-auto">
            {labels.map(({ id, name, color }, i) => {
              const isCurrent = id === annotation.labelId
              return (
                <button
                  key={id} role="menuitemradio" aria-checked={isCurrent} className={`${itemClass} ${isCurrent ? 'bg-brand-50 text-brand-800' : 'text-gray-700 hover:bg-gray-100'}`}
                  aria-label={name} aria-keyshortcuts={i < 9 ? `${i + 1}` : undefined} onClick={() => choose(id)}
                >
                  <Swatch color={color} />
                  <span className="truncate">{name}</span>
                  <span className="ml-auto shrink-0 flex items-center gap-1.5">
                    {isCurrent && <Check className="w-3.5 h-3.5" />}
                    {i < 9 && <kbd className="min-w-4 text-center font-sans text-gray-600">{i + 1}</kbd>}
                  </span>
                </button>
              )
            })}
          </div>
          {simpler.length > 0 && (
            <div className="mt-1 border-t border-gray-200">
              {simpler.map(({ name, points }) => (
                <button
                  key={name} role="menuitem" className={`${itemClass} text-gray-700 hover:bg-gray-100`} title="Leave out points that hardly change the outline"
                  onClick={() => { onUpdate([{ ...annotation, points } as PolygonAnnotation]); onClose() }}
                >
                  <Pentagon className="w-3.5 h-3.5" />
                  {name}
                  <span className="ml-auto text-gray-600 tabular-nums whitespace-nowrap">{(annotation as PolygonAnnotation).points.length} → {points.length} points</span>
                </button>
              ))}
            </div>
          )}
          <button role="menuitem" onClick={remove} className={`${itemClass} mt-1 border-t border-gray-200 text-red-700 hover:bg-red-50`}>
            <Trash2 className="w-3.5 h-3.5" />
            Delete
          </button>
        </div>
      )}
    </div>,
    document.body,
  )
}

const fieldClass = 'w-full px-2 py-1 text-xs bg-white border border-gray-300 rounded focus:outline-none focus:border-brand-600 focus:ring-1 focus:ring-brand-600'

function AttributeField({ definition: { name, type, options, min, max }, value, onChange }: { definition: LabelAttributeDefinition; value: AttributeValue | undefined; onChange: (value: AttributeValue | undefined) => void }) {
  const text = value === undefined ? '' : String(value)
  if (type === 'number') {
    return <input type="number" step="any" min={min} max={max} value={text} onChange={event => onChange(event.target.value === '' ? undefined : +event.target.value)} className={fieldClass} />
  }
  if (type === 'boolean' || (type === 'select' && options?.length)) {
    const choices = type === 'boolean' ? [['true', 'Yes'], ['false', 'No']] : options!.map(option => [option, option])
    // A value from before the options were changed stays until another is chosen
    if (text && !choices.some(([value]) => value === text)) choices.push([text, text])
    return (
      <select value={text} onChange={({ target }) => onChange(target.value === '' ? undefined : type === 'boolean' && target.value !== text ? target.value === 'true' : target.value)} className={fieldClass}>
        <option value="">Not set</option>
        {choices.map(([value, name]) => <option key={value} value={value}>{name}</option>)}
      </select>
    )
  }
  return <input type="text" value={text} placeholder={`Enter ${name}...`} onChange={event => onChange(event.target.value || undefined)} className={fieldClass} />
}

/** The attributes the label asks for. Others the annotation has are kept. */
function DefinedAttributes({ definitions, attributes, onSave, onCancel }: { definitions: LabelAttributeDefinition[]; attributes: Attributes; onSave: (attributes: Attributes) => void; onCancel: () => void }) {
  const [values, setValues] = useState<Record<string, AttributeValue | undefined>>(attributes)
  const save = () => onSave(Object.fromEntries(Object.entries(values).filter((entry): entry is [string, AttributeValue] => entry[1] !== undefined && entry[1] !== '')))
  // The menu item that opened this is gone, and without the focus here what is typed would go to the canvas
  const form = useRef<HTMLFormElement>(null)
  useLayoutEffect(() => form.current!.querySelector<HTMLElement>('input, select, button')?.focus({ preventScroll: true }), [])
  return (
    <form ref={form} role="dialog" aria-label="Edit Attributes" className="p-3 space-y-3" onSubmit={event => { event.preventDefault(); save() }}>
      <h3 className="text-xs font-semibold text-gray-800">Edit Attributes</h3>
      <div className="space-y-2 max-h-60 overflow-y-auto p-0.5 -m-0.5">
        {definitions.map(definition => (
          <label key={definition.id} className="block space-y-0.5 text-xs text-gray-700" title={definition.description}>
            {definition.name}
            <AttributeField definition={definition} value={values[definition.name]} onChange={value => setValues({ ...values, [definition.name]: value })} />
          </label>
        ))}
      </div>
      <div className="flex justify-end gap-1.5 text-xs">
        <button type="button" onClick={onCancel} className="px-2 py-1 text-gray-700 hover:bg-gray-100 rounded">Cancel</button>
        <button type="submit" className="px-2 py-1 bg-primary text-primary-foreground rounded hover:bg-primary-hover">Save</button>
      </div>
    </form>
  )
}
