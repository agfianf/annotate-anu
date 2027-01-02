import { Button } from '@/components/ui/button'
import { ProgressBar } from '@/components/ui/ProgressBar'
import { useEffect, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import { Images, Scan } from '@/components/ui/icons'
import type { Outcome } from '@/lib/detections'
import { imageFile } from '@/lib/image-file'
import { inferenceClient } from '@/lib/inference-client'
import { FEW_CLASSES } from '@/lib/auto-label'
import { classesText, classesToStore, classLabelsOf, DETECT_PERCENT } from '@/lib/model-settings'
import type { Annotation, ImageData } from '@/types/annotations'
import { ClassList } from './auto-label/ClassList'
import { ModelSettingsFields } from './model-settings/ModelSettingsFields'
import { ProjectSettingsLine } from './model-settings/ProjectSettingsLine'
import { Panel, RunButton, Switch } from './annotation/PanelParts'
import type { PanelProps } from './annotation/panel-props'
import { announce, failure, howText, useModelSettings } from './annotation/panel-state'
import { plural } from '@/lib/plural'
import { generateUUID } from '@/lib/utils'

const NO_CLASSES: string[] = []

/** Labels that are named before the rest is only counted. */
const NAMED = 8

export function AutoDetectPanel({ labels, selectedLabelId, currentImage, images, loadAllAnnotations, onAnnotationsCreated, onClose, selectedModel, settings: ofProject, projectId }: PanelProps & { loadAllAnnotations: () => Promise<Annotation[]> }) {
  const classes = selectedModel.capabilities.classes ?? NO_CLASSES
  const { settings, change, percent, kind, parameters: { threshold } } = useModelSettings(selectedModel, ofProject, DETECT_PERCENT)
  const labelOf = classLabelsOf(classes, labels, settings)
  const [isRunning, setIsRunning] = useState(false)
  const [isBatch, setIsBatch] = useState(false)
  const [progress, setProgress] = useState<{ current: number; total: number; skipped: number } | null>(null)
  const isCancelled = useRef(false)
  useEffect(() => () => { isCancelled.current = true }, [])

  const detect = async (image: ImageData, runId?: string): Promise<Outcome> => {
    const nothing = { found: 0, added: 0 }
    const found = await inferenceClient.autoDetect(selectedModel, { image: await imageFile(image), threshold })
    if (found.num_objects === 0) return nothing
    // A model that lists no classes finds one kind of thing, which gets the label for new shapes. A class without a label is left out
    const labelAt = (i: number) => classes.length > 0 && found.labels?.length ? labelOf[found.labels[i]] : selectedLabelId
    const kept = found.boxes.flatMap((_, i) => labelAt(i) ? [i] : [])
    if (kept.length === 0) return nothing
    const of = <T,>(items: T[]) => items.length > 0 ? kept.map(i => items[i]) : []
    return onAnnotationsCreated({
      boxes: of(found.boxes), masks: of(found.masks), scores: of(found.scores), labelIds: kept.map(i => labelAt(i)!), annotationType: kind, imageId: image.id, modelId: selectedModel.id, modelName: selectedModel.name, runId,
      settings: { threshold },
    })
  }

  const run = async () => {
    if (!currentImage) return
    const outcome = await detect(currentImage)
    if (outcome.found === 0) toast.error('Nothing found, or only classes without a label')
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

  const common = { disabled: isRunning } as const
  const used = new Set(Object.values(labelOf))
  const given = labels.filter(({ id }) => used.has(id))
  const share = progress && Math.round((progress.current / progress.total) * 100)

  return (
    <Panel
      icon={Scan} title="Auto-Detect" onClose={onClose}
      intro={<><strong className="font-medium">{selectedModel.name}</strong> will automatically detect all objects in the image without prompts.</>}
      footer={progress ? (
        <div className="space-y-2 text-sm text-gray-700">
          <p role="status" className="flex justify-between"><span>Processing {progress.current} / {progress.total}</span><span className="type-figure">{share}%</span></p>
          <ProgressBar done={progress.current} total={progress.total} />
          {progress.skipped > 0 && <p className="text-xs text-gray-600">{plural(progress.skipped, 'image')} skipped (already detected)</p>}
          <Button variant="outline" className="w-full" onClick={() => { isCancelled.current = true }}>Cancel</Button>
        </div>
      ) : (
        <RunButton icon={isBatch ? Images : Scan} busy={isRunning && 'Detecting...'} blocked={classes.length > 0 && given.length === 0 ? 'None of its classes has a label' : !isBatch && !currentImage && 'There is no image to work on'} onClick={() => void start()}>
          {isBatch ? `Run on All ${images.length} Images` : 'Run Auto-Detect'}
        </RunButton>
      )}
    >
      {ofProject && classes.length > 0 && (given.length > 0 ? (
        <div>
          <h3 className="mb-2 text-sm font-medium text-gray-700">Labels it can give</h3>
          <ul className="flex flex-wrap gap-x-4 gap-y-1.5 text-sm text-gray-900">
            {given.slice(0, NAMED).map(({ id, name, color }) => (
              <li key={id} className="flex min-w-0 items-center gap-2"><span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ backgroundColor: color }} /><span title={name} className="truncate">{name}</span></li>
            ))}
            {given.length > NAMED && <li className="text-gray-600">and {(given.length - NAMED).toLocaleString()} more</li>}
          </ul>
        </div>
      ) : <p className="text-sm text-gray-700">None of its classes has a label in this project yet, so nothing it finds could be kept.</p>)}
      {classes.length === 0 && labels.length > 0 && (
        <p className="text-sm text-gray-700">Everything found gets the label <strong className="font-medium">{labels.find(l => l.id === selectedLabelId)?.name ?? '(none selected)'}</strong>.</p>
      )}
      {ofProject && projectId !== null ? (
        <ProjectSettingsLine projectId={projectId} modelId={selectedModel.id}>{classes.length > 0 ? `${classesText(classes, labelOf)}. ${howText(percent, kind)}` : howText(percent, kind)}</ProjectSettingsLine>
      ) : (
        <>
          {classes.length > 0 && labels.length > 0 && (
            <div className="-mx-4 border-t border-rule">
              <ClassList key={selectedModel.id} classes={classes} chosen={labelOf} labels={labels} isCompact={classes.length > FEW_CLASSES} onChange={chosen => change({ classes: classesToStore(classes, labels, chosen) })} />
            </div>
          )}
          <ModelSettingsFields {...common} model={selectedModel} settings={settings} start={DETECT_PERCENT} onChange={change} />
        </>
      )}
      {images.length > 1 && (
        <div className="border-t border-rule pt-4">
          <Switch {...common} name="Run on all images" value={isBatch} onChange={setIsBatch} />
          {isBatch && <p className="text-xs text-gray-600 mt-2">Goes through {plural(images.length, 'image')} and skips those where this model found something before.</p>}
        </div>
      )}
    </Panel>
  )
}
