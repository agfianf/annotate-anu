/** What a model can do and how its answers are read. The model type fills these in; they stay open to changes. */

import { TagInput } from '@/components/ui/TagInput'
import { TextField } from '@/components/ui/TextField'
import type { ModelCapabilities, ModelRegistrationRequest, OutputType, ResponseMapping } from '@/types/byom'

type Ability = keyof Omit<ModelCapabilities, 'output_types' | 'classes' | 'model_type' | 'is_mock'>

const ABILITIES: { key: Ability; name: string; description: string }[] = [
  { key: 'supports_auto_detect', name: 'Finds objects by itself', description: 'Returns every object it knows, without a prompt' },
  { key: 'supports_text_prompt', name: 'Text prompt', description: 'Takes a description such as "cat"' },
  { key: 'supports_bbox_prompt', name: 'Box prompt', description: 'Takes a drawn box and returns the shape in it' },
  { key: 'supports_class_filter', name: 'Class filter', description: 'Can return only some of its classes' },
  { key: 'supports_classification', name: 'Image classification', description: 'Gives the whole image one class' },
]

const VISION_LANGUAGE_ABILITIES: typeof ABILITIES = [
  { key: 'supports_detect', name: 'Detection by description', description: 'Boxes for anything you can describe' },
  { key: 'supports_segment', name: 'Segmentation by description', description: 'Polygons for anything you can describe' },
  { key: 'supports_ocr', name: 'Text recognition', description: 'Reads the text in an image' },
  { key: 'supports_query', name: 'Questions about an image', description: 'Used for tagging with AI' },
]

/** What the server knows to ask a vision LLM for. */
const VISION_LLM_ABILITIES: typeof ABILITIES = [
  { key: 'supports_text_prompt', name: 'Objects by name', description: 'Boxes for anything you can describe' },
  { key: 'supports_query', name: 'Questions about an image', description: 'Used for tagging with AI' },
]

const OUTPUT_TYPES: { key: OutputType; name: string }[] = [
  { key: 'bbox', name: 'Boxes' },
  { key: 'polygon', name: 'Polygons' },
  { key: 'mask', name: 'Masks' },
]

const ANSWER_FIELDS: { key: keyof ResponseMapping; name: string; example: string; hint: string }[] = [
  { key: 'boxes_field', name: 'Boxes', example: 'predictions.boxes', hint: 'A list of [x1, y1, x2, y2] in pixels.' },
  { key: 'scores_field', name: 'Confidence', example: 'predictions.confidence', hint: 'Numbers from 0 to 1, in the order of the boxes.' },
  { key: 'labels_field', name: 'Class names', example: 'predictions.class_names', hint: 'Optional. One for each box.' },
  { key: 'masks_field', name: 'Masks', example: 'predictions.masks', hint: 'Optional. Leave empty if the model has none.' },
  { key: 'num_objects_field', name: 'Number of objects', example: 'predictions.count', hint: 'Optional. Counted from the boxes if empty.' },
]

function Checkbox({ name, description, checked, onChange }: { name: string; description?: string; checked: boolean; onChange: () => void }) {
  return (
    <label className="flex cursor-pointer items-start gap-2.5 -mx-2 rounded-xs px-2 py-1.5 hover:bg-band">
      <input type="checkbox" checked={checked} onChange={onChange} className="mt-0.5 h-4 w-4 accent-brand-600" />
      <span className="text-sm">
        <span className="font-medium text-gray-900">{name}</span>
        {description && <span className="block text-xs text-gray-600">{description}</span>}
      </span>
    </label>
  )
}

const legend = 'mb-1.5 text-sm font-medium text-gray-800'

interface TechnicalFieldsProps {
  model: ModelRegistrationRequest
  onChange: (update: (model: ModelRegistrationRequest) => ModelRegistrationRequest) => void
  isVisionLanguageModel: boolean
  isVisionLlm: boolean
}

export function TechnicalFields({ model, onChange, isVisionLanguageModel, isVisionLlm }: TechnicalFieldsProps) {
  const capabilities = model.capabilities!
  const endpoint = model.endpoint_config!
  const setCapabilities = (change: (capabilities: ModelCapabilities) => Partial<ModelCapabilities>) =>
    onChange((previous) => ({ ...previous, capabilities: { ...previous.capabilities!, ...change(previous.capabilities!) } }))

  const showVisionLanguage = isVisionLanguageModel || VISION_LANGUAGE_ABILITIES.some(({ key }) => capabilities[key])
  const abilities = isVisionLlm ? VISION_LLM_ABILITIES : showVisionLanguage ? [...ABILITIES, ...VISION_LANGUAGE_ABILITIES] : ABILITIES

  return (
    <div className="space-y-6">
      <fieldset>
        <legend className={legend}>What it can do</legend>
        <div className="grid sm:grid-cols-2">
          {abilities.map(({ key, name, description }) => (
            <Checkbox
              key={key}
              name={name}
              description={description}
              checked={capabilities[key] ?? false}
              onChange={() => setCapabilities((previous) => ({ [key]: !previous[key] }))}
            />
          ))}
        </div>
      </fieldset>

      {!isVisionLlm && (
        <fieldset>
          <legend className={legend}>What it returns</legend>
          <div className="flex flex-wrap gap-x-4">
            {OUTPUT_TYPES.map(({ key, name }) => (
              <Checkbox
                key={key}
                name={name}
                checked={capabilities.output_types.includes(key)}
                onChange={() =>
                  setCapabilities(({ output_types }) => ({
                    output_types: output_types.includes(key) ? output_types.filter((type) => type !== key) : [...output_types, key],
                  }))
                }
              />
            ))}
          </div>
        </fieldset>
      )}

      <TextField
        label="Path of the prediction endpoint"
        value={endpoint.inference_path}
        onChange={(event) =>
          onChange((previous) => ({ ...previous, endpoint_config: { ...previous.endpoint_config!, inference_path: event.target.value } }))
        }
        placeholder="/inference"
        hint="Added to the address above."
      />

      {isVisionLlm ? (
        <TextField
          label="Longest side of an image, in pixels"
          type="number"
          min={256}
          max={8192}
          value={endpoint.max_image_side ?? ''}
          onChange={(event) => {
            const max_image_side = event.target.valueAsNumber || undefined
            onChange((previous) => ({ ...previous, endpoint_config: { ...previous.endpoint_config!, max_image_side } }))
          }}
          hint="Larger images are made smaller before they are sent. More pixels show small objects better, take longer and cost more."
        />
      ) : (
        <>
          <fieldset>
            <legend className="text-sm font-medium text-gray-800">Where to find the results in its answer</legend>
            <p className="mb-3 text-sm text-gray-600">Put a dot between levels, as in predictions.boxes.</p>
            <div className="grid gap-4 sm:grid-cols-2">
              {ANSWER_FIELDS.map(({ key, name, example, hint }) => (
                <TextField
                  key={key}
                  label={name}
                  value={endpoint.response_mapping?.[key] ?? ''}
                  placeholder={example}
                  hint={hint}
                  onChange={(event) =>
                    onChange((previous) => ({
                      ...previous,
                      endpoint_config: {
                        ...previous.endpoint_config!,
                        response_mapping: { ...previous.endpoint_config!.response_mapping, [key]: event.target.value || undefined } as ResponseMapping,
                      },
                    }))
                  }
                />
              ))}
            </div>
          </fieldset>

          <div>
            <p className={legend}>Classes it knows</p>
            <TagInput
              value={capabilities.classes ?? []}
              onChange={(classes) => setCapabilities(() => ({ classes: classes.length > 0 ? classes : undefined }))}
              placeholder="car, person, truck"
              aria-label="Classes it knows"
            />
            <p className="mt-1.5 text-sm text-gray-600">Optional. Press comma or Enter after each class.</p>
          </div>
        </>
      )}
    </div>
  )
}
