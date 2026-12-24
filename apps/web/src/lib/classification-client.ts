/**
 * API client for batch classification endpoints
 */

import apiClient from './api-client'

/** Per-class config for uncategorized mode */
export interface UncategorizedClassConfig {
  action: 'create' | 'existing'
  tagName?: string
  existingTagId?: string
}

/** New category configuration */
export interface NewCategoryConfig {
  name: string
  color: string
  tagNames: Record<string, string>
}

/** Structured label mapping configuration */
export interface LabelMappingConfig {
  mode: 'uncategorized' | 'categorized'
  // For uncategorized mode
  uncategorized?: Record<string, UncategorizedClassConfig>
  // For categorized mode
  categoryMode?: 'existing' | 'create'
  existingCategoryId?: string
  existingCategoryTagMapping?: Record<string, string>
  newCategory?: NewCategoryConfig
}

export interface BatchClassifyRequest {
  projectId: number
  modelId: string
  imageIds: string[]
  createTags?: boolean
  /** Structured label mapping configuration */
  labelMappingConfig?: LabelMappingConfig
}

export interface BatchClassifyStartResponse {
  job_id: string
  status: 'started'
  total: number
}

export interface ClassificationResult {
  image_id: string
  predicted_class: string
  confidence: number
  tag_created: boolean
}

export interface BatchClassifyProgress {
  job_id: string
  status: 'pending' | 'running' | 'completed' | 'failed' | 'started'
  processed: number
  failed: number
  total: number
  error?: string | null
  results?: ClassificationResult[]
}

/** Classify many images in the background. */
export async function startBatchClassification(request: BatchClassifyRequest): Promise<BatchClassifyStartResponse> {
  const form = new FormData()
  form.append('project_id', String(request.projectId))
  form.append('model_id', request.modelId)
  form.append('image_ids', JSON.stringify(request.imageIds))
  form.append('create_tags', String(request.createTags ?? true))
  if (request.labelMappingConfig) {
    form.append('label_mapping_config', JSON.stringify(request.labelMappingConfig))
  }
  const response = await apiClient.post<BatchClassifyStartResponse>('/api/v1/inference/batch-classify/start', form, {
    headers: { 'Content-Type': 'multipart/form-data' },
  })
  return response.data
}

export async function getBatchClassificationProgress(jobId: string): Promise<BatchClassifyProgress> {
  const response = await apiClient.get<BatchClassifyProgress>(`/api/v1/inference/batch-classify/progress/${jobId}`)
  return response.data
}
