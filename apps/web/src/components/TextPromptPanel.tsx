import { useEffect, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import { Bot } from '@/components/ui/icons'
import { promptImage } from '@/hooks/usePreparedImage'
import { takesNoMoreRequests } from '@/lib/api-error'
import { describeOutcome, type Outcome } from '@/lib/detections'
import { inferenceClient } from '@/lib/inference-client'
import { askForNames, labelNamed, namesIn } from '@/lib/text-prompt'
import { generateUUID } from '@/lib/utils'
import { WORDS_PERCENT } from '@/lib/model-settings'
import { givesOnlyBoxes } from '@/lib/vision-models'
import type { Annotation, ImageData, PromptMode } from '@/types/annotations'
import { Choices, LabelField, Panel, RunButton, TextField } from './annotation/PanelParts'
import type { PanelProps } from './annotation/panel-props'
import { announce, failure, howText, useDetectionLabel, useModelSettings, usePromptField } from './annotation/panel-state'
import { ModelSettingsFields } from './model-settings/ModelSettingsFields'
import { ProjectSettingsLine } from './model-settings/ProjectSettingsLine'
import { BatchProgressModal, type BatchProgressItem } from './ui/BatchProgressModal'
import { ImageSelectorModal } from './ui/ImageSelectorModal'

const MODES = [
  { value: 'single', name: 'This image', description: 'Runs on the image that is open' },
  { value: 'auto-apply', name: 'Auto-Apply', description: 'Runs by itself on every image you open that has no AI results yet' },
  { value: 'batch', name: 'Apply to All', description: 'Runs on the images you choose' },
] as const satisfies ReadonlyArray<{ value: PromptMode; name: string; description: string }>

export interface TextPromptPanelProps extends PanelProps {
  promptMode: PromptMode
  setPromptMode: (mode: PromptMode) => void
  currentAnnotations: Annotation[]
  /** The annotations of the current image are loaded, so it is known whether it already has generated ones. */
  annotationsReady: boolean
  /** Called when the prompt starts and stops running by itself on an image. */
  onLoadingChange: (loading: boolean) => void
  onTextPromptChange: (prompt: string) => void
}

export function TextPromptPanel({
  labels, selectedLabelId, currentImage, images, promptMode, setPromptMode, onAnnotationsCreated, onClose,
  currentAnnotations, annotationsReady, onLoadingChange, onTextPromptChange, selectedModel, settings: ofProject, projectId,
}: TextPromptPanelProps) {
  const [text, setText] = useState(() => localStorage.getItem('textPrompt') ?? '')
  const [labelId, setLabelId] = useDetectionLabel(labels, selectedLabelId)
  /** The label that the text named, and the one it took the place of. */
  const named = useRef<{ id: string; insteadOf: string } | null>(null)
  const onlyBoxes = givesOnlyBoxes(selectedModel)
  // It does not say how sure it is, so there is nothing to set
  const isVisionLlm = selectedModel.provider === 'vision-llm'
  const { settings, change, percent, kind, parameters } = useModelSettings(selectedModel, ofProject, WORDS_PERCENT)
  const { field, selectAgain } = usePromptField()
  const [isRunning, setIsRunning] = useState(false)
  const [isChoosing, setIsChoosing] = useState(false)
  const [batch, setBatch] = useState<{ items: BatchProgressItem[]; current: number } | null>(null)
  const isCancelled = useRef(false)
  /** The image auto-apply was last run on. It starts with the first run by hand, and is null until then. */
  const [applied, setApplied] = useState<string | null>(null)

  useEffect(() => {
    localStorage.setItem('textPrompt', text)
    onTextPromptChange(text)
  }, [text, onTextPromptChange])

  const changeText = (value: string) => {
    setText(value)
    // Whoever looks for “person” nearly always wants the label of that name.
    const label = value.includes(',') ? undefined : labelNamed(labels, value)
    // Another label may have been chosen since, in the panel or above the image
    const before = named.current?.id === labelId ? named.current.insteadOf : labelId
    named.current = label ? { id: label.id, insteadOf: before } : null
    // “car, wheel” begins as “car”
    if ((label?.id ?? before) !== labelId) setLabelId(label?.id ?? before)
  }

  /** Adds what is found to the image it was found on, which may no longer be the one on screen. */
  const detect = async (image: ImageData, runId?: string): Promise<Outcome> => {
    const { boxes, masks, scores, labelIds } = await askForNames(text, {
      labels, labelId, isOneByOne: !isVisionLlm,
      ask: async text_prompt => inferenceClient.textPrompt(selectedModel, { ...await promptImage(image, 'boxes'), text_prompt, ...parameters }),
    })
    if (boxes.length === 0) return { found: 0, added: 0 }
    return onAnnotationsCreated({ boxes, masks, scores, annotationType: kind, labelId, labelIds, imageId: image.id, modelId: selectedModel.id, modelName: selectedModel.name, runId, settings: { prompt: text, ...(isVisionLlm ? {} : parameters) } })
  }

  const run = async () => {
    if (!currentImage) return
    setIsRunning(true)
    try {
      const outcome = await detect(currentImage)
      if (outcome.found === 0) {
        toast.error(`Nothing found for "${text}". Try other words${isVisionLlm || ofProject ? '' : ', or let the model be less sure'}.`)
        return
      }
      announce(outcome)
      if (promptMode === 'auto-apply') setApplied(currentImage.id)
    } catch (error) {
      toast.error(failure(error, selectedModel))
    } finally {
      setIsRunning(false)
      selectAgain()
    }
  }

  const names = namesIn(text)
  const unnamed = names.filter(name => !labelNamed(labels, name))
  // Only of several names is the label told from the name
  const isAllNamed = names.length > 1 && unnamed.length === 0
  // A vision LLM may call an object something that nobody asked for
  const hasLabel = !!labelId || (isAllNamed && !isVisionLlm)
  const labelHint = names.length < 2 ? undefined
    : isAllNamed && isVisionLlm ? 'For what the model gives another name. The rest gets the label of its name.'
    : isAllNamed ? 'Not used: every name above is the name of a label, and gets that one.'
    : unnamed.length < names.length ? `For ${unnamed.join(', ')}. The other names get the label of the same name.`
    : 'For all of them. A name that is also the name of a label gets that one.'

  const isDue = promptMode === 'auto-apply' && applied !== null && annotationsReady && !isRunning && names.length > 0 && hasLabel
    && !!currentImage && applied !== currentImage.id && !currentAnnotations.some(a => a.isAutoGenerated)
  const applyNow = async () => {
    if (!currentImage) return
    const image = currentImage
    setIsRunning(true)
    onLoadingChange(true)
    // Whatever comes of it, so that a failing image is not tried over and over
    setApplied(image.id)
    try {
      const outcome = await detect(image)
      if (outcome.found === 0) toast(`Nothing found in "${image.name}"`)
      else toast.success(`${describeOutcome(outcome)} in "${image.name}"`)
    } catch (error) {
      toast.error(failure(error, selectedModel))
    } finally {
      setIsRunning(false)
      onLoadingChange(false)
    }
  }
  const latestApply = useRef(applyNow)
  useEffect(() => { latestApply.current = applyNow })
  useEffect(() => { if (isDue) void latestApply.current() }, [isDue])

  const changeMode = (mode: PromptMode) => {
    if (mode !== 'auto-apply') setApplied(null)
    setPromptMode(mode)
  }

  const runBatch = async (imageIds: string[]) => {
    const chosen = new Set(imageIds)
    const queue = images.filter(image => chosen.has(image.id))
    if (!window.confirm(`Process ${queue.length} image${queue.length !== 1 ? 's' : ''} with text prompt "${text}"?`)) return
    const items: BatchProgressItem[] = queue.map(({ name }) => ({ imageName: name, status: 'pending' }))
    const show = (current: number, change: Partial<BatchProgressItem>) => {
      items[current] = { ...items[current], ...change }
      setBatch({ items: [...items], current })
    }
    const runId = generateUUID()
    let empty = 0
    isCancelled.current = false
    for (const [i, image] of queue.entries()) {
      show(i, { status: 'processing' })
      try {
        const outcome = await detect(image, runId)
        if (isCancelled.current) break
        if (outcome.found === 0) empty++
        show(i, { status: 'success', result: outcome.found > 0 ? describeOutcome(outcome) : 'Nothing found' })
      } catch (error) {
        if (isCancelled.current) break
        const reason = failure(error, selectedModel)
        show(i, { status: 'error', error: reason })
        if (takesNoMoreRequests(error)) {
          // The server has waited already as long as it makes sense to
          for (let rest = i + 1; rest < items.length; rest++) show(rest, { status: 'error', error: 'Not asked, because the model takes no more requests' })
          toast.error(`Stopped at "${image.name}". ${reason}`)
          return
        }
      }
    }
    if (isCancelled.current) {
      toast('Batch processing cancelled')
      return
    }
    const succeeded = items.filter(item => item.status === 'success').length
    toast.success(`Batch complete: ${succeeded} succeeded${empty > 0 ? ` (nothing found in ${empty})` : ''}, ${items.length - succeeded} failed`)
  }
  useEffect(() => () => { isCancelled.current = true }, [])

  const isBatch = promptMode === 'batch'
  const blocked = names.length === 0 ? 'Describe what to look for first' : !hasLabel ? 'Select a label first' : !isBatch && !currentImage && 'There is no image to work on'
  const start = () => {
    if (blocked || isRunning) return
    if (isBatch) setIsChoosing(true)
    else void run()
  }
  const common = { disabled: isRunning } as const

  return (
    <>
      <Panel
        icon={Bot} title="Text-Prompt" onClose={onClose}
        intro={`Describe what objects you want to detect in natural language. The AI will automatically ${onlyBoxes ? 'find them and draw a box around each' : 'find and segment them'}.`}
        footer={<RunButton icon={Bot} busy={isRunning && 'Processing...'} blocked={blocked} onClick={start}>{isBatch ? 'Select Images & Process' : 'Run Auto-Annotate'}</RunButton>}
      >
        <TextField {...common} field={field} name="Text Prompt" placeholder="e.g., person, car, truck plate" value={text} onChange={changeText} onEnter={start} />
        <LabelField {...common} name="Assign Label" hint={labelHint} labels={labels} value={labelId} onChange={setLabelId} />
        <Choices {...common} name="Apply Mode" options={MODES} value={promptMode} onChange={changeMode} />
        {isVisionLlm ? null : ofProject && projectId !== null ? (
          <ProjectSettingsLine projectId={projectId} modelId={selectedModel.id}>{howText(percent, kind)}</ProjectSettingsLine>
        ) : (
          <ModelSettingsFields {...common} model={selectedModel} settings={settings} start={WORDS_PERCENT} onChange={change} />
        )}
      </Panel>
      <ImageSelectorModal isOpen={isChoosing} onClose={() => setIsChoosing(false)} images={images} onConfirm={ids => void runBatch(ids)} />
      <BatchProgressModal
        isOpen={batch !== null} progress={batch?.items ?? []} currentIndex={batch?.current ?? 0} total={batch?.items.length ?? 0}
        onCancel={() => {
          isCancelled.current = true
          setBatch(null)
        }}
      />
    </>
  )
}
