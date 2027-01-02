import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Choice } from '@/components/ui/Choice'
import { actionClass } from '@/components/ui/dropdown-class'
import { Check, Edit3, Pentagon, Trash2 } from '@/components/ui/icons'
import { onMenuKeyDown, usePopover } from '@/hooks/usePopover'
import { shortcutFor } from '@/lib/shortcuts'
import { fewerPoints, isPolygon, SIMPLIFY_LEVELS } from '@/lib/simplify'
import type { Annotation, AttributeValue, Label, LabelAttributeDefinition, PolygonAnnotation } from '@/types/annotations'
import type { Point } from './geometry'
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

const Swatch = ({ color }: { color: string }) => <span className="size-2.5 rounded-xs shrink-0" style={{ backgroundColor: color }} />

const SIMPLER: Array<[name: string, tolerance: number]> = [['Simplify', SIMPLIFY_LEVELS[0].tolerance], ['Simplify more', SIMPLIFY_LEVELS[2].tolerance]]

/** The outline with fewer points, where that makes a difference. */
function simplerOutlines(annotation: Annotation) {
  if (!isPolygon(annotation)) return []
  let fewest = annotation.points.length
  return SIMPLER.flatMap(([name, tolerance]) => {
    const fewer = fewerPoints(annotation.points, tolerance)
    if (!fewer || fewer.length >= fewest) return []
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
    <div ref={element} className="floating w-60 overflow-hidden text-sm">
      {isEditing ? (
        <DefinedAttributes
          definitions={definitions} attributes={annotation.attributes ?? {}} onCancel={() => setIsEditing(false)}
          onSave={attributes => {
            onAttributesChange(annotation.id, attributes)
            onClose()
          }}
        />
      ) : (
        <div role="menu" aria-label={`Annotation ${label?.name ?? ''}`} className="pb-1"
          onKeyDown={event => {
            const shortcut = shortcutFor(event)
            if (typeof shortcut !== 'number' && shortcut !== 'delete') return onMenuKeyDown(event)
            // They are about the annotation of this menu, which need not be the selected one
            event.stopPropagation()
            if (shortcut === 'delete') remove()
            else if (labels[shortcut]) choose(labels[shortcut].id)
          }}
        >
          <p className="mb-1 flex h-9 items-center gap-2.5 border-b border-rule px-3 font-medium text-gray-900">
            <Swatch color={label?.color || FALLBACK_COLOR} />
            <span className="truncate">{label?.name || 'Unknown'}</span>
          </p>
          {definitions.length > 0 && (
            <button ref={editItem} role="menuitem" onClick={() => setIsEditing(true)} className={actionClass()}>
              <Edit3 />
              Edit Attributes
              {attributeCount > 0 && <span className="type-figure ml-auto text-gray-600">{attributeCount}</span>}
            </button>
          )}
          <p id="change-label" className="type-column px-3 pb-1 pt-1.5 text-gray-600">Change Label</p>
          <div role="group" aria-labelledby="change-label" className="max-h-40 overflow-y-auto">
            {labels.map(({ id, name, color }, i) => {
              const isCurrent = id === annotation.labelId
              return (
                <button
                  key={id} role="menuitemradio" aria-checked={isCurrent} className={actionClass({ isChosen: isCurrent })}
                  aria-label={name} aria-keyshortcuts={i < 9 ? `${i + 1}` : undefined} onClick={() => choose(id)}
                >
                  <Swatch color={color} />
                  <span className="min-w-0 flex-1 truncate">{name}</span>
                  {i < 9 && <kbd className="type-figure grid size-5 shrink-0 place-items-center rounded-xs border border-rule text-gray-600">{i + 1}</kbd>}
                  {isCurrent ? <Check className="text-brand-600" /> : <span className="w-4 shrink-0" />}
                </button>
              )
            })}
          </div>
          {simpler.length > 0 && (
            <div className="mt-1 border-t border-rule pt-1">
              {simpler.map(({ name, points }) => (
                <button
                  key={name} role="menuitem" className={actionClass()} title="Leave out points that hardly change the outline"
                  onClick={() => { onUpdate([{ ...annotation, points } as PolygonAnnotation]); onClose() }}
                >
                  <Pentagon />
                  {name}
                  <span className="type-figure ml-auto whitespace-nowrap text-gray-600">{(annotation as PolygonAnnotation).points.length} → {points.length} points</span>
                </button>
              ))}
            </div>
          )}
          <div className="mt-1 border-t border-rule pt-1">
            <button role="menuitem" onClick={remove} className={actionClass({ isDanger: true })}>
              <Trash2 />
              Delete
            </button>
          </div>
        </div>
      )}
    </div>,
    document.body,
  )
}

const fieldClass = 'w-full px-2 py-1 text-xs bg-white border border-(--control-line) rounded-xs focus:outline-none focus:border-brand-600 focus:ring-1 focus:ring-brand-600'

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
      <Choice
        isSmall isWide label={name} value={text} placeholder="Not set"
        onChange={next => onChange(next === '' ? undefined : type === 'boolean' && next !== text ? next === 'true' : next)}
        options={[{ value: '', name: 'Not set' }, ...choices.map(([value, name]) => ({ value, name }))]}
      />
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
  useLayoutEffect(() => form.current!.querySelector<HTMLElement>('input, button')?.focus({ preventScroll: true }), [])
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
        <button type="button" onClick={onCancel} className="px-2 py-1 text-gray-700 hover:bg-band rounded-xs">Cancel</button>
        <button type="submit" className="px-2 py-1 bg-primary text-primary-foreground rounded-xs hover:bg-primary-hover">Save</button>
      </div>
    </form>
  )
}
