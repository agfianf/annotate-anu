/** What the pages of quality reviews have in common, without anything of the screen: groups, counts, reasons and the pictures of an image. */

import type { PreviewPicture } from './previews'
import type { ListedVerdict, QCItem, QCSession, QCStats, VerdictItem, VerdictPage } from './qc-client'

export const VERDICT_ORDER: ListedVerdict[] = ['good', 'refine', 'bad', 'disputed']

/** What can need work. The number is the key that gives it. */
export const REASONS = ['Loose outline', 'Missing object', 'Wrong label', 'Extra object']

export const countOf = (stats: QCStats | undefined, verdict: ListedVerdict) => stats?.by_verdict[verdict] ?? 0

/** The lists of the results. The first is everything somebody has to do something about. */
export const RESULT_TABS = [
  { id: 'needs', label: 'Needs work', verdicts: ['refine', 'bad', 'disputed'] },
  { id: 'refine', label: 'Refine', verdicts: ['refine'] },
  { id: 'bad', label: 'Bad', verdicts: ['bad'] },
  { id: 'disputed', label: 'Disputed', verdicts: ['disputed'] },
  { id: 'good', label: 'Good', verdicts: ['good'] },
] as const satisfies { id: string; label: string; verdicts: ListedVerdict[] }[]
export type ResultTab = (typeof RESULT_TABS)[number]['id']

export const isResultTab = (value: unknown): value is ResultTab => RESULT_TABS.some(({ id }) => id === value)

export const verdictsOf = (tab: ResultTab): ListedVerdict[] => [...RESULT_TABS.find(({ id }) => id === tab)!.verdicts]

export const countInTab = (stats: QCStats | undefined, tab: ResultTab) => verdictsOf(tab).reduce((sum, verdict) => sum + countOf(stats, verdict), 0)

/** "Refine: loose outline", or the verdict alone. */
export const verdictText = (label: string, tag: string | null | undefined) => (tag ? `${label}: ${tag.charAt(0).toLowerCase()}${tag.slice(1)}` : label)

export interface ReviewProgress {
  judged: number
  /** Null while it is not known. */
  total: number | null
  /** Without a verdict of anybody. */
  left: number | null
  /** Judged, but another reviewer is wanted. */
  toSettle: number
  isFinished: boolean
}

/**
 * How far a review is. In a review of crops the server counts verdicts by crop but the total by image, so there it says the number of crops as well. An older server does not: then it has to be asked for and given here.
 */
export function progressOf(review: QCSession, crops?: number): ReviewProgress {
  const judged = review.stats?.reviewed ?? 0
  const total = review.mode === 'roi' ? (review.total_items === 0 ? 0 : (review.total_crops ?? crops ?? null)) : (review.total_items ?? 0)
  // Images can lose their annotations after they were judged.
  const shown = total === null ? null : Math.max(total, judged)
  // With one reviewer each verdict settles its image. With more, some of them can still be waited for, and the server does not say whose.
  const toSettle = review.config.replicas > 1 && review.stats ? Math.max(0, judged - review.stats.settled) : 0
  return { judged, total: shown, left: shown === null ? null : shown - judged, toSettle, isFinished: shown !== null && shown > 0 && judged >= shown && toSettle === 0 }
}

/** What there is still to do, in a few words. */
export const leftText = ({ left, toSettle, isFinished }: ReviewProgress) =>
  isFinished ? 'All done' : left === 0 && toSettle > 0 ? `${toSettle.toLocaleString()} ${toSettle === 1 ? 'needs' : 'need'} another verdict` : left === null ? '' : `${left.toLocaleString()} left`

export function filterReviews(reviews: QCSession[], text: string, projectId: number | undefined, projectName: (id: number) => string): QCSession[] {
  const words = text.trim().toLowerCase()
  return reviews.filter(
    (review) =>
      (projectId === undefined || review.project_id === projectId) &&
      (!words || `${review.name} ${projectName(review.project_id)}${review.job_id ? ` job #${review.job_id}` : ''}`.toLowerCase().includes(words))
  )
}

/** Each review with those asked for in the same request. */
export function batchesOf(ids: string[], size: number): Map<string, string[]> {
  const batches = new Map<string, string[]>()
  for (let start = 0; start < ids.length; start += size) {
    const batch = ids.slice(start, start + size)
    for (const id of batch) batches.set(id, batch)
  }
  return batches
}

export interface LabelCount {
  key: string
  name: string
  color: string
  count: number
}

/** Without a label the outline still needs a colour. */
const NO_LABEL_COLOR = '#6b7280'

export const labelKey = (shape: { label_id: string | null; label_name: string | null }) => shape.label_id ?? shape.label_name ?? ''

/** The labels on an image, the most frequent first. */
export function labelsOn(item: QCItem): LabelCount[] {
  const labels = new Map<string, LabelCount>()
  for (const shape of item.shapes) {
    const key = labelKey(shape)
    const label = labels.get(key)
    if (label) label.count++
    else labels.set(key, { key, name: shape.label_name ?? 'No label', color: shape.label_color ?? NO_LABEL_COLOR, count: 1 })
  }
  return [...labels.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
}

/** More would only blur in a small picture. */
const SHAPES_IN_SMALL = 150

/** The small picture of an image to judge, with its outlines. `fallbackUrl` is for an older server, which names no thumbnail. */
export function smallPicture(item: QCItem, fallbackUrl: string | null): PreviewPicture {
  const shapes = item.shapes.slice(0, SHAPES_IN_SMALL)
  return {
    id: item.item_key,
    filename: item.filename,
    width: item.width,
    height: item.height,
    thumbnail_url: item.thumbnail_url ?? fallbackUrl,
    annotation_summary: {
      detection_count: 0,
      segmentation_count: 0,
      polygons: shapes.flatMap(({ polygon, label_color, label_name }) => (polygon?.length ? [{ points: polygon, label_color: label_color ?? NO_LABEL_COLOR, label_name }] : [])),
      bboxes: shapes.flatMap(({ polygon, bbox, label_color, label_name }) =>
        bbox && !polygon?.length ? [{ x_min: bbox[0], y_min: bbox[1], x_max: bbox[2], y_max: bbox[3], label_color: label_color ?? NO_LABEL_COLOR, label_name }] : []
      ),
    },
  }
}

/** An image from the results as one to judge. Null without a picture, whose outlines it needs. */
export function itemOf(result: VerdictItem): QCItem | null {
  const { picture } = result
  if (!picture || !result.image_id || !result.s3_key) return null
  const summary = picture.annotation_summary
  const label = (shape: { label_id?: string; label_name: string | null; label_color: string }) => ({
    label_id: shape.label_id ?? null,
    label_name: shape.label_name,
    label_color: shape.label_color,
    confidence: null,
  })
  return {
    item_key: result.item_key,
    image_id: result.image_id,
    job_id: result.job_id,
    filename: result.filename ?? picture.filename,
    s3_key: result.s3_key,
    width: picture.width ?? 0,
    height: picture.height ?? 0,
    thumbnail_url: picture.thumbnail_url,
    isPartial: !!(summary?.polygons_truncated || summary?.bboxes_truncated),
    shapes: [
      ...(summary?.polygons ?? []).map((shape, index) => ({ id: `polygon-${index}`, type: 'polygon' as const, polygon: shape.points, ...label(shape) })),
      ...(summary?.bboxes ?? []).map((shape, index) => ({ id: `box-${index}`, type: 'bbox' as const, bbox: [shape.x_min, shape.y_min, shape.x_max, shape.y_max] as [number, number, number, number], ...label(shape) })),
    ],
  }
}

/** Where the next page of results starts. `list` is set on an older server, which gives one verdict at a time. */
export interface ResultsStart {
  list: number | null
  offset: number
}
export const FIRST_RESULTS: ResultsStart = { list: null, offset: 0 }

export interface ResultsPage extends VerdictPage {
  next: ResultsStart | undefined
}

/** One page of the images with any of these verdicts. */
export async function readResults(read: (verdicts: ListedVerdict[], offset: number) => Promise<VerdictPage>, verdicts: ListedVerdict[], start: ResultsStart = FIRST_RESULTS): Promise<ResultsPage> {
  const { list, offset } = start
  const page = await read(list === null ? verdicts : [verdicts[list]], offset)
  if (list === null && verdicts.length > 1 && !page.reasons) return readResults(read, verdicts, { list: 0, offset: 0 })
  const loaded = offset + page.items.length
  let next: ResultsStart | undefined
  if (page.items.length > 0 && loaded < page.total) next = { list, offset: loaded }
  else if (list !== null && list + 1 < verdicts.length) next = { list: list + 1, offset: 0 }
  return page.items.length === 0 && next ? readResults(read, verdicts, next) : { ...page, next }
}
