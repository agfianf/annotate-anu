import { useState } from 'react'
import { Modal } from '@/components/ui/Modal'
import { Button } from '@/components/ui/button'

export interface ResetOptions {
  clearAnnotations: boolean
  clearLabels: boolean
  clearToolConfig: boolean
  clearImages: boolean
}

const CHOICES: Array<[keyof ResetOptions, string]> = [
  ['clearAnnotations', 'All annotations'],
  ['clearLabels', 'All labels (back to the defaults)'],
  ['clearToolConfig', 'Tool settings'],
  ['clearImages', 'All images'],
]

/** Empties what is kept in this browser, as far as the user wants. */
export function ResetDialog({ onClose, onReset }: { onClose: () => void; onReset: (options: ResetOptions) => Promise<void> }) {
  const [options, setOptions] = useState<ResetOptions>({ clearAnnotations: true, clearLabels: false, clearToolConfig: true, clearImages: false })
  const [isBusy, setIsBusy] = useState(false)
  const reset = async () => {
    setIsBusy(true)
    await onReset(options).finally(onClose)
  }
  return (
    <Modal
      isOpen onClose={onClose} title="Delete from this browser" maxWidth="md" blocking={isBusy}
      footer={
        <>
          <Button variant="ghost" data-autofocus onClick={onClose} disabled={isBusy}>Cancel</Button>
          <Button variant="destructive" onClick={() => void reset()} isLoading={isBusy} disabled={!Object.values(options).some(Boolean)}>Delete selected</Button>
        </>
      }
    >
      <fieldset className="space-y-1">
        <legend className="mb-2 text-gray-700">What should be deleted? It cannot be undone.</legend>
        {CHOICES.map(([key, name]) => (
          <label key={key} className="flex items-center gap-3 text-gray-800 cursor-pointer hover:bg-gray-50 p-2 rounded transition-colors">
            <input type="checkbox" checked={options[key]} onChange={event => setOptions({ ...options, [key]: event.target.checked })} className="w-4 h-4 accent-emerald-600" />
            {name}
          </label>
        ))}
      </fieldset>
    </Modal>
  )
}
