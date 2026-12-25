import { useState } from 'react'
import toast from 'react-hot-toast'
import { Square, Trash2 } from '@/components/ui/icons'
import { promptImage } from '@/hooks/usePreparedImage'
import { together, type Outcome } from '@/lib/detections'
import { inferenceClient } from '@/lib/inference-client'
import { generateUUID } from '@/lib/utils'
import { Choices, MaskSettings, Panel, RunButton } from './annotation/PanelParts'
import type { PanelProps } from './annotation/panel-props'
import { SHAPE_KINDS, announce, failure, useMaskSettings, type ShapeKind } from './annotation/panel-state'
import type { PromptBox } from './canvas/DraftLayer'

interface BboxPromptPanelProps extends PanelProps {
  promptBoxes: PromptBox[]
  onPromptBoxesChange: (boxes: PromptBox[]) => void
}

export function BboxPromptPanel({ labels, currentImage, onAnnotationsCreated, onClose, promptBoxes, onPromptBoxesChange, selectedModel }: BboxPromptPanelProps) {
  const [kind, setKind] = useState<ShapeKind>('polygon')
  const mask = useMaskSettings(0.5)
  const [isRunning, setIsRunning] = useState(false)

  const run = async () => {
    if (!currentImage) return
    setIsRunning(true)
    try {
      const image = await promptImage(currentImage, 'boxes')
      const runId = generateUUID()
      const outcomes: Outcome[] = []
      // One request for each label, so that it is known which label belongs to what was found
      for (const labelId of new Set(promptBoxes.map(box => box.labelId))) {
        const { num_objects, ...found } = await inferenceClient.bboxPrompt(selectedModel, {
          ...image, ...mask.parameters,
          bounding_boxes: promptBoxes.filter(box => box.labelId === labelId).map(({ x, y, width, height }) => [x, y, x + width, y + height, 1]),
        })
        if (num_objects === 0) continue
        outcomes.push(await onAnnotationsCreated({ boxes: found.boxes, masks: found.masks, scores: found.scores, annotationType: kind, labelId, imageId: currentImage.id, modelId: selectedModel.id, modelName: selectedModel.name, runId, settings: { prompt: 'boxes', ...mask.parameters } }))
      }
      const total = together(outcomes)
      if (total.found === 0) {
        toast.error('Nothing found. Try a lower detection threshold.')
        return
      }
      announce(total)
      onPromptBoxesChange([])
    } catch (error) {
      toast.error(failure(error, selectedModel))
    } finally {
      setIsRunning(false)
    }
  }

  const blocked = !currentImage ? 'There is no image to work on' : promptBoxes.length === 0 ? 'Draw at least one box on the canvas' : promptBoxes.some(box => !box.labelId) && 'Assign a label to every box'
  const common = { color: 'blue', disabled: isRunning } as const

  return (
    <Panel
      color="blue" icon={Square} title="Bbox-Prompt" onClose={onClose}
      intro="Draw boxes around objects with the rectangle tool, then run inference to segment everything like them."
      footer={<RunButton color="blue" icon={Square} busy={isRunning && 'Processing...'} blocked={blocked} onClick={() => void run()}>Run Auto-Annotate</RunButton>}
    >
      <div>
        <div className="flex items-center justify-between mb-2 text-sm">
          <h3 className="font-medium text-gray-700">Drawn Bounding Boxes ({promptBoxes.length})</h3>
          {promptBoxes.length > 0 && <button type="button" onClick={() => onPromptBoxesChange([])} disabled={isRunning} className="text-xs text-red-700 hover:underline">Clear All</button>}
        </div>
        {promptBoxes.length === 0 ? (
          <p className="p-4 text-center text-sm text-gray-600 bg-white rounded-lg">No bounding boxes drawn yet</p>
        ) : (
          <ul className="p-2 space-y-2 bg-white rounded-lg max-h-48 overflow-y-auto">
            {promptBoxes.map((box, i) => (
              <li key={box.id} className="p-2 rounded border border-gray-200 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-gray-900 font-mono text-xs">Box {i + 1}: ({Math.round(box.x)}, {Math.round(box.y)}) - {Math.round(box.width)}×{Math.round(box.height)}</span>
                  <button
                    type="button" onClick={() => onPromptBoxesChange(promptBoxes.filter(({ id }) => id !== box.id))} disabled={isRunning}
                    className="p-1 rounded text-gray-600 hover:bg-red-50 hover:text-red-700 transition-colors" title="Delete" aria-label={`Delete box ${i + 1}`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="flex items-center gap-2">
                  <span className="w-3 h-3 shrink-0 rounded border border-gray-400/50" style={{ backgroundColor: labels.find(l => l.id === box.labelId)?.color }} />
                  <select
                    value={box.labelId} disabled={isRunning} aria-label={`Label of box ${i + 1}`}
                    onChange={event => onPromptBoxesChange(promptBoxes.map(other => other.id === box.id ? { ...other, labelId: event.target.value } : other))}
                    className="flex-1 min-w-0 px-2 py-1 bg-white border border-gray-300 rounded text-gray-900 text-xs focus:outline-none focus:border-blue-600 focus:ring-1 focus:ring-blue-600"
                  >
                    <option value="">Select label...</option>
                    {labels.map(label => <option key={label.id} value={label.id}>{label.name}</option>)}
                  </select>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
      <Choices {...common} name="Annotation Type" options={SHAPE_KINDS} value={kind} onChange={setKind} />
      <MaskSettings {...common} {...mask} />
    </Panel>
  )
}
