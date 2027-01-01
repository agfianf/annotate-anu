/**
 * Analytics API Client
 * API calls for analytics endpoints
 */

import type { AnnotationBoardData, ImageBoardData, ImageValues, ObjectBoardData, ObjectMeasuring } from '@/types/explore-boards';
import dataClient from './data-management-client';
import { filterContractToSearchParams, type ImageFilterContract } from './explore-filter-contract';

const measures = (projectId: string) => `/api/v1/projects/${projectId}/analytics/object-measures`;
const boards = (projectId: string) => `/api/v1/projects/${projectId}/analytics/boards`;

/**
 * Analytics API client
 */
export const analyticsApi = {
  /** Statistics of the images that match. Each chart leaves out its own filter. The pixels are a few hundred KB more to read for the server, so only on demand. */
  async getImageBoard(projectId: string, filters: ImageFilterContract, withPixels: boolean, signal?: AbortSignal): Promise<ImageBoardData> {
    const params = filterContractToSearchParams(filters);
    if (withPixels) params.append('pixels', 'true');
    const response = await dataClient.get<{ data: ImageBoardData }>(`${boards(projectId)}/images`, { params, signal });
    return response.data.data;
  },

  /** Statistics of the boxes and polygons on the images that match. */
  async getAnnotationBoard(projectId: string, filters: ImageFilterContract, signal?: AbortSignal): Promise<AnnotationBoardData> {
    const response = await dataClient.get<{ data: AnnotationBoardData }>(`${boards(projectId)}/annotations`, { params: filterContractToSearchParams(filters), signal });
    return response.data.data;
  },

  /** Statistics of the pixels inside the boxes and polygons. */
  async getObjectBoard(projectId: string, filters: ImageFilterContract, withPixels: boolean, signal?: AbortSignal): Promise<ObjectBoardData> {
    const params = filterContractToSearchParams(filters);
    if (withPixels) params.append('pixels', 'true');
    const response = await dataClient.get<{ data: ObjectBoardData }>(`${boards(projectId)}/objects`, { params, signal });
    return response.data.data;
  },

  /** Measures every object that was not measured since it got its shape, in the background. */
  async startMeasuringObjects(projectId: string): Promise<ObjectMeasuring> {
    const response = await dataClient.post<{ data: ObjectMeasuring }>(measures(projectId));
    return response.data.data;
  },

  async getMeasuringOfObjects(projectId: string, signal?: AbortSignal): Promise<ObjectMeasuring> {
    const response = await dataClient.get<{ data: ObjectMeasuring }>(measures(projectId), { signal });
    return response.data.data;
  },

  /** What was measured is kept. */
  async stopMeasuringObjects(projectId: string): Promise<void> {
    await dataClient.delete(measures(projectId));
  },

  /** Where single images stand in the charts, by their id. */
  async getImageValues(projectId: string, imageIds: string[], signal?: AbortSignal): Promise<Record<string, ImageValues>> {
    const response = await dataClient.post<{ data: Record<string, ImageValues> }>(`${boards(projectId)}/values`, { image_ids: imageIds }, { signal });
    return response.data.data;
  },

  // ============================================================================
  // QUALITY JOB ENDPOINTS (Background Processing with Progress Tracking)
  // ============================================================================

  /**
   * Start a background quality metrics processing job
   */
  async startQualityJob(
    projectId: string,
    batchSize: number = 50
  ): Promise<StartQualityJobResponse> {
    const response = await dataClient.post<{
      data: StartQualityJobResponse;
      message: string;
      success: boolean;
    }>(`/api/v1/projects/${projectId}/analytics/start-quality-job?batch_size=${batchSize}`);
    return response.data.data;
  },

  /**
   * Get real-time quality processing progress
   * Poll this every 2 seconds while processing is active.
   */
  async getQualityProgress(projectId: string): Promise<QualityProgressResponse> {
    const response = await dataClient.get<{
      data: QualityProgressResponse;
      message: string;
      success: boolean;
    }>(`/api/v1/projects/${projectId}/analytics/quality-progress`);
    return response.data.data;
  },

  /**
   * Cancel an active quality processing job
   */
  async cancelQualityJob(projectId: string): Promise<CancelQualityJobResponse> {
    const response = await dataClient.post<{
      data: CancelQualityJobResponse;
      message: string;
      success: boolean;
    }>(`/api/v1/projects/${projectId}/analytics/cancel-quality-job`);
    return response.data.data;
  },
};

// ============================================================================
// TYPES FOR QUALITY JOB ENDPOINTS
// ============================================================================

export interface StartQualityJobResponse {
  job_id: string;
  total_images: number;
  status: 'pending' | 'processing' | 'completed' | 'failed' | 'cancelled';
  message: string;
}

export interface QualityProgressResponse {
  job_id: string | null;
  total: number;
  processed: number;
  failed: number;
  remaining: number;
  status: 'idle' | 'pending' | 'processing' | 'completed' | 'failed' | 'cancelled';
  progress_pct: number;
  started_at: string | null;
  /** The job showed no sign of life for a minute: its worker is gone, or it never got one. */
  is_stalled?: boolean;
}

export interface CancelQualityJobResponse {
  cancelled: boolean;
  message: string;
}
