/** Prompts to the selected model. Requests go through the api-core proxy, which knows how to reach each model; only an image prepared at the built-in SAM3 is prompted there directly, because the proxy does not take image keys. */

import type { AutoDetectParams, AvailableModel, BboxPromptParams, ClassificationParams, ClassificationResult, InferenceResult, TextPromptParams } from '../types/byom'
import { byomClient } from './byom-client'
import { sam3Client } from './sam3-client'
import type { PromptImage } from './sam3-prompt'

export const isBuiltinSam3 = (model: AvailableModel | undefined) => model?.id === 'sam3'

type WithPromptImage<T> = Omit<T, 'image'> & PromptImage

const loaded = async ({ image }: PromptImage) => typeof image === 'function' ? image() : image

function assertSupports(isSupported: boolean | undefined, model: AvailableModel, what: string) {
  if (!isSupported) throw new Error(`Model ${model.name} does not support ${what}`)
}

export const inferenceClient = {
  async textPrompt(model: AvailableModel, params: WithPromptImage<TextPromptParams>): Promise<InferenceResult> {
    assertSupports(model.capabilities.supports_text_prompt, model, 'text prompts')
    if (isBuiltinSam3(model) && params.image_key) return (await sam3Client.textPrompt(params)).data
    return byomClient.inferenceProxy(model.id, 'text', { ...params, image: await loaded(params) })
  },

  async bboxPrompt(model: AvailableModel, params: WithPromptImage<BboxPromptParams>): Promise<InferenceResult> {
    assertSupports(model.capabilities.supports_bbox_prompt, model, 'bounding box prompts')
    if (isBuiltinSam3(model) && params.image_key) return (await sam3Client.bboxPrompt(params)).data
    return byomClient.inferenceProxy(model.id, 'bbox', { ...params, image: await loaded(params) })
  },

  async autoDetect(model: AvailableModel, params: AutoDetectParams): Promise<InferenceResult> {
    assertSupports(model.capabilities.supports_auto_detect, model, 'auto-detection')
    return byomClient.inferenceProxy(model.id, 'auto', params)
  },

  /** Labels for the whole image, not for places in it. */
  async classify(model: AvailableModel, params: ClassificationParams): Promise<ClassificationResult> {
    assertSupports(model.capabilities.supports_classification, model, 'classification')
    return byomClient.classifyProxy(model.id, params)
  },
}
