/** The kinds of models that can be registered, and what registering one of each sends to API Core. */

import { KIND_NAMES } from '../../lib/vision-models'
import type { CoordinateFormat, EndpointConfig, ModelCapabilities, RegisteredModel } from '../../types/byom'

export type KindId = 'classifier' | 'detector' | 'segmenter' | 'sam3' | 'visionLlm'

/** The three that say what they are at `/info`. */
export type StandardKind = 'classifier' | 'detector' | 'segmenter'

export const KINDS: ReadonlyArray<{ id: KindId; name: string; description: string }> = [
  { id: 'classifier', name: KIND_NAMES.classification, description: 'One class for the whole image' },
  { id: 'detector', name: KIND_NAMES.detection, description: 'A box around each object' },
  { id: 'segmenter', name: KIND_NAMES.segmentation, description: 'An outline of each object' },
  { id: 'sam3', name: KIND_NAMES.sam3, description: 'Finds what you name or draw a box around' },
  { id: 'visionLlm', name: KIND_NAMES['vision-llm'], description: 'GPT, Gemini, Claude, Qwen' },
]

export const isStandard = (kind: KindId): kind is StandardKind => kind !== 'sam3' && kind !== 'visionLlm'

export const nameOfKind = (kind: KindId) => KINDS.find(({ id }) => id === kind)!.name

/** What a model says about itself at `/info`. */
export interface ModelInfo {
  name: string
  kind: 'objects' | 'labels'
  labels: string[]
  version?: string | null
  outlines?: boolean
}

export const kindOfInfo = ({ kind, outlines }: ModelInfo): StandardKind => kind === 'labels' ? 'classifier' : outlines ? 'segmenter' : 'detector'

/** Null for one that is talked to in another way, such as Moondream or a server whose fields were mapped. */
export function kindOfRegistered({ api_format, capabilities }: RegisteredModel): KindId | null {
  if (api_format === 'openai_chat') return 'visionLlm'
  if (api_format === 'sam3') return 'sam3'
  if (api_format !== 'standard' || !capabilities) return null
  return capabilities.supports_classification ? 'classifier' : capabilities.output_types.includes('polygon') ? 'segmenter' : 'detector'
}

const SAM3_ABILITIES: ModelCapabilities = {
  supports_text_prompt: true,
  supports_bbox_prompt: true,
  supports_auto_detect: false,
  supports_class_filter: false,
  supports_classification: false,
  output_types: ['polygon', 'mask'],
}

const VISION_LLM_ABILITIES: ModelCapabilities = {
  supports_text_prompt: true,
  supports_bbox_prompt: false,
  supports_auto_detect: false,
  supports_class_filter: false,
  supports_classification: false,
  supports_query: true,
  output_types: ['bbox'],
}

/** How API Core has to talk to it. A model that follows the standard tells its own abilities. */
export function setupOf(kind: KindId, llm: { modelName: string; coordinates: CoordinateFormat }): { capabilities?: ModelCapabilities; endpoint_config: EndpointConfig } {
  if (kind === 'sam3') return { capabilities: SAM3_ABILITIES, endpoint_config: { api_format: 'sam3' } }
  if (kind === 'visionLlm') return { capabilities: VISION_LLM_ABILITIES, endpoint_config: { api_format: 'openai_chat', model_name: llm.modelName.trim(), coordinate_format: llm.coordinates } }
  return { endpoint_config: { api_format: 'standard' } }
}
