import { useId, useMemo, useRef, useState, useSyncExternalStore, type SubmitEvent } from 'react'
import toast from 'react-hot-toast'
import { ColorPickerPopup } from '@/components/ui/ColorPickerPopup'
import { Edit3, Trash2 } from '@/components/ui/icons'
import { Modal } from '@/components/ui/Modal'
import type { AnnotationStore } from '@/lib/annotation-store'
import { getApiErrorMessage } from '@/lib/api-error'
import { PRESET_COLORS } from '@/lib/colors'
import { plural } from '@/lib/plural'
import type { Annotation, Label } from '@/types/annotations'
import { dialogButton, dialogSelect } from './dialog-styles'

/** The palette goes round the colour wheel, so labels made one after another take every seventh colour. */
const DISTINCT_COLORS = PRESET_COLORS.map((_, i) => PRESET_COLORS[i * 7 % PRESET_COLORS.length])

function unusedColor(labels: Label[]): string {
  const used = new Set(labels.map(label => label.color.toLowerCase()))
  return DISTINCT_COLORS.find(color => !used.has(color)) ?? DISTINCT_COLORS[labels.length % DISTINCT_COLORS.length]
}

interface LabelManagerProps {
  labels: Label[]
  store: AnnotationStore
  onClose: () => void
  onAdd: (label: Label) => Promise<void>
  onUpdate: (label: Label) => Promise<void>
  onRemove: (labelId: string) => Promise<void>
  onDeleteAnnotations: (annotations: Annotation[]) => void
  onRelabel: (annotations: Annotation[], labelId: string) => void
}

export function LabelManager({ labels, store, onClose, onAdd, onUpdate, onRemove, onDeleteAnnotations, onRelabel }: LabelManagerProps) {
  const [editing, setEditing] = useState<Label | null>(null)
  const [deleting, setDeleting] = useState<Label | null>(null)
  const annotations = useSyncExternalStore(store.subscribe, () => store.all())
  const byLabel = useMemo(() => {
    const groups = new Map<string, Annotation[]>()
    for (const a of annotations) {
      const group = groups.get(a.labelId)
      if (group) group.push(a)
      else groups.set(a.labelId, [a])
    }
    return groups
  }, [annotations])
  const isLast = labels.length === 1 && annotations.length > 0

  const remove = async (label: Label) => {
    if (byLabel.has(label.id)) {
      setDeleting(label)
      return
    }
    await onRemove(label.id)
    toast.success('Label deleted')
  }

  const save = async (name: string, color: string) => {
    try {
      if (editing) {
        await onUpdate({ ...editing, name, color })
        setEditing(null)
        toast.success('Label updated')
      } else {
        await onAdd({ id: Date.now().toString(), name, color, createdAt: Date.now() })
        toast.success('Label created')
      }
      return true
    } catch (error) {
      console.error('Failed to save label:', error)
      toast.error(getApiErrorMessage(error, 'Failed to save label'))
      return false
    }
  }

  if (deleting) {
    const affected = byLabel.get(deleting.id) ?? []
    return (
      <DeleteLabelDialog
        label={deleting} count={affected.length} others={labels.filter(l => l.id !== deleting.id)} onClose={() => setDeleting(null)}
        onConfirm={async target => {
          if (target) onRelabel(affected, target)
          else onDeleteAnnotations(affected)
          await onRemove(deleting.id)
          toast.success(`Deleted label and ${target ? 'reassigned' : 'deleted'} ${plural(affected.length, 'annotation')}`)
          setDeleting(null)
        }}
      />
    )
  }

  return (
    <Modal isOpen onClose={() => { if (labels.length > 0) onClose() }} showCloseButton={labels.length > 0} title={labels.length > 0 ? 'Labels' : 'Labels (Create one)'} maxWidth="md">
      <ul className="even-borders space-y-2">
        {labels.map(label => (
          <li key={label.id} className="flex items-center gap-2 p-2 glass rounded border border-gray-200/30">
            <span className="w-5 h-5 rounded shrink-0" style={{ backgroundColor: label.color }} />
            <span className="flex-1 text-sm text-gray-900 truncate">{label.name}</span>
            <span className="text-xs text-gray-700 bg-gray-100 px-2 py-0.5 rounded" title="Annotations with this label">{byLabel.get(label.id)?.length ?? 0}</span>
            <button onClick={() => setEditing(label)} className="p-1 text-blue-700 hover:bg-blue-50 rounded transition-colors" title="Edit label" aria-label={`Edit ${label.name}`}><Edit3 className="w-3.5 h-3.5" /></button>
            <button
              onClick={() => void remove(label)} disabled={isLast} aria-label={`Delete ${label.name}`}
              title={isLast ? 'Cannot delete last label with annotations' : 'Delete label'}
              className="p-1 text-red-600 hover:bg-red-50 rounded transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </li>
        ))}
      </ul>
      <LabelForm key={editing?.id ?? 'new'} label={editing} newColor={unusedColor(labels)} onSave={save} onCancel={() => setEditing(null)} />
    </Modal>
  )
}

function LabelForm({ label, newColor, onSave, onCancel }: { label: Label | null; newColor: string; onSave: (name: string, color: string) => Promise<boolean>; onCancel: () => void }) {
  const [name, setName] = useState(label?.name ?? '')
  const [chosenColor, setChosenColor] = useState<string | null>(null)
  const color = chosenColor ?? label?.color ?? newColor
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const swatch = useRef<HTMLButtonElement>(null)

  const submit = async (event: SubmitEvent) => {
    event.preventDefault()
    if (!name.trim()) {
      toast.error('Label name is required')
      return
    }
    setAnchor(null)
    if (await onSave(name.trim(), color) && !label) {
      setName('')
      setChosenColor(null)
    }
  }

  return (
    <form onSubmit={submit} className="even-borders mt-4 space-y-2">
      <h3 className="text-sm font-medium text-gray-700">{label ? 'Edit Label' : 'Add New Label'}</h3>
      <div className="flex items-center gap-2">
        <input
          type="text" name="name" placeholder="Label name" aria-label="Label name" required value={name} onChange={event => setName(event.target.value)}
          className="flex-1 px-2.5 py-1.5 text-sm bg-white/80 text-gray-900 rounded border border-gray-300 focus:border-brand-500 focus:outline-none focus-visible:ring-1 focus-visible:ring-brand-500"
        />
        <button
          ref={swatch} type="button" title="Choose color" aria-label="Choose color" onClick={() => setAnchor(open => open ? null : swatch.current)}
          className="w-8 h-8 rounded border-2 border-gray-300 hover:border-brand-500 transition-colors shrink-0" style={{ backgroundColor: color }}
        />
      </div>
      {anchor && <ColorPickerPopup selectedColor={color} onColorChange={setChosenColor} isOpen onClose={() => setAnchor(null)} anchorEl={anchor} />}
      <button type="submit" className="w-full px-3 py-1.5 text-sm bg-primary hover:bg-primary-hover text-primary-foreground rounded transition-colors">{label ? 'Update' : 'Add Label'}</button>
      {label && <button type="button" onClick={onCancel} className="w-full px-3 py-1.5 text-sm glass hover:glass-strong text-gray-900 rounded transition-colors border border-gray-300">Cancel</button>}
    </form>
  )
}

function DeleteLabelDialog({ label, count, others, onClose, onConfirm }: {
  label: Label; count: number; others: Label[]; onClose: () => void
  /** With a label to move the annotations to, or null to delete them. */
  onConfirm: (target: string | null) => Promise<void>
}) {
  const [target, setTarget] = useState<string | null>(others[0]?.id ?? null)
  const selectId = useId()
  return (
    <Modal isOpen onClose={onClose} title="Delete Label with Annotations" maxWidth="lg">
      <div className="even-borders space-y-4">
        <p className="bg-amber-50/80 border border-amber-200 rounded-lg p-4 text-amber-900 font-medium">Label "{label.name}" has {plural(count, 'annotation')}</p>
        <p className="text-gray-800">Choose what to do with the annotations before deleting this label:</p>
        {target && (
          <div className="bg-success-50/50 border border-success-200 rounded-lg p-4 space-y-3">
            <span className="text-success-700 font-medium text-sm">✓ Recommended</span>
            <label htmlFor={selectId} className="text-sm font-medium text-gray-700 mb-2 block">Reassign annotations to:</label>
            <select id={selectId} value={target} onChange={event => setTarget(event.target.value)} className={dialogSelect}>
              {others.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
            </select>
          </div>
        )}
        <div className="bg-red-50/50 border border-red-200 rounded-lg p-4 text-red-700">
          <p className="text-sm font-medium">Or delete the label with its {plural(count, 'annotation')}</p>
          <p className="text-xs mt-1">The label itself cannot be brought back</p>
        </div>
        <div className="flex justify-end gap-3 pt-4 border-t border-gray-200/50">
          <button onClick={onClose} className={dialogButton.cancel}>Cancel</button>
          <button onClick={() => void onConfirm(null)} className={dialogButton.danger}>Delete All</button>
          {target && <button onClick={() => void onConfirm(target)} className={dialogButton.confirm}>Reassign & Delete</button>}
        </div>
      </div>
    </Modal>
  )
}
