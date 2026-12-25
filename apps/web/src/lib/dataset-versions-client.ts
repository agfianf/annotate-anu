/** Frozen versions of a project's images and labels: make one, compare two, take one with you. */

import { infiniteQueryOptions, queryOptions } from '@tanstack/react-query'
import apiClient from './api-client'
import type { ImageFilterContract } from './explore-filter-contract'
import { PREVIEW_IDS, type PreviewPicture } from './previews'

export type VersionWhich = 'approved' | 'completed' | 'all' | 'chosen'
export type ChangeGroup = 'new' | 'changed' | 'gone'
export type ChangeKind = 'relabelled' | 'added' | 'removed' | 'moved' | 'details' | 'split' | 'file'
export type KindCounts = Partial<Record<ChangeKind, number>>

export interface VersionScope {
  filters: ImageFilterContract
  excluded_image_ids?: string[]
}

export interface VersionRules {
  which: VersionWhich
  /** For `chosen`: a filter of Explore. */
  scope?: VersionScope
  /** Only these labels, all when left out. */
  label_ids?: string[]
  /** A picture in several jobs: with the labels of the job approved last, or not at all. */
  duplicates: 'last' | 'leave_out'
}

export interface VersionLabel {
  id: string
  name: string
  color: string | null
  count: number
}

export interface FilesNamed {
  count: number
  /** The first of them. */
  files: string[]
}

interface JobsLeftOut {
  images: number
  jobs: number
  /** The first names. */
  tasks: string[]
  task_count: number
}

export interface GroupCounts {
  new: number
  changed: number
  gone: number
  same: number
}

export interface VersionPreview {
  number: number
  is_freezing: boolean
  choices: Record<'approved' | 'completed' | 'all', number>
  images: number
  labels: VersionLabel[]
  splits: Record<string, number>
  duplicates: number
  unapproved: JobsLeftOut
  unfinished: JobsLeftOut
  in_no_task: number
  suggestions: number
  missing: FilesNamed
  previous_number: number | null
  previous_labels: VersionLabel[]
}

export interface ChangedPicture extends PreviewPicture {
  group: ChangeGroup
  kinds: KindCounts
}

export interface ChangePreview {
  /** Null for the first version, where everything is new. */
  number: number | null
  counts: GroupCounts
  pictures: ChangedPicture[]
}

export interface DatasetVersion {
  id: string
  number: number
  state: 'freezing' | 'frozen' | 'failed'
  error: string | null
  note: string
  which: VersionWhich
  /** How many labels it was limited to. */
  label_filter: number | null
  duplicates: 'last' | 'leave_out'
  images: number
  labels: VersionLabel[]
  label_count: number
  kinds: Partial<Record<'outline' | 'box' | 'tag', number>>
  splits: Record<string, number>
  size_bytes: number
  checksum: string | null
  changes: (GroupCounts & { number: number }) | null
  missing: FilesNamed
  files_done: number
  files_total: number
  is_checking: boolean
  files_checked_at: string | null
  file_problems: FilesNamed
  download_count: number
  last_downloaded_at: string | null
  created_by: string | null
  created_at: string
  frozen_at: string | null
}

interface VersionsPage {
  versions: DatasetVersion[]
  total: number
  /** Number of the newest frozen version. */
  newest: number | null
  people: { id: string; name: string }[]
}

export interface VersionFilter {
  search: string
  person: string
}

export interface BucketCopy {
  connection_id: string
  /** Null when you may not see that connection. */
  bucket: string | null
  key: string
  sent_at: string
}

export type DownloadContent = 'outlines' | 'boxes' | 'tags'
export type DownloadFormat = 'yolo' | 'coco' | 'csv'

export interface DownloadRequest {
  content: DownloadContent
  format: DownloadFormat
  with_images: boolean
  connection_id?: string
}

export interface VersionDownload {
  id: string
  status: 'pending' | 'processing' | 'completed' | 'failed'
  error: string | null
  size_bytes: number | null
  /** Where in the bucket it lies. */
  key: string | null
}

export interface VersionShort {
  id: string
  number: number
  frozen_at: string
}

export interface Comparison {
  before: VersionShort
  after: VersionShort
  counts: GroupCounts
  labels: { id: string; name: string; color: string | null; before: number; after: number }[]
  kinds: KindCounts
}

export interface ComparedImage extends PreviewPicture {
  /** How many labels differ; the number of labels for a new image. */
  changes: number
}

/** In shares of the image. */
export interface VersionShape {
  label: string
  kind: 'outline' | 'box' | 'tag'
  box: [number, number, number, number] | null
  polygon: [number, number][] | null
}

export interface ShapeChange {
  kind: ChangeKind
  before: VersionShape | null
  after: VersionShape | null
}

interface ImageSide {
  split: string
  task_name: string
  /** Labels that are the same in both. */
  shapes: VersionShape[]
}

export interface ImageComparison {
  id: string
  filename: string
  file_path: string
  width: number | null
  height: number | null
  thumbnail_url: string | null
  before: ImageSide | null
  after: ImageSide | null
  changes: ShapeChange[]
}

const url = (projectId: number, path = '') => `/api/v1/projects/${projectId}/versions${path}`
const key = (projectId: number, ...rest: unknown[]) => ['dataset-versions', projectId, ...rest]

async function get<T>(address: string, params?: object, signal?: AbortSignal): Promise<T> {
  return (await apiClient.get<{ data: T }>(address, { params, signal })).data.data
}

async function post<T>(address: string, body?: object, signal?: AbortSignal): Promise<T> {
  return (await apiClient.post<{ data: T }>(address, body, { signal })).data.data
}

/** Everything about the versions of a project. */
export const versionsKey = (projectId: number) => key(projectId)

const PAGE = 30
const MOST = 100
/** While a version is being made its numbers move. */
const LIVE = 1_500
const isMoving = ({ state, is_checking }: DatasetVersion) => state === 'freezing' || is_checking

export const versionsQuery = (projectId: number, { search, person }: VersionFilter) =>
  infiniteQueryOptions({
    queryKey: key(projectId, 'list', { search, person }),
    queryFn: ({ pageParam, signal }) => get<VersionsPage>(url(projectId), { search: search || undefined, person: person || undefined, limit: PAGE, offset: pageParam }, signal),
    initialPageParam: 0,
    staleTime: 0,
    getNextPageParam: (page, _, offset) => (page.versions.length > 0 && offset + page.versions.length < page.total ? offset + page.versions.length : undefined),
    refetchInterval: ({ state }) => (state.data?.pages.some(({ versions }) => versions.some(isMoving)) ? LIVE : false),
  })

export const versionQuery = (projectId: number, versionId: string) =>
  queryOptions({
    queryKey: key(projectId, 'one', versionId),
    queryFn: ({ signal }) => get<DatasetVersion>(url(projectId, `/${versionId}`), undefined, signal),
    retry: false,
    staleTime: 0,
    refetchInterval: ({ state }) => (state.data && isMoving(state.data) ? LIVE : false),
  })

/** Every frozen version, newest first, to choose two of them. */
export const frozenVersionsQuery = (projectId: number) =>
  queryOptions({
    queryKey: key(projectId, 'frozen'),
    queryFn: async ({ signal }) => {
      const found: DatasetVersion[] = []
      for (;;) {
        const { versions, total } = await get<VersionsPage>(url(projectId), { limit: MOST, offset: found.length }, signal)
        found.push(...versions)
        if (versions.length === 0 || found.length >= total) return found.filter(({ state }) => state === 'frozen')
      }
    },
    staleTime: 0,
  })

/** Some pictures of each of these versions, at most `PREVIEW_IDS` of them, with the labels they have in it. One that is being made has none at first. */
export const versionPicturesQuery = (projectId: number, versions: DatasetVersion[], limit: number) => {
  const ids = versions.slice(0, PREVIEW_IDS)
  return queryOptions({
    queryKey: key(projectId, 'pictures', ids.map(({ id, images }) => [id, images > 0]), limit),
    queryFn: ({ signal }) => get<Record<string, PreviewPicture[]>>(url(projectId, '/previews'), { ids: ids.map(({ id }) => id).join(','), limit }, signal),
    enabled: ids.length > 0,
    staleTime: Infinity,
  })
}

export const versionBucketsQuery = (projectId: number, versionId: string) =>
  queryOptions({
    queryKey: key(projectId, 'buckets', versionId),
    queryFn: ({ signal }) => get<{ buckets: BucketCopy[] }>(url(projectId, `/${versionId}/details`), undefined, signal).then(({ buckets }) => buckets),
    staleTime: 0,
  })

/** What a version would hold if it was made now. */
export const versionPreviewQuery = (projectId: number, rules: VersionRules) =>
  queryOptions({
    queryKey: key(projectId, 'preview', rules),
    queryFn: ({ signal }) => post<VersionPreview>(url(projectId, '/preview'), rules, signal),
    staleTime: 0,
    refetchInterval: ({ state }) => (state.data?.is_freezing ? 3_000 : false),
  })

/** How it would differ from the newest version, with some new and some changed images. */
export const versionChangesQuery = (projectId: number, rules: VersionRules) =>
  queryOptions({
    queryKey: key(projectId, 'preview', rules, 'changes'),
    queryFn: ({ signal }) => post<ChangePreview>(url(projectId, '/preview/changes'), { ...rules, limit: 8 }, signal),
    staleTime: 0,
  })

export const versionChangesOfGroupQuery = (projectId: number, rules: VersionRules, group: ChangeGroup) =>
  infiniteQueryOptions({
    queryKey: key(projectId, 'preview', rules, 'changes', group),
    queryFn: ({ pageParam, signal }) => post<ChangePreview>(url(projectId, '/preview/changes'), { ...rules, group, limit: 24, offset: pageParam }, signal),
    initialPageParam: 0,
    staleTime: 0,
    getNextPageParam: ({ pictures, counts }, _, offset) => (pictures.length > 0 && offset + pictures.length < counts[group] ? offset + pictures.length : undefined),
  })

// Versions do not change, so neither does how two of them differ
export const comparisonQuery = (projectId: number, beforeId: string, afterId: string) =>
  queryOptions({
    queryKey: key(projectId, 'compare', beforeId, afterId),
    queryFn: ({ signal }) => get<Comparison>(url(projectId, `/${afterId}/compare`), { from: beforeId }, signal),
    enabled: !!beforeId && !!afterId,
    staleTime: Infinity,
  })

export const comparedImagesQuery = (projectId: number, beforeId: string, afterId: string, group: ChangeGroup, kind: ChangeKind | '') =>
  infiniteQueryOptions({
    queryKey: key(projectId, 'compare', beforeId, afterId, group, kind),
    queryFn: ({ pageParam, signal }) =>
      get<{ images: ComparedImage[]; total: number }>(url(projectId, `/${afterId}/compare/images`), { from: beforeId, group, kind: kind || undefined, limit: PAGE, offset: pageParam }, signal),
    initialPageParam: 0,
    staleTime: Infinity,
    getNextPageParam: (page, _, offset) => (page.images.length > 0 && offset + page.images.length < page.total ? offset + page.images.length : undefined),
  })

export const comparedImageQuery = (projectId: number, beforeId: string, afterId: string, imageId: string) =>
  queryOptions({
    queryKey: key(projectId, 'compare', beforeId, afterId, 'image', imageId),
    queryFn: ({ signal }) => get<ImageComparison>(url(projectId, `/${afterId}/compare/images/${imageId}`), { from: beforeId }, signal),
    enabled: !!imageId,
    staleTime: Infinity,
  })

export const versionsApi = {
  create: (projectId: number, version: VersionRules & { note: string }) => post<DatasetVersion>(url(projectId), version),
  editNote: async (projectId: number, versionId: string, note: string) => (await apiClient.patch<{ data: DatasetVersion }>(url(projectId, `/${versionId}`), { note })).data.data,
  /** Also stops one that is being made. */
  remove: async (projectId: number, versionId: string) => void (await apiClient.delete(url(projectId, `/${versionId}`))),
  checkFiles: (projectId: number, versionId: string) => post<DatasetVersion>(url(projectId, `/${versionId}/check`)),
  /** Builds the files, or gives those that were built before. */
  requestDownload: (projectId: number, versionId: string, request: DownloadRequest) => post<VersionDownload>(url(projectId, `/${versionId}/downloads`), request),
  getDownload: (projectId: number, versionId: string, downloadId: string) => get<VersionDownload>(url(projectId, `/${versionId}/downloads/${downloadId}`)),
  comparedList: async (projectId: number, beforeId: string, afterId: string) => (await apiClient.get<Blob>(url(projectId, `/${afterId}/compare/list`), { params: { from: beforeId }, responseType: 'blob' })).data,
}
