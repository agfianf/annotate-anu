/** Client for QC review sessions. */

import apiClient from '@/lib/api-client'
import type { PreviewPicture } from '@/lib/previews'

export type Verdict = 'good' | 'refine' | 'bad'

/** Votes of several people that did not agree end up as disputed. */
export type ListedVerdict = Verdict | 'disputed'

/** `soft` is for tags and buttons, `full` for bars and dots. */
export const VERDICTS: Record<ListedVerdict, { label: string; soft: string; full: string }> = {
  good: { label: 'Good', soft: 'bg-success-100 text-success-800', full: 'bg-success-500' },
  refine: { label: 'Refine', soft: 'bg-amber-100 text-amber-900', full: 'bg-amber-500' },
  bad: { label: 'Bad', soft: 'bg-red-100 text-red-800', full: 'bg-red-500' },
  disputed: { label: 'Disputed', soft: 'bg-purple-100 text-purple-800', full: 'bg-purple-500' },
}

/** An image or crop that has its verdict. The fields of the image are null once it is gone. */
export interface VerdictItem {
  item_key: string
  verdict: ListedVerdict
  image_id: string | null
  job_id: number | null
  filename: string | null
  s3_key: string | null
  /** Only in reviews of crops. */
  crop_url: string | null
  /** The reason. Missing on an older server, like the picture. */
  tag?: string | null
  picture?: PreviewPicture | null
}

export interface VerdictPage {
  items: VerdictItem[]
  total: number
  /** The reasons given in these verdicts, whichever reason was asked for. Missing on an older server, which also takes only one verdict at a time. */
  reasons?: { tag: string; count: number }[]
}

export interface QCShape {
  id: string
  type: 'polygon' | 'bbox'
  polygon?: Array<[number, number]>
  bbox?: [number, number, number, number]
  label_id: string | null
  label_name: string | null
  label_color: string | null
  confidence: number | null
}

export interface QCItem {
  item_key: string
  image_id: string
  job_id: number | null
  filename: string
  s3_key: string
  width: number
  height: number
  shapes: QCShape[]
  /** Missing on an older server, like the name of the person the job is assigned to. */
  thumbnail_url?: string | null
  annotated_by?: string | null
  /** Only some of its objects are in `shapes`. Set on this side, for images from the results. */
  isPartial?: boolean
}

export interface QCStats {
  by_verdict: Record<string, number>
  reviewed: number
  settled: number
  disputed: number
  avg_agreement: number
}

export interface QCSession {
  id: string
  project_id: number
  name: string
  mode: 'instance' | 'roi'
  job_id: number | null
  config: { replicas: number; agreement_threshold: number; max_votes: number }
  created_by: string | null
  created_at: string
  stats?: QCStats
  total_items?: number
  /** In reviews of crops, how many there are. Missing on an older server. */
  total_crops?: number | null
}

interface ApiResponse<T> {
  data: T
  message: string
  status_code: number
}

export interface ROITile {
  item_key: string
  image_id: string
  filename: string
  label_id: string | null
  label_name: string | null
  label_color: string | null
  confidence: number | null
  crop_url: string
}

export interface ROIClass {
  label_id: string | null
  label_name: string | null
  label_color: string | null
  count: number
}

/** The most crops the API looks for at once. */
const KEYS_AT_ONCE = 200

export const qcClient = {
  async listSessions(projectId?: number): Promise<QCSession[]> {
    const response = await apiClient.get<ApiResponse<QCSession[]>>('/api/v1/qc/sessions', {
      params: projectId ? { project_id: projectId } : undefined,
    })
    return response.data.data
  },

  async createSession(payload: {
    project_id: number
    name: string
    mode?: 'instance' | 'roi'
    job_id?: number | null
    config?: Record<string, number>
  }): Promise<QCSession> {
    const response = await apiClient.post<ApiResponse<QCSession>>('/api/v1/qc/sessions', payload)
    return response.data.data
  },

  async getSession(sessionId: string): Promise<QCSession> {
    const response = await apiClient.get<ApiResponse<QCSession>>(`/api/v1/qc/sessions/${sessionId}`)
    return response.data.data
  },

  async deleteSession(sessionId: string): Promise<void> {
    await apiClient.delete(`/api/v1/qc/sessions/${sessionId}`)
  },

  /** With `withJudged` also the images this person has judged already. */
  async getQueue(sessionId: string, limit = 25, withJudged = false): Promise<{ items: QCItem[]; remaining: number; mode: string }> {
    const response = await apiClient.get<ApiResponse<{ items: QCItem[]; remaining: number; mode: string }>>(
      `/api/v1/qc/sessions/${sessionId}/queue`,
      { params: { limit, ...(withJudged && { include_reviewed: true }) } }
    )
    return response.data.data
  },

  /** One item of a review, judged or not. Null when it is not in the review, undefined when the server is an older one, which cannot say. */
  async findItem(sessionId: string, itemKey: string): Promise<QCItem | null | undefined> {
    const response = await apiClient.get<ApiResponse<{ items: QCItem[] }>>(`/api/v1/qc/sessions/${sessionId}/queue`, {
      // An older server leaves the key out of account, and answers with its first item.
      params: { item_key: itemKey, limit: 1, include_reviewed: true },
    })
    const { items } = response.data.data
    return items.length === 0 ? null : items.find((item) => item.item_key === itemKey)
  },

  /** A few pictures for each review, those this person still has to judge first. An id without pictures is left out. */
  async getPreviews(sessionIds: string[], limit: number): Promise<Record<string, PreviewPicture[]>> {
    const response = await apiClient.get<ApiResponse<Record<string, PreviewPicture[]>>>('/api/v1/qc/sessions/previews', {
      params: { ids: sessionIds.join(','), limit },
    })
    return response.data.data
  },

  async recordVerdict(
    sessionId: string,
    payload: { item_key: string; verdict: Verdict; image_id?: string; tag?: string | null; note?: string }
  ): Promise<{ stats: QCStats }> {
    const response = await apiClient.post<ApiResponse<{ stats: QCStats }>>(
      `/api/v1/qc/sessions/${sessionId}/verdict`,
      payload
    )
    return response.data.data
  },

  async undo(sessionId: string, itemKey: string): Promise<{ stats: QCStats }> {
    const response = await apiClient.post<ApiResponse<{ stats: QCStats }>>(
      `/api/v1/qc/sessions/${sessionId}/undo`,
      { item_key: itemKey }
    )
    return response.data.data
  },

  async getROITiles(
    sessionId: string,
    labelId?: string | null,
    limit = 120
  ): Promise<{ tiles: ROITile[]; remaining: number; classes: ROIClass[] }> {
    const response = await apiClient.get<ApiResponse<{ tiles: ROITile[]; remaining: number; classes: ROIClass[] }>>(
      `/api/v1/qc/sessions/${sessionId}/roi-tiles`,
      { params: { limit, ...(labelId ? { label_id: labelId } : {}) } }
    )
    return response.data.data
  },

  /** These crops, in this order, without those that are not in the review. Undefined when the server is an older one, which cannot look for them. */
  async findCrops(sessionId: string, itemKeys: string[]): Promise<ROITile[] | undefined> {
    const found = new Map<string, ROITile>()
    for (let start = 0; start < itemKeys.length; start += KEYS_AT_ONCE) {
      const keys = itemKeys.slice(start, start + KEYS_AT_ONCE)
      const response = await apiClient.get<ApiResponse<{ tiles: ROITile[] }>>(`/api/v1/qc/sessions/${sessionId}/roi-tiles`, {
        params: { item_key: keys, limit: keys.length },
        paramsSerializer: { indexes: null },
      })
      const { tiles } = response.data.data
      if (tiles.some((tile) => !keys.includes(tile.item_key))) return undefined
      for (const tile of tiles) found.set(tile.item_key, tile)
    }
    return itemKeys.flatMap((key) => found.get(key) ?? [])
  },

  async recordBulk(
    sessionId: string,
    items: Array<{ item_key: string; verdict: Verdict; corrected_label_id?: string | null }>
  ): Promise<{ recorded: number; stats: QCStats }> {
    const response = await apiClient.post<ApiResponse<{ recorded: number; stats: QCStats }>>(
      `/api/v1/qc/sessions/${sessionId}/verdicts/bulk`,
      { items }
    )
    return response.data.data
  },

  async getRefineQueue(sessionId: string) {
    const response = await apiClient.get<ApiResponse<{ items: Array<Record<string, unknown>> }>>(
      `/api/v1/qc/sessions/${sessionId}/refine-queue`
    )
    return response.data.data
  },

  async publish(sessionId: string, connectionId: string, settledOnly = false) {
    const response = await apiClient.post<ApiResponse<{ bucket: string; key: string; entries: number; counts: Record<string, number> }>>(
      `/api/v1/qc/sessions/${sessionId}/publish`,
      { connection_id: connectionId, settled_only: settledOnly }
    )
    return response.data.data
  },

  async listItems(sessionId: string, verdicts: ListedVerdict[], limit: number, offset: number, tag?: string): Promise<VerdictPage> {
    const response = await apiClient.get<ApiResponse<VerdictPage>>(`/api/v1/qc/sessions/${sessionId}/items`, {
      params: { verdict: verdicts, limit, offset, ...(tag && { tag }) },
      paramsSerializer: { indexes: null },
    })
    return response.data.data
  },

  /** The same document that `publish` writes into a bucket. */
  async downloadManifest(sessionId: string): Promise<Blob> {
    const response = await apiClient.get<Blob>(`/api/v1/qc/sessions/${sessionId}/manifest/file`, { responseType: 'blob' })
    return response.data
  },

  async getManifest(sessionId: string, settledOnly = false) {
    const response = await apiClient.get<ApiResponse<Record<string, unknown>>>(
      `/api/v1/qc/sessions/${sessionId}/manifest`,
      { params: { settled_only: settledOnly } }
    )
    return response.data.data
  },
}
