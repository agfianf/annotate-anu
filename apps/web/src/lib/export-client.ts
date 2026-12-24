/**
 * Export API Client for Team Mode versioned export feature.
 */

import type {
  ClassificationOptionsResponse,
  Export,
  ExportCreate,
  ExportListParams,
  ExportListResponse,
  ExportPreview,
} from '@/types/export';
import { apiClient } from './api-client';

interface ApiResponse<T> {
  data: T;
  message: string;
  status_code: number;
  meta: unknown | null;
}

// ============================================================================
// Exports API
// ============================================================================
export const exportsApi = {
  /**
   * Preview export counts without creating the export.
   */
  async preview(projectId: string | number, config: ExportCreate): Promise<ExportPreview> {
    const response = await apiClient.post<ApiResponse<ExportPreview>>(
      `/api/v1/projects/${projectId}/exports/preview`,
      config
    );
    return response.data.data;
  },

  /**
   * Create a new export job.
   */
  async create(projectId: string | number, config: ExportCreate): Promise<Export> {
    const response = await apiClient.post<ApiResponse<Export>>(
      `/api/v1/projects/${projectId}/exports`,
      config
    );
    return response.data.data;
  },

  /**
   * List export history for a project with optional filtering and sorting.
   */
  async list(
    projectId: string | number,
    options?: ExportListParams
  ): Promise<ExportListResponse> {
    const params = new URLSearchParams();
    if (options?.page) params.append('page', String(options.page));
    if (options?.pageSize) params.append('page_size', String(options.pageSize));
    if (options?.status) params.append('status', options.status);
    if (options?.exportMode) params.append('export_mode', options.exportMode);
    if (options?.sortBy) params.append('sort_by', options.sortBy);
    if (options?.sortOrder) params.append('sort_order', options.sortOrder);

    const response = await apiClient.get<ApiResponse<ExportListResponse>>(
      `/api/v1/projects/${projectId}/exports?${params.toString()}`
    );
    return response.data.data;
  },

  /**
   * Get an export by ID.
   */
  async get(projectId: string | number, exportId: string): Promise<Export> {
    const response = await apiClient.get<ApiResponse<Export>>(
      `/api/v1/projects/${projectId}/exports/${exportId}`
    );
    return response.data.data;
  },

  /**
   * Download export artifact.
   * Returns a blob that can be used to create a download link.
   */
  async download(projectId: string | number, exportId: string): Promise<Blob> {
    const response = await apiClient.get(
      `/api/v1/projects/${projectId}/exports/${exportId}/download`,
      { responseType: 'blob' }
    );
    return response.data;
  },

  /**
   * Delete an export and its artifact.
   */
  async delete(projectId: string | number, exportId: string): Promise<void> {
    await apiClient.delete(`/api/v1/projects/${projectId}/exports/${exportId}`);
  },

  /**
   * Get classification options for export wizard.
   */
  async getClassificationOptions(
    projectId: string | number
  ): Promise<ClassificationOptionsResponse> {
    const response = await apiClient.get<ApiResponse<ClassificationOptionsResponse>>(
      `/api/v1/projects/${projectId}/exports/classification-options`
    );
    return response.data.data;
  },
};

// ============================================================================
// Helper Functions
// ============================================================================

/** Save a file that is already in the browser on the user's computer. */
export function saveBlob(blob: Blob, filename: string): void {
  const url = window.URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.URL.revokeObjectURL(url);
}

/**
 * Trigger a download for an export artifact.
 */
export async function downloadExportArtifact(
  projectId: string | number,
  exportId: string,
  filename?: string
): Promise<void> {
  saveBlob(await exportsApi.download(projectId, exportId), filename || `export_${exportId}.zip`);
}

/**
 * Format file size for display.
 */
export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

/**
 * Get mode icon/label for display.
 */
export function getExportModeLabel(mode: string): string {
  switch (mode) {
    case 'classification':
      return 'Classification';
    case 'detection':
      return 'Detection';
    case 'segmentation':
      return 'Segmentation';
    default:
      return mode;
  }
}

/**
 * Get output format label for display.
 */
export function getOutputFormatLabel(format: string): string {
  switch (format) {
    case 'coco_json':
      return 'COCO JSON';
    case 'manifest_csv':
      return 'CSV Manifest';
    case 'image_folder':
      return 'Image Folder';
    case 'yolo_detect':
      return 'YOLO11 Detection';
    case 'yolo_seg':
      return 'YOLO11 Segmentation';
    default:
      return format;
  }
}
