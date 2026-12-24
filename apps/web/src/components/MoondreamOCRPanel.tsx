import { useState } from 'react'
import toast from 'react-hot-toast'
import { Check, Copy, FileText } from '@/components/ui/icons'
import { copyText } from '@/lib/clipboard'
import { imageFile } from '@/lib/image-file'
import { MoondreamClient } from '@/lib/moondream-client'
import { Choices, LabelField, Panel, RunButton, TextField } from './annotation/PanelParts'
import type { PanelProps } from './annotation/panel-props'
import { failure, useDetectionLabel, useResultFor } from './annotation/panel-state'

const MODES = [
  { value: 'all', name: 'All Text', description: 'Extract all visible text', question: 'Transcribe all text visible in this image.' },
  { value: 'reading', name: 'Reading Order', description: 'Extract text in natural reading order', question: 'Transcribe the text in natural reading order.' },
  { value: 'table', name: 'Table', description: 'Extract table content preserving structure', question: 'Transcribe the table content, preserving structure.' },
  { value: 'custom', name: 'Custom', description: 'Ask a custom question about text', question: '' },
] as const

/** Reads the text of an image. */
export function MoondreamOCRPanel({ labels, selectedLabelId, currentImage, onAnnotationsCreated, onClose, selectedModel }: PanelProps) {
  const [mode, setMode] = useState<typeof MODES[number]['value']>('all')
  const [customQuestion, setCustomQuestion] = useState('')
  const [labelId, setLabelId] = useDetectionLabel(labels, selectedLabelId)
  const [isRunning, setIsRunning] = useState(false)
  const [text, setText] = useResultFor<string>(currentImage)
  const [isAnnotating, setIsAnnotating] = useState(true)

  const question = mode === 'custom' ? customQuestion.trim() : MODES.find(({ value }) => value === mode)!.question
  const blocked = !currentImage ? 'There is no image to work on' : !question && 'Enter a question first'
  const extract = async () => {
    if (!currentImage || blocked || isRunning) return
    setIsRunning(true)
    setText(currentImage.id, null)
    try {
      const client = new MoondreamClient({ baseUrl: selectedModel.endpoint_url, apiKey: selectedModel.auth_token })
      const { answer } = await client.query({ image: await imageFile(currentImage), question })
      if (!answer?.trim()) {
        toast.error('No text found in the image')
        return
      }
      setText(currentImage.id, answer)
      toast.success('Text extracted successfully')
    } catch (error) {
      toast.error(failure(error, selectedModel))
    } finally {
      setIsRunning(false)
    }
  }

  const add = () => {
    if (!currentImage || !text) return
    void onAnnotationsCreated({
      boxes: [[0, 0, currentImage.width, currentImage.height]], masks: [], scores: [1],
      annotationType: 'bbox', labelId, imageId: currentImage.id, modelId: selectedModel.id, attributes: { text },
    })
    toast.success('Added annotation with OCR text')
    setText(currentImage.id, null)
  }

  const common = { color: 'indigo', disabled: isRunning } as const
  return (
    <Panel
      color="indigo" icon={FileText} title="Moondream OCR" onClose={onClose}
      intro="Extract text from images using AI. Great for documents, signs, labels, and any visible text."
      footer={text && isAnnotating && <RunButton color="emerald" icon={Check} blocked={!labelId && 'Select a label first'} onClick={add}>Add Annotation with Text</RunButton>}
    >
      <Choices {...common} name="Extraction Mode" options={MODES} value={mode} onChange={setMode} />
      {mode === 'custom' && <TextField {...common} name="Question" placeholder="e.g., What numbers are on the license plate?" value={customQuestion} onChange={setCustomQuestion} onEnter={() => void extract()} />}
      <RunButton color="indigo" icon={FileText} busy={isRunning && 'Extracting...'} blocked={blocked} onClick={() => void extract()}>Extract Text</RunButton>
      {text && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-medium text-gray-700">Extracted Text</h3>
            <button
              onClick={() => void copyText(text).then(() => toast.success('Copied to clipboard'), () => toast.error('Failed to copy to clipboard'))}
              className="text-xs text-indigo-700 hover:underline flex items-center gap-1"
            >
              <Copy className="w-3 h-3" />
              Copy
            </button>
          </div>
          <pre className="p-3 bg-gray-50 rounded-lg border border-gray-200 max-h-48 overflow-y-auto text-sm text-gray-800 whitespace-pre-wrap font-mono">{text}</pre>
          <label className="flex items-center gap-3 text-sm text-gray-700">
            <input type="checkbox" checked={isAnnotating} onChange={event => setIsAnnotating(event.target.checked)} className="w-4 h-4 accent-indigo-600" />
            Create annotation with OCR text attribute
          </label>
          {isAnnotating && <LabelField {...common} name="Assign Label" labels={labels} value={labelId} onChange={setLabelId} />}
        </div>
      )}
    </Panel>
  )
}
