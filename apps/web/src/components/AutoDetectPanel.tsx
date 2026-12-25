import { useEffect, useMemo, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import { Images, Scan } from '@/components/ui/icons'
import type { Outcome } from '@/lib/detections'
import { imageFile } from '@/lib/image-file'
import { inferenceClient } from '@/lib/inference-client'
import { buildDefaultMapping, filterSkippedDetections, getLabelMappingStorageKey, loadLabelMapping, resolveAllLabels, saveLabelMapping } from '@/lib/label-mapping-utils'
import type { Annotation, DetectionLabelMappingConfig, ImageData, Label } from '@/types/annotations'
import { LabelMappingSection } from './LabelMappingSection'
import { Choices, Panel, RunButton, Slider, Switch } from './annotation/PanelParts'
import type { PanelProps } from './annotation/panel-props'
import { SHAPE_KINDS, announce, failure, type ShapeKind } from './annotation/panel-state'
import { plural } from '@/lib/plural'
import { generateUUID } from '@/lib/utils'

const NO_CLASSES: string[] = []

/** What was saved for the classes the model still has and labels that still exist, the default for the rest. */
function readMapping(key: string, classes: string[], labels: Label[]): DetectionLabelMappingConfig {
  const mapping = buildDefaultMapping(classes, labels)
  const saved = loadLabelMapping(key) ?? {}
  for (const name of classes) {
    const entry = saved[name]
    if (entry && (entry.action !== 'map' || !entry.projectLabelId || labels.some(l => l.id === entry.projectLabelId))) mapping[name] = entry
  }
  return mapping
}

export function AutoDetectPanel({ labels, selectedLabelId, currentImage, images, loadAllAnnotations, onAnnotationsCreated, onClose, selectedModel }: PanelProps & { loadAllAnnotations: () => Promise<Annotation[]> }) {
  const { output_types: outputs, supports_class_filter: canFilter } = selectedModel.capabilities
  const classes = selectedModel.capabilities.classes ?? NO_CLASSES
  const [threshold, setThreshold] = useState(0.5)
  const [filter, setFilter] = useState<string[]>([])
  const [kind, setKind] = useState<ShapeKind>(outputs.includes('polygon') ? 'polygon' : 'bbox')
  const [isRunning, setIsRunning] = useState(false)
  const [isBatch, setIsBatch] = useState(false)
  const [progress, setProgress] = useState<{ current: number; total: number; skipped: number } | null>(null)
  const isCancelled = useRef(false)
  useEffect(() => () => { isCancelled.current = true }, [])

  const mappingKey = getLabelMappingStorageKey(selectedModel.id, currentImage?.jobId?.toString() || 'local')
  const savedMapping = useMemo(() => readMapping(mappingKey, classes, labels), [mappingKey, classes, labels])
  const [edited, setEdited] = useState<{ key: string; mapping: DetectionLabelMappingConfig } | null>(null)
  const mapping = edited?.key === mappingKey ? edited.mapping : savedMapping
  const changeMapping = (mapping: DetectionLabelMappingConfig) => {
    setEdited({ key: mappingKey, mapping })
    saveLabelMapping(mappingKey, mapping)
  }

  const detect = async (image: ImageData, runId?: string): Promise<Outcome> => {
    const nothing = { found: 0, added: 0 }
    const found = await inferenceClient.autoDetect(selectedModel, { image: await imageFile(image), threshold, class_filter: filter.length > 0 ? filter : undefined })
    if (found.num_objects === 0) return nothing
    const resolved = resolveAllLabels(found.labels, mapping, selectedLabelId, found.num_objects)
    const { filtered: boxes, labelIds } = filterSkippedDetections(found.boxes, resolved)
    if (boxes.length === 0) return nothing
    return onAnnotationsCreated({
      boxes, labelIds, annotationType: kind, imageId: image.id, modelId: selectedModel.id, modelName: selectedModel.name, runId,
      settings: { threshold, ...(filter.length > 0 ? { classes: filter } : {}) },
      masks: filterSkippedDetections(found.masks, resolved).filtered,
      scores: filterSkippedDetections(found.scores, resolved).filtered,
    })
  }

  const run = async () => {
    if (!currentImage) return
    const outcome = await detect(currentImage)
    if (outcome.found === 0) toast.error('Nothing found, or only what the label mapping skips')
    else announce(outcome)
  }

  const runBatch = async () => {
    const source = `model:${selectedModel.id}`
    const annotated = await loadAllAnnotations().then(
      all => new Set(all.filter(a => a.source === source).map(a => a.imageId)),
      () => { throw new Error('Could not check which images this model has been on. Please try again.') },
    )
    const queue = images.filter(image => !annotated.has(image.id))
    const skipped = images.length - queue.length
    if (queue.length === 0) {
      toast.error('This model has already found something on every image')
      return
    }
    const runId = generateUUID()
    let added = 0, processed = 0, failed = 0, noun = 'annotation'
    isCancelled.current = false
    for (const [i, image] of queue.entries()) {
      if (isCancelled.current) break
      setProgress({ current: i + 1, total: queue.length, skipped })
      try {
        const outcome = await detect(image, runId)
        added += outcome.added
        if (outcome.isSuggested) noun = 'suggestion'
        processed++
      } catch (error) {
        console.error(`Batch detect failed for image ${image.name}:`, error)
        failed++
      }
    }
    if (isCancelled.current) toast(`Cancelled. ${plural(added, `new ${noun}`)} in ${plural(processed, 'image')}.`)
    else toast.success(`${plural(added, `new ${noun}`)} in ${plural(processed, 'image')}.${failed > 0 ? ` ${failed} failed.` : ''}${skipped > 0 ? ` ${skipped} skipped, where this model found something before.` : ''}`)
  }

  const start = async () => {
    setIsRunning(true)
    try {
      await (isBatch ? runBatch() : run())
    } catch (error) {
      toast.error(failure(error, selectedModel))
    } finally {
      setIsRunning(false)
      setProgress(null)
    }
  }

  const common = { color: 'orange', disabled: isRunning } as const
  const share = progress && Math.round((progress.current / progress.total) * 100)

  return (
    <Panel
      color="orange" icon={Scan} title="Auto-Detect" onClose={onClose}
      intro={<><strong className="font-medium">{selectedModel.name}</strong> will automatically detect all objects in the image without prompts.</>}
      footer={progress ? (
        <div className="space-y-2 text-sm text-gray-700">
          <p role="status" className="flex justify-between"><span>Processing {progress.current} / {progress.total}</span><span>{share}%</span></p>
          <div className="bg-gray-200 rounded-full h-2"><div className="bg-orange-600 h-2 rounded-full transition-[width] duration-300" style={{ width: `${share}%` }} /></div>
          {progress.skipped > 0 && <p className="text-xs text-gray-600">{plural(progress.skipped, 'image')} skipped (already detected)</p>}
          <button onClick={() => { isCancelled.current = true }} className="w-full h-10 rounded-md border border-orange-400 text-orange-800 font-medium hover:bg-orange-50">Cancel</button>
        </div>
      ) : (
        <RunButton color="orange" icon={isBatch ? Images : Scan} busy={isRunning && 'Detecting...'} blocked={!isBatch && !currentImage && 'There is no image to work on'} onClick={() => void start()}>
          {isBatch ? `Run on All ${images.length} Images` : 'Run Auto-Detect'}
        </RunButton>
      )}
    >
      {canFilter && classes.length > 0 && (
        <div>
          <h3 className="text-sm font-medium text-gray-700">Filter Classes (optional)</h3>
          <p className="text-xs text-gray-600 mt-1 mb-2">Select specific classes to detect. Leave empty to detect all.</p>
          <div className="flex flex-wrap gap-2 max-h-32 overflow-y-auto p-0.5">
            {classes.map(name => {
              const isOn = filter.includes(name)
              return (
                <button
                  key={name} aria-pressed={isOn} onClick={() => setFilter(isOn ? filter.filter(c => c !== name) : [...filter, name])}
                  className={`px-2 py-1 text-xs rounded-full border transition-colors ${isOn ? 'bg-orange-700 text-white border-orange-700' : 'bg-white text-gray-700 border-gray-300 hover:border-orange-400'}`}
                >
                  {name}
                </button>
              )
            })}
          </div>
          {filter.length > 0 && <button onClick={() => setFilter([])} className="mt-2 text-xs text-orange-800 hover:underline">Clear selection</button>}
        </div>
      )}
      {classes.length > 0 && labels.length > 0 && (
        <LabelMappingSection modelClasses={classes} projectLabels={labels} mapping={mapping} onMappingChange={changeMapping} onReset={() => changeMapping(buildDefaultMapping(classes, labels))} />
      )}
      <Slider {...common} name={`Confidence Threshold: ${(threshold * 100).toFixed(0)}%`} hint="Higher values = fewer, more confident detections" value={threshold} onChange={setThreshold} />
      <Choices {...common} name="Output Type" options={SHAPE_KINDS.filter(({ value }) => outputs.includes(value))} value={kind} onChange={setKind} />
      {classes.length === 0 && labels.length > 0 && (
        <p className="text-sm text-gray-700">Everything found gets the label <strong className="font-medium">{labels.find(l => l.id === selectedLabelId)?.name ?? '(none selected)'}</strong>.</p>
      )}
      {images.length > 1 && (
        <div className="py-2 px-3 bg-gray-50 rounded-lg border border-gray-200">
          <Switch {...common} name="Run on all images" value={isBatch} onChange={setIsBatch} />
          {isBatch && <p className="text-xs text-gray-600 mt-2">Goes through {plural(images.length, 'image')} and skips those where this model found something before.</p>}
        </div>
      )}
    </Panel>
  )
}
