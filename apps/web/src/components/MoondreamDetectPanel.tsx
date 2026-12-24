import { useState } from 'react'
import toast from 'react-hot-toast'
import { Check, Target } from '@/components/ui/icons'
import { imageFile } from '@/lib/image-file'
import { MoondreamClient } from '@/lib/moondream-client'
import { normalizedBboxToPixels } from '@/lib/svg-path-utils'
import { LabelField, Panel, RunButton, TextField } from './annotation/PanelParts'
import type { PanelProps } from './annotation/panel-props'
import { announce, failure, useDetectionLabel, usePromptField, useResultFor } from './annotation/panel-state'
import { plural } from '@/lib/plural'

interface Found {
  query: string
  boxes: Array<ReturnType<typeof normalizedBboxToPixels>>
  chosen: ReadonlySet<number>
}

const PRESETS = ['person', 'car', 'dog', 'cat', 'text', 'face', 'bird', 'tree']

/** Finds what is described in words, without having been trained for it. */
export function MoondreamDetectPanel({ labels, selectedLabelId, currentImage, onAnnotationsCreated, onClose, selectedModel }: PanelProps) {
  const [query, setQuery] = useState('')
  const [labelId, setLabelId] = useDetectionLabel(labels, selectedLabelId)
  const [isRunning, setIsRunning] = useState(false)
  const { field } = usePromptField()
  const [found, setFound] = useResultFor<Found>(currentImage)

  const blocked = !currentImage ? 'There is no image to work on' : !query.trim() && 'Describe what to look for first'
  const detect = async () => {
    if (!currentImage || blocked || isRunning) return
    const { id, width, height } = currentImage
    setIsRunning(true)
    setFound(id, null)
    try {
      const client = new MoondreamClient({ baseUrl: selectedModel.endpoint_url, apiKey: selectedModel.auth_token })
      const { objects } = await client.detect({ image: await imageFile(currentImage), object: query })
      if (!objects?.length) {
        toast.error(`No "${query}" found in the image`)
        return
      }
      setFound(id, { query, boxes: objects.map(box => normalizedBboxToPixels(box, width, height)), chosen: new Set(objects.keys()) })
      toast.success(`Found ${plural(objects.length, `"${query}" object`)}`)
    } catch (error) {
      toast.error(failure(error, selectedModel))
    } finally {
      setIsRunning(false)
    }
  }

  const add = async () => {
    if (!currentImage || !found) return
    const boxes = found.boxes.filter((_, i) => found.chosen.has(i))
    const outcome = await onAnnotationsCreated({
      boxes: boxes.map(({ x, y, width, height }) => [x, y, x + width, y + height]),
      masks: [], scores: boxes.map(() => 1), // Moondream does not say how sure it is
      annotationType: 'bbox', labelId, imageId: currentImage.id, modelId: selectedModel.id,
    })
    announce(outcome)
    setFound(currentImage.id, null)
  }

  const choose = (chosen: Iterable<number>) => { if (currentImage && found) setFound(currentImage.id, { ...found, chosen: new Set(chosen) }) }
  const common = { color: 'cyan', disabled: isRunning } as const

  return (
    <Panel
      color="cyan" icon={Target} title="Moondream Detect" onClose={onClose}
      intro="Describe any object to detect. Moondream uses zero-shot detection to find objects without pre-training."
      footer={found && (
        <RunButton color="emerald" icon={Check} blocked={found.chosen.size === 0 ? 'Choose at least one result' : !labelId && 'Select a label first'} onClick={() => void add()}>
          Add {found.chosen.size} Annotation{found.chosen.size !== 1 ? 's' : ''}
        </RunButton>
      )}
    >
      <TextField {...common} field={field} name="Object to Detect" placeholder="e.g., person, blue car, stop sign" presets={PRESETS} value={query} onChange={setQuery} onEnter={() => void detect()} />
      <LabelField {...common} name="Assign Label" labels={labels} value={labelId} onChange={setLabelId} />
      <RunButton color="cyan" icon={Target} busy={isRunning && 'Detecting...'} blocked={blocked} onClick={() => void detect()}>Detect Objects</RunButton>
      {found && (
        <div className="space-y-3">
          <div className="flex items-center gap-3 text-xs">
            <h3 className="flex-1 text-sm font-medium text-gray-700">Detection Results ({found.boxes.length})</h3>
            <button onClick={() => choose(found.boxes.keys())} className="text-cyan-800 hover:underline">Select All</button>
            <button onClick={() => choose([])} className="text-gray-700 hover:underline">Clear</button>
          </div>
          <div className="space-y-2 max-h-48 overflow-y-auto">
            {found.boxes.map((box, i) => {
              const isOn = found.chosen.has(i)
              return (
                <label key={i} className={`flex items-center gap-3 p-2 rounded-lg border cursor-pointer transition-colors ${isOn ? 'border-cyan-600 bg-cyan-50' : 'border-gray-200 hover:bg-gray-50'}`}>
                  <input type="checkbox" checked={isOn} onChange={() => choose(isOn ? [...found.chosen].filter(other => other !== i) : [...found.chosen, i])} className="w-4 h-4 accent-cyan-700" />
                  <span className="text-sm font-medium text-gray-700">#{i + 1} {found.query}</span>
                  <span className="text-xs text-gray-600">[{Math.round(box.x)}, {Math.round(box.y)}, {Math.round(box.width)}x{Math.round(box.height)}]</span>
                </label>
              )
            })}
          </div>
        </div>
      )}
    </Panel>
  )
}
