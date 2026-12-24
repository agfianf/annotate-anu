/** What the configuration of a project shows next to its labels and members. It comes after the lists themselves and may be missing, for instance while the server is older than this page. */

import { queryOptions } from '@tanstack/react-query'
import apiClient, { type ProjectMember } from './api-client'
import type { PreviewPicture } from './previews'

/** One shape on a picture, in shares of its width and height. */
export interface LabelExample {
  picture: Pick<PreviewPicture, 'id' | 'filename' | 'width' | 'height' | 'thumbnail_url'>
  box: { x_min: number; y_min: number; x_max: number; y_max: number }
  /** Null for a box. */
  points: [number, number][] | null
}

export interface LabelOverview {
  label_id: string
  image_count: number
  annotation_count: number
  examples: LabelExample[]
}

export interface MemberJob {
  id: number
  task_id: number
  task_name: string
  sequence_number: number
  status: string
  total_images: number
  annotated_images: number
}

/** The numbers count open jobs only, and `jobs` holds at most 20 of them. */
export interface MemberOverview {
  user_id: string
  open_job_count: number
  total_images: number
  annotated_images: number
  jobs: MemberJob[]
}

const EXAMPLES = 5

/** Kept for a while: both answers cost the server more than the lists they belong to. */
const STALE = 30_000

export const labelsOverviewQuery = (projectId: number) =>
  queryOptions({
    queryKey: ['labels-overview', String(projectId)],
    queryFn: async () => {
      const { data } = await apiClient.get<{ data: LabelOverview[] }>(`/api/v1/projects/${projectId}/labels/overview`, { params: { examples: EXAMPLES } })
      return new Map(data.data.map((overview) => [overview.label_id, overview]))
    },
    staleTime: STALE,
    retry: false,
  })

export const membersOverviewQuery = (projectId: number) =>
  queryOptions({
    queryKey: ['members-overview', String(projectId)],
    queryFn: async () => {
      const { data } = await apiClient.get<{ data: MemberOverview[] }>(`/api/v1/projects/${projectId}/members/overview`)
      return new Map(data.data.map((overview) => [overview.user_id, overview]))
    },
    staleTime: STALE,
    retry: false,
  })

export async function changeMemberRole(projectId: number, memberId: string, role: string): Promise<ProjectMember> {
  const { data } = await apiClient.patch<{ data: ProjectMember }>(`/api/v1/projects/${projectId}/members/${memberId}`, { role })
  return data.data
}
