import { useRef, useState } from 'react'
import { LabelMenu } from '@/components/annotation/LabelMenu'
import { Button } from '@/components/ui/button'
import { ChevronDown, Eye, Trash2, X } from '@/components/ui/icons'
import type { Annotation } from '@/types/annotations'
import ConfirmationModal from '../ConfirmationModal'
import type { BulkActionsPanelProps } from './types'

const NONE: Annotation[] = []
const iconClass = 'size-8 shrink-0'

/** What can be done with everything that is selected, in one line below the list. */
export function BulkActionsPanel({ selectedCount, labels, isReadOnly, onBulkChangeLabel, onBulkDelete, onClearSelection, onBulkToggleVisibility }: BulkActionsPanelProps) {
  const labelButton = useRef<HTMLButtonElement>(null)
  const [menu, setMenu] = useState<HTMLElement | null>(null)
  const [isAsking, setIsAsking] = useState(false)
  if (selectedCount === 0) return null
  return (
    <div role="group" aria-label="Selected annotations" className="flex h-11 shrink-0 items-center gap-1 border-t border-rule bg-brand-50 pl-3 pr-1.5">
      <span className="mr-auto truncate text-sm font-medium text-gray-900"><span className="type-figure">{selectedCount}</span> selected</span>
      {!isReadOnly && (
        <Button ref={labelButton} variant="outline" className="h-8 gap-1 px-2.5" title="Give all selected annotations another label" aria-haspopup="listbox" aria-expanded={menu !== null} onClick={() => setMenu(menu ? null : labelButton.current)}>
          Change label<ChevronDown />
        </Button>
      )}
      <Button variant="ghost" size="icon" className={iconClass} onClick={onBulkToggleVisibility} title="Toggle visibility for selected" aria-label="Toggle visibility for selected"><Eye /></Button>
      {!isReadOnly && <Button variant="ghost-danger" size="icon" className={iconClass} onClick={() => setIsAsking(true)} title="Delete selected annotations" aria-label="Delete selected annotations"><Trash2 /></Button>}
      <Button variant="ghost" size="icon" className={iconClass} onClick={onClearSelection} title="Clear selection (Esc)" aria-label="Clear selection"><X /></Button>
      {menu && <LabelMenu title={`New label for ${selectedCount} selected`} labels={labels} selectedLabelId={null} annotations={NONE} anchor={menu} onSelect={onBulkChangeLabel} onClose={() => setMenu(null)} />}
      <ConfirmationModal
        isOpen={isAsking}
        onClose={() => setIsAsking(false)}
        onConfirm={() => {
          onBulkDelete()
          setIsAsking(false)
        }}
        title="Delete Annotations"
        message={`Are you sure you want to delete ${selectedCount} annotation${selectedCount !== 1 ? 's' : ''}? Ctrl+Z brings them back as long as you stay on this page.`}
        confirmText="Delete"
        cancelText="Cancel"
        isDangerous={true}
      />
    </div>
  )
}

export default BulkActionsPanel
