/** What the app has to know about a registered model to ask it the right way, and what vision LLMs need when they are registered. */

import type { AvailableModel, CoordinateFormat, ModelProvider, RegisteredModel } from '../types/byom'

/** What Moondream can do, each of which a model can lack. */
const MOONDREAM_ABILITIES = ['supports_query', 'supports_detect', 'supports_segment', 'supports_ocr', 'supports_caption', 'supports_point'] as const

const hasMoondreamAbility = (can: RegisteredModel['capabilities']) => !!can && MOONDREAM_ABILITIES.some(ability => can[ability])

/** Moondream has an API of its own, with tools of its own on the canvas. API Core, which asks all models, goes by the same signs (`speaks_moondream`). */
export function detectProvider(model: Pick<RegisteredModel, 'endpoint_url' | 'capabilities' | 'api_format'>): ModelProvider {
  // First, because a server of any kind can have the word moondream in its address
  if (model.api_format === 'openai_chat') return 'vision-llm'
  if (model.api_format === 'standard' || model.api_format === 'sam3') return 'byom'
  if (model.endpoint_url.includes('moondream')) return 'moondream'
  return hasMoondreamAbility(model.capabilities) ? 'moondream' : 'byom'
}

/** Whether it can say what is in an image, which tagging needs. Moondream models that were registered before their abilities were stored name none, and can. */
export const answersQuestions = ({ provider, capabilities }: Pick<AvailableModel, 'provider' | 'capabilities'>) =>
  !!capabilities.supports_query || (provider === 'moondream' && !hasMoondreamAbility(capabilities))

/** What somebody would call it: by how it is asked for SAM3 and vision LLMs, by what it finds for all others. */
export type ModelKind = 'sam3' | 'vision-llm' | 'segmentation' | 'detection' | 'classification'

/** The same words wherever a kind is named: the registration form, the list of models and the menu of the annotation page. */
export const KIND_NAMES: Record<ModelKind, string> = {
  classification: 'Image classifier',
  detection: 'Detector',
  segmentation: 'Instance segmentation',
  sam3: 'SAM3',
  'vision-llm': 'Vision LLM',
}

export function kindOf({ provider, capabilities, api_format }: Pick<AvailableModel, 'provider' | 'capabilities' | 'api_format'>): ModelKind {
  if (provider === 'sam3' || api_format === 'sam3') return 'sam3'
  if (provider === 'vision-llm' || provider === 'moondream') return 'vision-llm'
  const findsObjects = capabilities.supports_auto_detect || capabilities.supports_text_prompt || capabilities.supports_bbox_prompt
  if (capabilities.supports_classification && !findsObjects) return 'classification'
  return givesOnlyBoxes({ capabilities }) ? 'detection' : 'segmentation'
}

/** Whether asking it for outlines would give nothing. */
export const givesOnlyBoxes = ({ capabilities }: Pick<AvailableModel, 'capabilities'>) => !capabilities.output_types.some(type => type !== 'bbox')

export const COORDINATE_FORMATS: ReadonlyArray<{ value: CoordinateFormat; name: string }> = [
  { value: 'xyxy_1000', name: '0 to 1000, x before y (GPT, Qwen3-VL)' },
  { value: 'yxyx_1000', name: '0 to 1000, y before x (Gemini)' },
  { value: 'xyxy_pixels', name: 'Pixels, x before y (Claude, Qwen2.5-VL)' },
  { value: 'xyxy_1', name: '0 to 1, x before y' },
]

const DEFAULT_COORDINATES: CoordinateFormat = 'xyxy_1000'

/** As the makers of the models describe it. */
const FAMILIES: ReadonlyArray<[RegExp, CoordinateFormat]> = [
  [/gemini/i, 'yxyx_1000'],
  [/claude|qwen-?2\.5/i, 'xyxy_pixels'],
  [/gpt|qwen-?3/i, 'xyxy_1000'],
]

/** How a model gives the corners of a box, if its family is known. */
export const coordinatesOf = (modelName: string): CoordinateFormat | undefined => FAMILIES.find(([name]) => name.test(modelName))?.[1]

/** The setting after the model name was changed. It follows the family; within one, and between unknown names, what was chosen by hand stays. */
export function coordinatesAfter(before: string, after: string, chosen: CoordinateFormat = DEFAULT_COORDINATES): CoordinateFormat {
  const known = coordinatesOf(after)
  return known === coordinatesOf(before) ? chosen : known ?? DEFAULT_COORDINATES
}
