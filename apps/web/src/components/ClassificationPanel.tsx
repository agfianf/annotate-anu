import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import toast from 'react-hot-toast'
import { Tags } from '@/components/ui/icons'
import { imageClassesKey } from '@/hooks/useImageClasses'
import { imageClassesApi } from '@/lib/api-client'
import { describeError } from '@/lib/api-error'
import { imageFile } from '@/lib/image-file'
import { outcomeText, type ClassificationOutcome } from '@/lib/image-classes'
import { inferenceClient } from '@/lib/inference-client'
import { generateUUID } from '@/lib/utils'
import type { ClassificationResult } from '@/types/byom'
import { Panel, RunButton } from './annotation/PanelParts'
import type { PanelProps } from './annotation/panel-props'
import { failure, useResultFor } from './annotation/panel-state'
import { ProjectSettingsLine } from './model-settings/ProjectSettingsLine'

/** So many of the classes, the surest first. */
const SHOWN = 5
/** Rounded down, so that 100% means it. */
const percent = (share: number) => `${(Math.floor(share * 1000 + 1e-6) / 10).toFixed(1)}%`

/** What became of the answer, and whether it is gone although it was worth something. */
interface Kept { isLost: boolean; text: string }

export function ClassificationPanel({ currentImage, onClose, selectedModel, settings, projectId }: Pick<PanelProps, 'currentImage' | 'onClose' | 'selectedModel' | 'settings' | 'projectId'>) {
  const [isRunning, setIsRunning] = useState(false)
  const [result, setResult] = useResultFor<ClassificationResult>(currentImage)
  const [kept, setKept] = useResultFor<Kept>(currentImage)
  const queryClient = useQueryClient()

  /** Hands the answer to the project, which knows what it means. */
  const suggest = async (jobImageId: string, found: ClassificationResult): Promise<Kept> => {
    try {
      const outcome: ClassificationOutcome = await imageClassesApi.suggest(jobImageId, {
        run: { id: generateUUID(), model_id: selectedModel.id, model_name: selectedModel.name },
        predicted_class: found.predicted_class,
        confidence: Math.min(1, Math.max(0, found.confidence)),
      })
      queryClient.setQueryData(imageClassesKey(jobImageId), outcome.questions)
      return { isLost: outcome.outcome === 'no_question' || outcome.outcome === 'no_tag', text: outcomeText(outcome) }
    } catch (error) {
      return { isLost: true, text: `The answer could not be kept as a suggestion. ${describeError(error)}` }
    }
  }

  const classify = async () => {
    if (!currentImage) return
    setIsRunning(true)
    setResult(currentImage.id, null)
    setKept(currentImage.id, null)
    try {
      const found = await inferenceClient.classify(selectedModel, { image: await imageFile(currentImage), top_k: SHOWN })
      setResult(currentImage.id, found)
      if (projectId !== null && currentImage.jobImageId) setKept(currentImage.id, await suggest(currentImage.jobImageId, found))
      else toast.success(`Classified as "${found.predicted_class}" (${percent(found.confidence)})`)
    } catch (error) {
      toast.error(failure(error, selectedModel))
    } finally {
      setIsRunning(false)
    }
  }

  return (
    <Panel
      icon={Tags} title="Classify Image" onClose={onClose}
      intro={<><strong className="font-medium">{selectedModel.name}</strong> will analyze the entire image and predict what it contains.</>}
      footer={<RunButton icon={Tags} busy={isRunning && 'Classifying...'} blocked={!currentImage && 'There is no image to work on'} onClick={() => void classify()}>Classify Image</RunButton>}
    >
      {result && (
        <div className="space-y-4">
          <div className="border-l-2 border-brand-500 pl-3">
            <p className="text-sm text-gray-600">Top prediction</p>
            <p className="type-finding capitalize text-gray-900">{result.predicted_class}</p>
            <p className="mt-0.5 text-sm text-gray-600"><span className="type-figure">{percent(result.confidence)}</span> confidence</p>
            {kept && <p role="status" className={`mt-2 text-sm ${kept.isLost ? 'text-amber-800' : 'text-gray-900'}`}>{kept.text}</p>}
          </div>
          <div>
            <h3 className="mb-3 text-sm font-medium text-gray-700">Top {result.top_k_predictions.length} Predictions</h3>
            <ol className="space-y-2 text-sm">
              {result.top_k_predictions.map(({ class_name, probability }, i) => (
                <li key={class_name} className="flex items-center gap-3">
                  <span className="type-figure w-6 text-gray-600">{i + 1}.</span>
                  <div className="flex-1">
                    <div className="flex justify-between mb-1"><span className="font-medium text-gray-700 capitalize">{class_name}</span><span className="type-figure text-gray-600">{percent(probability)}</span></div>
                    <div className="h-1 bg-gray-200"><div className="h-1 bg-brand-600" style={{ width: `${probability * 100}%` }} /></div>
                  </div>
                </li>
              ))}
            </ol>
          </div>
          <p className="text-xs text-gray-600 text-center">Processed in {result.processing_time_ms.toFixed(0)} ms</p>
        </div>
      )}
      {projectId !== null && (
        <ProjectSettingsLine projectId={projectId} modelId={selectedModel.id}>
          {settings?.question || (kept && !kept.isLost) ? 'The answer becomes a suggestion for the class of the image, which counts once somebody accepts it.' : 'This project has not said what this model answers, so its answers are shown and not kept.'}
        </ProjectSettingsLine>
      )}
    </Panel>
  )
}
