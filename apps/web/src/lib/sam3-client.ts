import axios from 'axios'
import type { APIResponse, InferenceResult } from '../types/byom'
import apiClient from './api-client'
import { sendPrompt, type PromptImage } from './sam3-prompt'

export type SAM3Response = APIResponse<InferenceResult>

const API_BASE_URL = import.meta.env.VITE_SAM3_API_URL !== undefined
  ? import.meta.env.VITE_SAM3_API_URL
  : 'http://localhost:18710'
const TIMEOUT = 120_000

/** SAM3 takes the same sign-in as api-core, so the shared client sends it and renews it. */
const post = <T>(path: string, form: FormData, signal?: AbortSignal) =>
  apiClient.post<T>(`/api/v1/sam3/${path}`, form, { baseURL: API_BASE_URL, headers: { 'Content-Type': 'multipart/form-data' }, timeout: TIMEOUT, signal }).then(response => response.data)
const prompt = (kind: 'text' | 'bbox' | 'point') => (form: FormData) => post<SAM3Response>(`inference/${kind}`, form)

interface MaskOptions {
  threshold?: number
  mask_threshold?: number
  simplify_tolerance?: number
  return_visualization?: boolean
}

export const sam3Client = {
  /** Encodes an image ahead of its first prompt, for clicks or for text and boxes. Resolves to the key that can take its place. */
  async prepare(image: File, forPoints: boolean, signal?: AbortSignal): Promise<string> {
    const form = new FormData()
    form.append('image', image)
    form.append('for_points', String(forPoints))
    return (await post<APIResponse<{ image_key: string }>>('prepare', form, signal)).data.image_key
  },

  /** Segments everything that fits a description. */
  textPrompt: (params: PromptImage & MaskOptions & { text_prompt: string }) => sendPrompt(prompt('text'), { ...params }),

  /** Segments what is like the content of the boxes: [x1, y1, x2, y2, 1 to include or 0 to exclude]. */
  bboxPrompt: (params: PromptImage & MaskOptions & { bounding_boxes: Array<[number, number, number, number, number]> }) => sendPrompt(prompt('bbox'), { ...params }),

  /** Segments the one object at the given points. */
  pointPrompt: (params: PromptImage & { points: Array<[number, number]>; point_labels?: number[]; simplify_tolerance?: number }) => sendPrompt(prompt('point'), { ...params }),

  async health(): Promise<{ status: string }> {
    return (await axios.get(`${API_BASE_URL}/api/v1/sam3/health`)).data
  },
}
