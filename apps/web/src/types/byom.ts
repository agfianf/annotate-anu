/**
 * BYOM (Bring Your Own Model) type definitions
 */

export type OutputType = 'bbox' | 'polygon' | 'mask'
export type ModelType = 'detection' | 'segmentation' | 'hybrid'
export type ModelProvider = 'sam3' | 'byom' | 'moondream' | 'vision-llm'
/** How api-core talks to a model: by posting a form, or in the chat completions format of OpenAI that vision LLMs speak. */
export type ApiFormat = 'multipart' | 'openai_chat'
/** How a vision LLM gives the corners of a box: their order, and what they are measured in. */
export type CoordinateFormat = 'xyxy_1000' | 'yxyx_1000' | 'xyxy_1' | 'xyxy_pixels'

export interface ModelCapabilities {
  supports_text_prompt: boolean
  supports_bbox_prompt: boolean
  supports_auto_detect: boolean
  supports_class_filter: boolean
  supports_classification: boolean
  supports_query?: boolean      // VQA (visual question answering)
  // Moondream-specific capabilities
  supports_detect?: boolean     // Zero-shot detection with object name
  supports_segment?: boolean    // SVG path segmentation
  supports_ocr?: boolean        // Text extraction
  supports_caption?: boolean    // Image captioning
  supports_point?: boolean      // Object center coordinates
  output_types: OutputType[]
  classes?: string[]
  model_type?: ModelType  // For easy UI logic
  is_mock?: boolean  // Indicates locally-mocked model (no external API)
}

export interface MoondreamConfig {
  hostingType: 'cloud' | 'self-hosted'
  apiKey?: string
  baseUrl?: string
}

export interface ResponseMapping {
  boxes_field: string
  scores_field: string
  masks_field?: string | null
  labels_field?: string | null
  num_objects_field?: string | null
}

export interface EndpointConfig {
  inference_path: string
  health_path?: string
  response_mapping?: ResponseMapping | null
  api_format?: ApiFormat
  /** For vision LLMs, as are the two below. */
  model_name?: string
  coordinate_format?: CoordinateFormat
  /** Larger images are made smaller before they are sent. */
  max_image_side?: number
}

export interface RegisteredModel {
  id: string
  name: string
  endpoint_url: string
  api_format?: ApiFormat
  capabilities: ModelCapabilities | null
  endpoint_config?: EndpointConfig | null
  description: string | null
  is_active: boolean
  is_healthy: boolean
  last_health_check: string | null
  created_at: string
  updated_at: string
}

export interface ModelRegistrationRequest {
  name: string
  endpoint_url: string
  auth_token?: string
  description?: string
  capabilities?: ModelCapabilities
  endpoint_config?: EndpointConfig | null
}

export interface ModelUpdateRequest {
  name?: string
  endpoint_url?: string
  auth_token?: string
  description?: string
  capabilities?: ModelCapabilities
  endpoint_config?: EndpointConfig | null
  is_active?: boolean
}

export interface ModelHealthResponse {
  model_id: string
  is_healthy: boolean
  status_message: string
  response_time_ms: number | null
  checked_at: string
}

export interface ModelListResponse {
  models: RegisteredModel[]
  total: number
}

/**
 * Unified model interface for runtime use (includes SAM3 built-in)
 */
export interface AvailableModel {
  id: string
  name: string
  type: 'builtin' | 'byom'
  provider?: ModelProvider
  endpoint_url: string
  auth_token?: string  // Only for BYOM models
  moondream_config?: MoondreamConfig  // Only for Moondream models
  capabilities: ModelCapabilities
  is_healthy: boolean
  description?: string
}

/**
 * Inference parameters for different modes
 */
export interface BaseInferenceParams {
  image: File
  threshold?: number
  mask_threshold?: number
  return_visualization?: boolean
  simplify_tolerance?: number
}

export interface TextPromptParams extends BaseInferenceParams {
  text_prompt: string
}

export interface BboxPromptParams extends BaseInferenceParams {
  /** Bounding boxes: [x1, y1, x2, y2, label] where label is 1=positive, 0=negative */
  bounding_boxes: Array<[number, number, number, number, number]>
}

export interface AutoDetectParams extends BaseInferenceParams {
  class_filter?: string[]
}

/**
 * Inference result structure (compatible with SAM3 and detection models)
 */
export interface InferenceResult {
  num_objects: number
  boxes: Array<[number, number, number, number]>
  scores: number[]
  masks: Array<{
    polygons: Array<Array<[number, number]>>
    area: number
  }>
  labels?: string[]  // Class labels from detection models
  processing_time_ms: number
  visualization_base64?: string
}

/**
 * Standard API response wrapper
 */
export interface APIResponse<T> {
  data: T
  message: string
  status_code: number
}

/**
 * Classification types
 */
export interface ClassPrediction {
  class_name: string
  probability: number
}

export interface ClassificationResult {
  predicted_class: string
  confidence: number
  top_k_predictions: ClassPrediction[]
  class_probabilities?: Record<string, number>
  processing_time_ms: number
  model_id: string
}

export interface ClassificationParams extends BaseInferenceParams {
  top_k?: number
}

/** What a vision LLM answers to a question about an image. */
export interface QueryResult {
  answers: string[]
  processing_time_ms: number
  model_id: string
}

/**
 * Moondream-specific types
 */
export interface MoondreamDetectResult {
  objects: Array<{
    x_min: number
    y_min: number
    x_max: number
    y_max: number
  }>
}

export interface MoondreamSegmentResult {
  path: string  // SVG path data
  bbox: {
    x_min: number
    y_min: number
    x_max: number
    y_max: number
  }
}

export interface MoondreamPointResult {
  points: Array<{
    x: number
    y: number
  }>
}

export interface MoondreamQueryResult {
  answer: string
}

export interface MoondreamCaptionResult {
  caption: string
}

export interface MoondreamDetectParams {
  image: File
  object: string
}

export interface MoondreamSegmentParams {
  image: File
  object: string
}

export interface MoondreamQueryParams {
  image: File
  question: string
}

export interface MoondreamCaptionParams {
  image: File
  length?: 'short' | 'long'
}

export interface MoondreamPointParams {
  image: File
  object: string
}
