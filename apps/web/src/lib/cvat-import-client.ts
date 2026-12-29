/** Imports from a CVAT server. Only for admins. */

import { queryOptions } from '@tanstack/react-query'
import apiClient from './api-client'
import type { RunStatus } from './auto-label-client'

export interface CvatSignIn {
  address: string
  username: string
  password: string
}

export interface CvatProject {
  /** 0 stands for the tasks without a project. */
  id: number
  name: string
  tasks: number
  images: number
  updated_at: string | null
  /** The project here, when it came over before. */
  project_id: number | null
}

export type ImportStep = 'reading' | 'pictures' | 'storing'
export type ImportedState = 'waiting' | 'working' | 'checked' | 'imported' | 'here' | 'failed' | 'stopped'

export interface ImportReport {
  counts: Partial<Record<'tasks' | 'jobs' | 'labels' | 'images' | 'boxes' | 'polygons' | 'image_tags' | 'attribute_values' | 'moved_to_the_edge' | 'turned_images' | 'files_to_convert', number>>
  /** Only of a check: what an import would fetch from CVAT. */
  download: { files: number; /** Estimated. */ bytes: number | null } | null
  /** A check only tries some of the pictures, so there can be more. */
  missing: { count: number; files: string[] }
  left_out: { kind: string; reason: string; count: number }[]
  other_sizes: number
  unknown_people: string[]
}

export interface ImportedProject {
  cvat_id: number
  name: string
  state: ImportedState
  step: ImportStep | null
  done: number
  total: number
  message: string | null
  report: ImportReport | null
  project_id: number | null
}

export interface CvatImport {
  id: string
  address: string
  username: string
  is_check: boolean
  allow_missing_files: boolean
  status: RunStatus
  error: string | null
  started_by: string | null
  created_at: string
  finished_at: string | null
  project_count: number
  states: Partial<Record<ImportedState, number>>
}

export interface CvatImportDetails extends CvatImport {
  projects: ImportedProject[]
}

export interface StartImport extends CvatSignIn {
  projects: { id: number; name: string }[]
  is_check: boolean
  allow_missing_files?: boolean
}

const URL = '/api/v1/cvat-imports'
const LIVE = 2_000
const isActive = ({ status }: CvatImport) => status === 'waiting' || status === 'running'

async function post<T>(address: string, body?: object): Promise<T> {
  // CVAT needs several seconds to list a thousand tasks
  return (await apiClient.post<{ data: T }>(address, body, { timeout: 120_000 })).data.data
}

export const cvatImportApi = {
  projects: (signIn: CvatSignIn) => post<{ address: string; projects: CvatProject[] }>(`${URL}/projects`, signIn),
  start: (payload: StartImport) => post<CvatImportDetails>(URL, payload),
  stop: (id: string) => post<CvatImportDetails>(`${URL}/${id}/stop`),
}

export const cvatImportsKey = ['cvat-imports']

export const cvatImportsQuery = queryOptions({
  queryKey: [...cvatImportsKey, 'list'],
  queryFn: async ({ signal }) => (await apiClient.get<{ data: CvatImport[] }>(URL, { signal })).data.data,
  staleTime: 0,
  refetchInterval: ({ state }) => (state.data?.some(isActive) ? 2 * LIVE : false),
})

export const cvatImportQuery = (id: string) =>
  queryOptions({
    queryKey: [...cvatImportsKey, 'one', id],
    queryFn: async ({ signal }) => (await apiClient.get<{ data: CvatImportDetails }>(`${URL}/${id}`, { signal })).data.data,
    staleTime: 0,
    refetchInterval: ({ state }) => (state.data && isActive(state.data) ? LIVE : false),
  })
