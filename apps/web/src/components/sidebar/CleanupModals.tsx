import { useState } from 'react'
import { createPortal } from 'react-dom'
import { Modal } from '@/components/ui/Modal'
import type { Annotation } from '@/types/annotations'
import { isBelowConfidence } from './table-rows'

const cancelClass = 'px-4 py-2 glass hover:glass-strong text-gray-900 rounded transition-colors border border-gray-300'
const dangerClass = 'px-4 py-2 bg-red-600 hover:bg-red-700 disabled:bg-gray-400 disabled:cursor-not-allowed text-white rounded transition-colors'

interface CleanupModalProps {
  /** Annotations of the image on screen. */
  annotations: Annotation[]
  onClose: () => void
  onDelete: (ids: string[]) => void
}

const UndoHint = () => <p className="text-gray-600 text-sm">Ctrl+Z brings them back as long as you stay on this page.</p>

export function DeleteAllModal({ annotations, onClose, onDelete }: CleanupModalProps) {
  return createPortal(
    <Modal isOpen onClose={onClose} title="Delete All Annotations" maxWidth="md">
      <div className="even-borders space-y-4">
        <p className="text-gray-800">Are you sure you want to delete {annotations.length === 1 ? 'the annotation' : `all ${annotations.length} annotations`} of this image?</p>
        <UndoHint />
        <div className="flex justify-end gap-3">
          <button onClick={onClose} className={cancelClass}>Cancel</button>
          <button onClick={() => { onDelete(annotations.map(a => a.id)); onClose() }} className={dangerClass}>Delete All</button>
        </div>
      </div>
    </Modal>,
    document.body,
  )
}

export function LowConfidenceModal({ annotations, threshold: initial, onThresholdChange, onClose, onDelete }: CleanupModalProps & {
  threshold: number
  onThresholdChange: (threshold: number) => void
}) {
  const [threshold, setThreshold] = useState(initial)
  const below = annotations.filter(a => isBelowConfidence(a, threshold))
  const percent = Math.round(threshold * 100)
  return createPortal(
    <Modal isOpen onClose={onClose} title="Remove Low Confidence Annotations" maxWidth="md">
      <div className="even-borders space-y-4">
        <p className="text-gray-800">Remove auto-generated annotations with confidence below the threshold.</p>
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label htmlFor="confidence-threshold" className="text-sm font-medium text-gray-800">Confidence Threshold</label>
            <span className="text-brand-700 font-medium">{percent}%</span>
          </div>
          <input
            id="confidence-threshold" type="range" min="0" max="1" step="0.05" value={threshold} className="w-full accent-brand-600"
            onChange={event => { setThreshold(+event.target.value); onThresholdChange(+event.target.value) }}
          />
          <div className="flex justify-between text-xs text-gray-700"><span>0%</span><span>50%</span><span>100%</span></div>
        </div>
        <p className="glass rounded p-3 border border-gray-200/30 text-sm text-gray-800" role="status">
          <span className="font-medium text-red-600">{below.length}</span> annotations will be removed (below {percent}%)
        </p>
        <UndoHint />
        <div className="flex justify-end gap-3">
          <button onClick={onClose} className={cancelClass}>Cancel</button>
          <button disabled={below.length === 0} onClick={() => { onDelete(below.map(a => a.id)); onClose() }} className={dangerClass}>Remove {below.length}</button>
        </div>
      </div>
    </Modal>,
    document.body,
  )
}
