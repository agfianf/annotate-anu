/** Client for registered models: the registry itself, and inference through API Core. */

import axios from 'axios'
import type { ModelInfo } from '../components/models/kinds'
import type {
  APIResponse,
  AutoDetectParams,
  BboxPromptParams,
  ClassificationParams,
  ClassificationResult,
  InferenceResult,
  ModelHealthResponse,
  ModelListResponse,
  ModelRegistrationRequest,
  ModelTryResult,
  ModelUpdateRequest,
  MoondreamDetectResult,
  MoondreamOcrMode,
  MoondreamSegmentResult,
  QueryResult,
  RegisteredModel,
  TextPromptParams,
} from '../types/byom'
import apiClient from './api-client'
import { getApiErrorMessage } from './api-error'

/** Models can take long on their first call, when they are loaded. */
const TIMEOUT = 120_000

async function request<T>(method: 'get' | 'post' | 'patch' | 'delete', path: string, data?: unknown, params?: object): Promise<T> {
  try {
    const response = await apiClient.request<APIResponse<T>>({
      method,
      url: `/api/v1/${path}`,
      data,
      params,
      timeout: TIMEOUT,
      // The shared client sends JSON unless told otherwise, which would drop the image from a form
      headers: data instanceof FormData ? { 'Content-Type': 'multipart/form-data' } : undefined,
    })
    return response.data?.data
  } catch (error) {
    if (axios.isAxiosError(error) && (error.code === 'ERR_NETWORK' || error.code === 'ECONNABORTED')) {
      throw new Error('Cannot connect to API Core service. Is it running?', { cause: error })
    }
    throw new Error(getApiErrorMessage(error, 'The model request failed.'), { cause: error })
  }
}

function form(modelId: string, image: File, fields: object): FormData {
  const data = new FormData()
  data.append('image', image)
  data.append('model_id', modelId)
  for (const [name, value] of Object.entries(fields)) {
    if (value !== undefined) data.append(name, typeof value === 'object' ? JSON.stringify(value) : String(value))
  }
  return data
}

export const byomClient = {
  listModels: (includeInactive = false) =>
    request<ModelListResponse>('get', 'models', undefined, { include_inactive: includeInactive }),

  registerModel: (model: ModelRegistrationRequest) => request<RegisteredModel>('post', 'models', model),

  /** What a model that follows the standard says about itself, before it is registered. With `model_id` the stored token of that model is used when none is given, for its own address only. */
  look: (endpoint_url: string, auth_token?: string, model_id?: string) => request<ModelInfo>('post', 'models/look', { endpoint_url, auth_token, model_id }),

  /** Ask a model about one photo before it is registered or changed. Nothing is kept. */
  tryModel(model: ModelRegistrationRequest & { model_id?: string }, photo: File, text_prompt: string) {
    const data = new FormData()
    data.append('image', photo)
    data.append('model', JSON.stringify(model))
    if (text_prompt.trim()) data.append('text_prompt', text_prompt.trim())
    return request<ModelTryResult>('post', 'models/try', data)
  },

  getModel: (modelId: string) => request<RegisteredModel>('get', `models/${modelId}`),

  updateModel: (modelId: string, updates: ModelUpdateRequest) =>
    request<RegisteredModel>('patch', `models/${modelId}`, updates),

  deleteModel: (modelId: string) => request<void>('delete', `models/${modelId}`),

  checkHealth: (modelId: string) => request<ModelHealthResponse>('post', `models/${modelId}/health`, {}),

  /** Find objects with a registered model. */
  inferenceProxy(
    modelId: string,
    mode: 'text' | 'bbox' | 'auto',
    params: TextPromptParams | BboxPromptParams | AutoDetectParams,
  ): Promise<InferenceResult> {
    const { threshold, mask_threshold, return_visualization, simplify_tolerance } = params
    const prompt = mode === 'text' && 'text_prompt' in params ? { text_prompt: params.text_prompt }
      : mode === 'bbox' && 'bounding_boxes' in params ? { bounding_boxes: params.bounding_boxes }
      : mode === 'auto' && 'class_filter' in params ? { class_filter: params.class_filter || undefined }
      : {}
    return request('post', `inference/${mode}`, form(modelId, params.image, {
      threshold, mask_threshold, return_visualization, simplify_tolerance, ...prompt,
    }))
  },

  /** Labels for the whole image, without positions. */
  classifyProxy: (modelId: string, { image, top_k }: ClassificationParams): Promise<ClassificationResult> =>
    request('post', 'inference/classify', form(modelId, image, { top_k })),

  /** Short answers of a vision LLM or Moondream to a question about an image; without a question, what it sees. */
  query: (modelId: string, image: File, question: string): Promise<QueryResult> =>
    request('post', 'inference/query', form(modelId, image, { question })),

  /** What only Moondream can do. API Core asks it too, because it has the key. */
  moondream: {
    detect: (modelId: string, image: File, object: string): Promise<MoondreamDetectResult> =>
      request('post', 'moondream/detect', form(modelId, image, { object_name: object })),

    segment: (modelId: string, image: File, object: string): Promise<MoondreamSegmentResult> =>
      request('post', 'moondream/segment', form(modelId, image, { object_name: object })),

    /** The text in the image, or the answer to a question about it, word for word. */
    readText: (modelId: string, image: File, ask: { mode: MoondreamOcrMode } | { question: string }): Promise<{ answer: string }> =>
      request('post', 'moondream/ocr', form(modelId, image, ask)),
  },
}
