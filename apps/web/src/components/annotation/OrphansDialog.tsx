import { useId, useState } from 'react'
import { useOrphans } from '@/hooks/useOrphans'
import { Modal } from '@/components/ui/Modal'
import type { AnnotationStore } from '@/lib/annotation-store'
import type { Annotation, Label } from '@/types/annotations'
import { dialogButton, dialogSelect } from './dialog-styles'
import { plural } from '@/lib/plural'

interface OrphansDialogProps {
  store: AnnotationStore
  labels: Label[]
  /** Asks the server for the labels again and returns their IDs. Without it, `labels` are all there are. */
  refreshLabels?: () => Promise<string[]>
  /** Images it is not true for are left alone. */
  canEdit?: (imageId: string) => boolean
  onDelete: (orphans: Annotation[]) => void
  onReassign: (orphans: Annotation[], labelId: string) => void
}

/** Annotations whose label is gone would be invisible, so nothing goes on before it is decided what they become. */
export function OrphansDialog({ store, labels, refreshLabels, canEdit, onDelete, onReassign }: OrphansDialogProps) {
  const orphans = useOrphans(store, labels, refreshLabels, canEdit)
  const [chosen, setChosen] = useState<string | null>(null)
  const selectId = useId()
  const target = chosen ?? labels[0]?.id
  return (
    <Modal isOpen={orphans.length > 0} onClose={() => {}} title="Orphaned Annotations Detected" blocking showCloseButton={false} maxWidth="lg">
      <div className="space-y-4">
        <p className="bg-amber-50/80 border border-amber-200 rounded-xs p-4 text-amber-900 font-medium">Found {plural(orphans.length, 'annotation')} with deleted labels</p>
        <p className="text-gray-800">These annotations were created with labels that no longer exist. You can reassign them to an existing label or delete them.</p>
        <div>
          <label htmlFor={selectId} className="text-sm font-medium text-gray-700 mb-2 block">Reassign to label:</label>
          <select id={selectId} value={target} onChange={event => setChosen(event.target.value)} className={dialogSelect}>
            {labels.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </select>
        </div>
        <div className="flex justify-end gap-3 pt-4 border-t border-rule">
          <button onClick={() => onDelete(orphans)} className={dialogButton.danger}>Delete Orphans</button>
          <button onClick={() => onReassign(orphans, target)} className={dialogButton.confirm}>Reassign Annotations</button>
        </div>
      </div>
    </Modal>
  )
}
