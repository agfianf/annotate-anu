import { useState } from 'react'
import toast from 'react-hot-toast'
import { Check, Scissors } from '@/components/ui/icons'
import { mainOutline, outlineArea } from '@/lib/detections'
import { imageFile } from '@/lib/image-file'
import { MoondreamClient } from '@/lib/moondream-client'
import { normalizedBboxToPixels, svgPathToPolygons } from '@/lib/svg-path-utils'
import { LabelField, Panel, RunButton, TextField } from './annotation/PanelParts'
import type { PanelProps } from './annotation/panel-props'
import { announce, failure, useDetectionLabel, usePromptField, useResultFor } from './annotation/panel-state'

interface Outline {
  points: Array<[number, number]>
  box: ReturnType<typeof normalizedBboxToPixels>
}

const PRESETS = ['person', 'dog', 'cat', 'car', 'tree', 'flower', 'building']

/** Outlines one object that is described in words. */
export function MoondreamSegmentPanel({ labels, selectedLabelId, currentImage, onAnnotationsCreated, onClose, selectedModel }: PanelProps) {
  const [query, setQuery] = useState('')
  const [labelId, setLabelId] = useDetectionLabel(labels, selectedLabelId)
  const [isRunning, setIsRunning] = useState(false)
  const { field } = usePromptField()
  const [outline, setOutline] = useResultFor<Outline>(currentImage)

  const blocked = !currentImage ? 'There is no image to work on' : !query.trim() && 'Describe the object first'
  const segment = async () => {
    if (!currentImage || blocked || isRunning) return
    const { id, width, height } = currentImage
    setIsRunning(true)
    setOutline(id, null)
    try {
      const client = new MoondreamClient({ baseUrl: selectedModel.endpoint_url, apiKey: selectedModel.auth_token })
      const { path, bbox } = await client.segment({ image: await imageFile(currentImage), object: query })
      const box = normalizedBboxToPixels(bbox, width, height)
      const points = path && mainOutline(svgPathToPolygons(path, box).map(part => part.map(({ x, y }): [number, number] => [x, y])))
      if (!points) {
        toast.error(`Could not segment "${query}" in the image`)
        return
      }
      setOutline(id, { points, box })
      toast.success(`Segmented "${query}" (${points.length} points)`)
    } catch (error) {
      toast.error(failure(error, selectedModel))
    } finally {
      setIsRunning(false)
    }
  }

  const add = async () => {
    if (!currentImage || !outline) return
    const { points, box: { x, y, width, height } } = outline
    const outcome = await onAnnotationsCreated({
      boxes: [[x, y, x + width, y + height]], masks: [{ polygons: [points], area: outlineArea(points) }], scores: [1],
      annotationType: 'polygon', labelId, imageId: currentImage.id, modelId: selectedModel.id,
    })
    announce(outcome)
    setOutline(currentImage.id, null)
  }

  const common = { color: 'teal', disabled: isRunning } as const
  return (
    <Panel
      color="teal" icon={Scissors} title="Moondream Segment" onClose={onClose}
      intro="Describe an object to get a precise segmentation mask (polygon). Great for detailed object outlines."
      footer={outline && <RunButton color="emerald" icon={Check} blocked={!labelId && 'Select a label first'} onClick={() => void add()}>Add as Polygon Annotation</RunButton>}
    >
      <TextField {...common} field={field} name="Object to Segment" placeholder="e.g., dog, person, car" presets={PRESETS} value={query} onChange={setQuery} onEnter={() => void segment()} />
      <LabelField {...common} name="Assign Label" labels={labels} value={labelId} onChange={setLabelId} />
      <RunButton color="teal" icon={Scissors} busy={isRunning && 'Segmenting...'} blocked={blocked} onClick={() => void segment()}>Segment Object</RunButton>
      {outline && (
        <div className="text-sm text-gray-700">
          <h3 className="font-medium mb-2">Segmentation Result</h3>
          <dl className="p-3 bg-gray-50 rounded-lg grid grid-cols-[1fr_auto] gap-y-2">
            <dt>Polygon points:</dt><dd className="font-medium text-gray-900 text-right">{outline.points.length}</dd>
            <dt>Bounding box:</dt><dd className="font-mono text-xs self-center">[{Math.round(outline.box.x)}, {Math.round(outline.box.y)}, {Math.round(outline.box.width)}x{Math.round(outline.box.height)}]</dd>
          </dl>
        </div>
      )}
    </Panel>
  )
}
