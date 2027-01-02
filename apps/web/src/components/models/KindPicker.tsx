import { MODEL_ICONS } from './model-icons'
import { KINDS, type KindId } from './kinds'

const ICONS = { classifier: MODEL_ICONS.classification, detector: MODEL_ICONS.detection, segmenter: MODEL_ICONS.segmentation, sam3: MODEL_ICONS.sam3, visionLlm: MODEL_ICONS['vision-llm'] }

export function KindPicker({ value, onChange }: { value: KindId | null; onChange: (kind: KindId) => void }) {
  return (
    <fieldset>
      <legend className="mb-2 text-sm font-medium text-gray-800">Kind of model</legend>
      <div className="grid pb-px">
        {KINDS.map(({ id, name, description }) => {
          const Icon = ICONS[id]
          return (
            <label
              key={id}
              className="relative -mb-px flex cursor-pointer items-center gap-3 border border-rule px-3 py-2 transition-colors hover:bg-band has-checked:z-10 has-checked:border-brand-600 has-checked:bg-brand-50 has-focus-visible:z-20 has-focus-visible:ring-2 has-focus-visible:ring-brand-600"
            >
              <input type="radio" name="model-kind" value={id} checked={value === id} data-autofocus={value === id || undefined} onChange={() => onChange(id)} className="sr-only" />
              <Icon className="size-6 shrink-0 text-gray-700" />
              <span className="min-w-0">
                <span className="block text-sm font-medium text-gray-900">{name}</span>
                <span className="block text-xs text-gray-600">{description}</span>
              </span>
            </label>
          )
        })}
      </div>
    </fieldset>
  )
}
