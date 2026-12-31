/** The known kinds of models. Choosing one fills in the technical part of the form. */

import type { PresetId } from './presets'

const TYPES: { id: PresetId; name: string; description: string }[] = [
  { id: 'yolov8', name: 'YOLOv8', description: 'Boxes' },
  { id: 'yolov11', name: 'YOLOv11', description: 'Boxes and polygons' },
  { id: 'ultralytics', name: 'Ultralytics', description: 'Boxes, polygons, masks' },
  { id: 'sam3', name: 'SAM3', description: 'Text and box prompts' },
  { id: 'visionLlm', name: 'Vision LLM', description: 'GPT, Gemini, Claude, Qwen, OpenRouter' },
  { id: 'moondream', name: 'Moondream', description: 'Small vision language model' },
  { id: 'mockClassifier', name: 'Classifier', description: 'One class per image' },
  { id: 'mockDetector', name: 'Detector', description: 'Boxes' },
  { id: 'mockSegmenter', name: 'Segmenter', description: 'Boxes and polygons' },
  { id: 'custom', name: 'Something else', description: 'Set it up yourself' },
]

export function ModelTypePicker({ value, onChange }: { value: PresetId | null; onChange: (id: PresetId) => void }) {
  return (
    <fieldset>
      <legend className="mb-2 text-sm font-medium text-gray-800">Kind of model</legend>
      <div className="grid grid-cols-2 pb-px pr-px sm:grid-cols-3">
        {TYPES.map(({ id, name, description }) => (
          <label
            key={id}
            className="relative -mb-px -mr-px cursor-pointer border border-rule px-3 py-2.5 transition-colors hover:bg-band has-checked:z-10 has-checked:border-brand-600 has-checked:bg-brand-50 has-focus-visible:z-20 has-focus-visible:ring-2 has-focus-visible:ring-brand-600"
          >
            <input type="radio" name="model-type" value={id} checked={value === id} onChange={() => onChange(id)} className="sr-only" />
            <span className="block text-sm font-medium text-gray-900">{name}</span>
            <span className="block text-xs text-gray-600">{description}</span>
          </label>
        ))}
      </div>
    </fieldset>
  )
}
