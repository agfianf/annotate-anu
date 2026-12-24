/** What the app has to know about a registered model to ask it the right way, and what vision LLMs need when they are registered. */

import type { AvailableModel, CoordinateFormat, ModelProvider, RegisteredModel } from '../types/byom'

/** Moondream has an API of its own, which the browser asks directly. Every other vision language model is asked by the server. */
export function detectProvider(model: Pick<RegisteredModel, 'endpoint_url' | 'capabilities' | 'api_format'>): ModelProvider {
  // First, because a server of any kind can have the word moondream in its address
  if (model.api_format === 'openai_chat') return 'vision-llm'
  if (model.endpoint_url.includes('moondream')) return 'moondream'
  const can = model.capabilities
  const isMoondream = can && (can.supports_query || can.supports_detect || can.supports_segment || can.supports_ocr || can.supports_caption || can.supports_point)
  return isMoondream ? 'moondream' : 'byom'
}

/** Whether it can say what is in an image, which tagging needs. */
export const answersQuestions = ({ provider, capabilities }: Pick<AvailableModel, 'provider' | 'capabilities'>) => provider === 'moondream' || !!capabilities.supports_query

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
