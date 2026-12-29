/**
 * What the lists show of a project, task or job besides its name: counts, labels, people and a few of its pictures.
 * It comes after the lists themselves and may be missing, for instance while the server is older than this page.
 */

import { queryOptions } from '@tanstack/react-query'
import apiClient from './api-client'
import type { AnnotationSummary } from './data-management-client'

export interface PreviewPicture {
  /** The picture in the shared pool. */
  id: string
  filename: string
  width: number | null
  height: number | null
  /** Relative to the API. */
  thumbnail_url: string | null
  /** Its annotations in this project, in shares of the width and height. The most visible ones, not all. */
  annotation_summary: AnnotationSummary | null
}

export interface ProjectOverview {
  project_id: number
  task_count: number
  total_images: number
  annotated_images: number
  /** The last change to the project, its tasks or its jobs, and so also the last annotation. */
  changed_at?: string
  labels: { id: string; name: string; color: string }[]
  member_count: number
  /** The owner first, and at most four. */
  members: { id: string; name: string }[]
  /** Whether the user may change it, such as its tags. */
  can_manage?: boolean
}

/** Previews answer for at most this many ids at a time. */
export const PREVIEW_IDS = 24

export const projectOverviewQuery = (includeArchived = false) =>
  queryOptions({
    queryKey: ['projects', 'overview', { includeArchived }],
    queryFn: async () => {
      const { data } = await apiClient.get<{ data: ProjectOverview[] }>('/api/v1/projects/overview', { params: { include_archived: includeArchived } })
      return new Map(data.data.map((overview) => [overview.project_id, overview]))
    },
    staleTime: 10_000,
    retry: false,
  })

/** A few pictures for each of these, annotated ones first. An id without pictures is left out. */
export const previewsQuery = (of: 'tasks' | 'jobs', ids: number[], limit: number) =>
  queryOptions({
    queryKey: ['previews', of, ids, limit],
    queryFn: async () => {
      const { data } = await apiClient.get<{ data: Record<string, PreviewPicture[]> }>(`/api/v1/${of}/previews`, { params: { ids: ids.join(','), limit } })
      return data.data
    },
    enabled: ids.length > 0,
    staleTime: 60_000,
    retry: false,
  })
