import { useState } from 'react'
import toast from 'react-hot-toast'
import { Choice } from '@/components/ui/Choice'
import { Square, Trash2 } from '@/components/ui/icons'
import { colouredOptions } from '@/lib/options'
import { promptImage } from '@/hooks/usePreparedImage'
import { together, type Outcome } from '@/lib/detections'
import { inferenceClient } from '@/lib/inference-client'
import { BOXES_PERCENT } from '@/lib/model-settings'
import { generateUUID } from '@/lib/utils'
import { Panel, RunButton } from './annotation/PanelParts'
import type { PanelProps } from './annotation/panel-props'
import { announce, failure, howText, useModelSettings } from './annotation/panel-state'
import type { PromptBox } from './canvas/DraftLayer'
import { ModelSettingsFields } from './model-settings/ModelSettingsFields'
import { ProjectSettingsLine } from './model-settings/ProjectSettingsLine'

interface BboxPromptPanelProps extends PanelProps {
  promptBoxes: PromptBox[]
  onPromptBoxesChange: (boxes: PromptBox[]) => void
}

export function BboxPromptPanel({ labels, currentImage, onAnnotationsCreated, onClose, promptBoxes, onPromptBoxesChange, selectedModel, settings: ofProject, projectId }: BboxPromptPanelProps) {
  const { settings, change, percent, kind, parameters } = useModelSettings(selectedModel, ofProject, BOXES_PERCENT)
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
          ...image, ...parameters,
          bounding_boxes: promptBoxes.filter(box => box.labelId === labelId).map(({ x, y, width, height }) => [x, y, x + width, y + height, 1]),
        })
        if (num_objects === 0) continue
        outcomes.push(await onAnnotationsCreated({ boxes: found.boxes, masks: found.masks, scores: found.scores, annotationType: kind, labelId, imageId: currentImage.id, modelId: selectedModel.id, modelName: selectedModel.name, runId, settings: { prompt: 'boxes', ...parameters } }))
      }
      const total = together(outcomes)
      if (total.found === 0) {
        toast.error(`Nothing found. Try other boxes${ofProject ? '' : ', or let the model be less sure'}.`)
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
  const common = { disabled: isRunning } as const

  return (
    <Panel
      icon={Square} title="Bbox-Prompt" onClose={onClose}
      intro="Draw boxes around objects with the rectangle tool, then run inference to segment everything like them."
      footer={<RunButton icon={Square} busy={isRunning && 'Processing...'} blocked={blocked} onClick={() => void run()}>Run Auto-Annotate</RunButton>}
    >
      <div>
        <div className="flex items-center justify-between mb-2 text-sm">
          <h3 className="font-medium text-gray-700">Drawn Bounding Boxes ({promptBoxes.length})</h3>
          {promptBoxes.length > 0 && <button type="button" onClick={() => onPromptBoxesChange([])} disabled={isRunning} className="text-xs text-red-700 hover:underline">Clear all</button>}
        </div>
        {promptBoxes.length === 0 ? (
          <p className="p-4 text-center text-sm text-gray-600 bg-white rounded-xs">No bounding boxes drawn yet</p>
        ) : (
          <ul className="max-h-48 divide-y divide-rule overflow-y-auto border-y border-rule">
            {promptBoxes.map((box, i) => (
              <li key={box.id} className="space-y-1.5 py-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="type-figure text-gray-900">Box {i + 1}: ({Math.round(box.x)}, {Math.round(box.y)}) - {Math.round(box.width)}×{Math.round(box.height)}</span>
                  <button
                    type="button" onClick={() => onPromptBoxesChange(promptBoxes.filter(({ id }) => id !== box.id))} disabled={isRunning}
                    className="p-1 rounded-xs text-gray-600 hover:bg-red-50 hover:text-red-700 transition-colors" title="Delete" aria-label={`Delete box ${i + 1}`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
                <Choice
                  isSmall isWide label={`Label of box ${i + 1}`} search="Find a label" placeholder="Choose a label" value={box.labelId} disabled={isRunning}
                  onChange={labelId => onPromptBoxesChange(promptBoxes.map(other => other.id === box.id ? { ...other, labelId } : other))}
                  options={colouredOptions(labels)}
                />
              </li>
            ))}
          </ul>
        )}
      </div>
      {ofProject && projectId !== null ? (
        <ProjectSettingsLine projectId={projectId} modelId={selectedModel.id}>{howText(percent, kind)}</ProjectSettingsLine>
      ) : (
        <ModelSettingsFields {...common} model={selectedModel} settings={settings} start={BOXES_PERCENT} onChange={change} />
      )}
    </Panel>
  )
}
