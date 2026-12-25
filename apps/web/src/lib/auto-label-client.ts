/** Models that look at many images on the server. What they find waits as suggestions. */

import { infiniteQueryOptions, queryOptions } from '@tanstack/react-query'
import apiClient from './api-client'
import type { ImageFilterContract } from './explore-filter-contract'
import { PREVIEW_IDS, type PreviewPicture } from './previews'

export type RunStatus = 'waiting' | 'running' | 'done' | 'stopped' | 'failed'

/** Which images. `chosen` is a filter of Explore, which the server looks up when the run starts. */
export interface ImageChoice {
  which: 'unlabelled' | 'all' | 'tasks' | 'chosen'
  task_ids?: number[]
  scope?: { filters: ImageFilterContract; excluded_image_ids?: string[] }
}

export interface NamedLabel {
  name: string
  label_id: string
}

export interface AutoLabelRun {
  id: string
  name: string
  model_id: string
  model_name: string
  status: RunStatus
  error: string | null
  /** How many runs come first, while it waits. */
  ahead: number | null
  images: { total: number; done: number; failed: number }
  seconds_left: number | null
  suggested: number
  /** Found again, and so not suggested once more. */
  known: number
  percent: number
  names: NamedLabel[]
  which: ImageChoice['which']
  task_count: number
  created_by: string | null
  stopped_by: string | null
  created_at: string
  started_at: string | null
  finished_at: string | null
}

interface RunsPage {
  active: AutoLabelRun[]
  earlier: AutoLabelRun[]
  total_earlier: number
  models: string[]
  people: { id: string; name: string }[]
}

export interface RunFilter {
  search: string
  model: string
  person: string
}

export interface LabelOutcome {
  label_id: string
  name: string
  color: string
  suggested: number
  decided: number
  right: number
}

export interface RunDetails {
  accepted: number
  corrected: number
  rejected: number
  open: number
  right: number
  labels: LabelOutcome[]
  jobs: { job_id: number; sequence_number: number; task_name: string; open: number; image_id: string }[]
  job_count: number
  failures: { filename: string; error: string | null }[]
  choice: ImageChoice
}

export interface SamplePicture {
  id: string
  filename: string
  width: number | null
  height: number | null
  thumbnail_url: string | null
}

export interface Selection {
  count: number
  in_no_task: number
  in_approved_jobs: number
  samples: SamplePicture[]
}

/** In shares of the image. */
export interface FoundShape {
  name: string
  confidence: number | null
  x_min: number
  y_min: number
  x_max: number
  y_max: number
  polygon: [number, number][] | null
}

const url = (projectId: number, path: string) => `/api/v1/projects/${projectId}/auto-label${path}`
const key = (projectId: number, ...rest: unknown[]) => ['auto-label', projectId, ...rest]

async function get<T>(address: string, params?: object, signal?: AbortSignal): Promise<T> {
  return (await apiClient.get<{ data: T }>(address, { params, signal })).data.data
}

async function post<T>(address: string, body?: object, signal?: AbortSignal): Promise<T> {
  return (await apiClient.post<{ data: T }>(address, body, { signal })).data.data
}

/** Everything about the runs of a project, but not the trials. */
export const runsKey = (projectId: number) => key(projectId, 'runs')

const PAGE = 50
/** People decide on suggestions on another page, so what is remembered of a run is only shown until the answer comes. */
const staleTime = 0
/** While a run works its numbers move. */
const LIVE = 3_000

export const runsQuery = (projectId: number, { search, model, person }: RunFilter) =>
  infiniteQueryOptions({
    queryKey: [...runsKey(projectId), 'list', { search, model, person }],
    queryFn: ({ pageParam, signal }) =>
      get<RunsPage>(url(projectId, '/runs'), { search: search || undefined, model: model || undefined, person: person || undefined, limit: PAGE, offset: pageParam }, signal),
    initialPageParam: 0,
    staleTime,
    getNextPageParam: (page, _, offset) => (offset + page.earlier.length < page.total_earlier && page.earlier.length > 0 ? offset + page.earlier.length : undefined),
    refetchInterval: ({ state }) => (state.data?.pages[0].active.length ? LIVE : false),
  })

export const runQuery = (projectId: number, runId: string) =>
  queryOptions({
    queryKey: [...runsKey(projectId), 'one', runId],
    queryFn: ({ signal }) => get<AutoLabelRun>(url(projectId, `/runs/${runId}`), undefined, signal),
    retry: false,
    staleTime,
  })

export const runDetailsQuery = (projectId: number, runId: string, isLive = false) =>
  queryOptions({
    queryKey: [...runsKey(projectId), 'details', runId],
    queryFn: ({ signal }) => get<RunDetails>(url(projectId, `/runs/${runId}/details`), undefined, signal),
    staleTime,
    refetchInterval: isLive && 2 * LIVE,
  })

/** The last pictures of each of these runs, at most `PREVIEW_IDS` of them, with what it suggests there. */
export const runPicturesQuery = (projectId: number, ids: string[], limit: number, isLive = false) =>
  queryOptions({
    queryKey: [...runsKey(projectId), 'pictures', ids.slice(0, PREVIEW_IDS), limit],
    queryFn: ({ signal }) => get<Record<string, PreviewPicture[]>>(url(projectId, '/runs/previews'), { ids: ids.slice(0, PREVIEW_IDS).join(','), limit }, signal),
    enabled: ids.length > 0,
    staleTime: 10_000,
    refetchInterval: isLive && 3 * LIVE,
  })

/** What a choice of images comes to. Another seed gives other samples. */
export const selectionQuery = (projectId: number, images: ImageChoice, seed = '') =>
  queryOptions({
    queryKey: key(projectId, 'selection', images, seed),
    queryFn: ({ signal }) => post<Selection>(url(projectId, '/selection'), { images, seed }, signal),
    enabled: images.which !== 'tasks' || !!images.task_ids?.length,
    staleTime: 30_000,
  })

/** The trials wait for each other, so that five of them do not hold up people who annotate. */
let lastTrial: Promise<unknown> = Promise.resolve()

export const trialsKey = (projectId: number) => key(projectId, 'try')

export const trialQuery = (projectId: number, modelId: string, names: string[], imageId: string, percent: number) =>
  queryOptions({
    queryKey: [...trialsKey(projectId), modelId, names, percent, imageId],
    queryFn: ({ signal }) => {
      const answer = lastTrial.then(() => {
        signal.throwIfAborted()
        return post<{ shapes: FoundShape[]; took_ms: number }>(url(projectId, '/try'), { model_id: modelId, names, image_id: imageId, percent }, signal)
      })
      lastTrial = answer.catch(() => undefined)
      return answer
    },
    enabled: names.length > 0,
    staleTime: Infinity,
    retry: false,
  })

export interface StartRun {
  model_id: string
  names: NamedLabel[]
  images: ImageChoice
  percent: number
}

export const autoLabelApi = {
  start: (projectId: number, run: StartRun) => post<AutoLabelRun>(url(projectId, '/runs'), run),
  stop: (projectId: number, runId: string) => post<AutoLabelRun>(url(projectId, `/runs/${runId}/stop`)),
  goOn: (projectId: number, runId: string, retryFailed = false) => post<AutoLabelRun>(url(projectId, `/runs/${runId}/continue`), { retry_failed: retryFailed }),
  removeOpen: async (projectId: number, runId: string) => (await apiClient.delete<{ data: { removed: number } }>(url(projectId, `/runs/${runId}/open`))).data.data.removed,
}
