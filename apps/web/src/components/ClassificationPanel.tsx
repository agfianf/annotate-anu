import { useState } from 'react'
import toast from 'react-hot-toast'
import { BarChart3, Tags, Trophy } from '@/components/ui/icons'
import { imageFile } from '@/lib/image-file'
import { inferenceClient } from '@/lib/inference-client'
import type { ClassificationResult } from '@/types/byom'
import { Panel, RunButton, Slider } from './annotation/PanelParts'
import type { PanelProps } from './annotation/panel-props'
import { failure, useResultFor } from './annotation/panel-state'

const percent = (share: number) => `${(share * 100).toFixed(1)}%`

export function ClassificationPanel({ currentImage, onClose, selectedModel }: Pick<PanelProps, 'currentImage' | 'onClose' | 'selectedModel'>) {
  const [topK, setTopK] = useState(5)
  const [isRunning, setIsRunning] = useState(false)
  const [result, setResult] = useResultFor<ClassificationResult>(currentImage)

  const classify = async () => {
    if (!currentImage) return
    setIsRunning(true)
    setResult(currentImage.id, null)
    try {
      const found = await inferenceClient.classify(selectedModel, { image: await imageFile(currentImage), top_k: topK })
      setResult(currentImage.id, found)
      toast.success(`Classified as "${found.predicted_class}" (${percent(found.confidence)})`)
    } catch (error) {
      toast.error(failure(error, selectedModel))
    } finally {
      setIsRunning(false)
    }
  }

  return (
    <Panel
      color="violet" icon={Tags} title="Classify Image" onClose={onClose}
      intro={<><strong className="font-medium">{selectedModel.name}</strong> will analyze the entire image and predict what it contains.</>}
      footer={<RunButton color="violet" icon={Tags} busy={isRunning && 'Classifying...'} blocked={!currentImage && 'There is no image to work on'} onClick={() => void classify()}>Classify Image</RunButton>}
    >
      <Slider color="violet" name={`Number of Predictions: ${topK}`} min={1} max={10} step={1} value={topK} onChange={setTopK} disabled={isRunning} />
      {result && (
        <div className="space-y-4">
          <div className="bg-violet-700 rounded-lg p-4 text-white">
            <p className="flex items-center gap-2 mb-2 text-sm font-medium"><Trophy className="w-5 h-5" />Top Prediction</p>
            <p className="text-2xl font-bold capitalize">{result.predicted_class}</p>
            <p className="mt-1">{percent(result.confidence)} confidence</p>
          </div>
          <div>
            <h3 className="flex items-center gap-2 mb-3 text-sm font-medium text-gray-700"><BarChart3 className="w-4 h-4 text-gray-600" />Top {result.top_k_predictions.length} Predictions</h3>
            <ol className="space-y-2 text-sm">
              {result.top_k_predictions.map(({ class_name, probability }, i) => (
                <li key={class_name} className="flex items-center gap-3">
                  <span className="w-6 text-gray-600">{i + 1}.</span>
                  <div className="flex-1">
                    <div className="flex justify-between mb-1"><span className="font-medium text-gray-700 capitalize">{class_name}</span><span className="text-gray-600">{percent(probability)}</span></div>
                    <div className="bg-gray-200 rounded-full h-2"><div className="bg-violet-500 h-2 rounded-full" style={{ width: `${probability * 100}%` }} /></div>
                  </div>
                </li>
              ))}
            </ol>
          </div>
          <p className="text-xs text-gray-600 text-center">Processed in {result.processing_time_ms.toFixed(0)} ms</p>
        </div>
      )}
    </Panel>
  )
}
