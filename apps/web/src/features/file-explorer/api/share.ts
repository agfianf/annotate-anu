import type { AxiosProgressEvent } from 'axios'
import apiClient from '@/lib/api-client'
import { getAbsoluteThumbnailUrl } from '@/lib/data-management-client'
import type { DirectoryListResponse, FileItem, ImageInfo, UploadResponse } from '../types'

const BASE_URL = '/api/v1/share'

/**
 * Transform snake_case keys to camelCase recursively
 */
function snakeToCamel(str: string): string {
  return str.replace(/_([a-z])/g, (_, letter) => letter.toUpperCase())
}

function transformKeys<T>(obj: unknown): T {
  if (Array.isArray(obj)) {
    return obj.map(transformKeys) as T
  }
  if (obj !== null && typeof obj === 'object') {
    return Object.keys(obj as Record<string, unknown>).reduce(
      (acc, key) => {
        const camelKey = snakeToCamel(key)
        acc[camelKey] = transformKeys((obj as Record<string, unknown>)[key])
        return acc
      },
      {} as Record<string, unknown>
    ) as T
  }
  return obj as T
}

interface ApiResponse<T> {
  data: T
  message: string
  status_code: number
}

/** The date the file was changed is part of the address, so that a new file with the name of an old one is not shown as the old one. */
function imageUrl(kind: 'thumbnail' | 'original', { path, modifiedAt = '' }: FileItem, params: Record<string, string>, attempt: number): string {
  const query = new URLSearchParams({ ...params, v: modifiedAt })
  if (attempt > 0) query.set('attempt', String(attempt))
  return getAbsoluteThumbnailUrl(`${BASE_URL}/${kind}/${path.split('/').map(encodeURIComponent).join('/')}?${query}`)!
}

export const shareApi = {
  /**
   * List directory contents
   */
  listDirectory: async (
    path: string = '',
    includeHidden: boolean = false
  ): Promise<DirectoryListResponse> => {
    const params = new URLSearchParams()
    params.set('path', path)
    if (includeHidden) params.set('include_hidden', 'true')

    const response = await apiClient.get<ApiResponse<unknown>>(
      `${BASE_URL}?${params}`
    )
    // Transform snake_case keys to camelCase
    return transformKeys<DirectoryListResponse>(response.data.data)
  },

  /**
   * Create a new directory
   */
  createDirectory: async (
    path: string,
    name: string
  ): Promise<{ path: string; created: boolean }> => {
    const response = await apiClient.post<
      ApiResponse<{ path: string; created: boolean }>
    >(`${BASE_URL}/mkdir`, { path, name })
    return response.data.data
  },

  /**
   * Upload files to a directory
   */
  uploadFiles: async (
    destination: string,
    files: File[],
    onProgress?: (progress: number) => void
  ): Promise<UploadResponse> => {
    const formData = new FormData()
    files.forEach((file) => {
      formData.append('files', file)
    })

    const response = await apiClient.post<ApiResponse<unknown>>(
      `${BASE_URL}/upload?destination=${encodeURIComponent(destination)}`,
      formData,
      {
        headers: { 'Content-Type': 'multipart/form-data' },
        onUploadProgress: (event: AxiosProgressEvent) => {
          if (onProgress && event.total) {
            onProgress(Math.round((event.loaded / event.total) * 100))
          }
        },
      }
    )
    return transformKeys<UploadResponse>(response.data.data)
  },

  /**
   * Address of the smaller copy of an image: 2x fits in 512 px, 3x in 768 px, 4x in 1024 px
   */
  thumbnailUrl: (file: FileItem, size: '2x' | '3x' | '4x', attempt = 0): string => imageUrl('thumbnail', file, { size }, attempt),

  /**
   * Address of the image itself. A server that is older than this page does not have it.
   */
  originalUrl: (file: FileItem, attempt = 0): string => imageUrl('original', file, {}, attempt),

  /**
   * Width, height and kind of an image, or null when it cannot be read
   */
  getImageInfo: async (path: string): Promise<ImageInfo | null> => {
    const response = await apiClient.post<ApiResponse<{ images: unknown[] }>>(`${BASE_URL}/batch-info`, [path])
    const [image] = response.data.data.images
    return image ? transformKeys<ImageInfo>(image) : null
  },

  /**
   * Resolve selection (expand folders to files)
   */
  resolveSelection: async (
    paths: string[],
    recursive: boolean = true
  ): Promise<string[]> => {
    const response = await apiClient.post<
      ApiResponse<{ files: string[]; totalCount: number }>
    >(`${BASE_URL}/resolve-selection`, {
      paths,
      recursive,
    })
    return response.data.data.files
  },

  /**
   * Delete files, and folders with everything in them
   */
  deletePaths: async (paths: string[]): Promise<{ deleted: string[]; failed: { path: string; error: string }[] }> => {
    const response = await apiClient.post<ApiResponse<{ deleted: string[]; failed: { path: string; error: string }[] }>>(
      '/api/v1/share/delete',
      { paths }
    )
    return response.data.data
  },

  /**
   * Create nested directories in a single API call
   */
  createNestedDirectories: async (
    basePath: string,
    nestedPath: string
  ): Promise<{ created: string[]; skipped: string[] }> => {
    const response = await apiClient.post<
      ApiResponse<{ created: string[]; skipped: string[] }>
    >(`${BASE_URL}/mkdir-nested`, {
      base_path: basePath,
      nested_path: nestedPath,
    })
    return response.data.data
  },
}
