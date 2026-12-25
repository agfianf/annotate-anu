/** What the pages of the versions work out by themselves, and how it is put in words. */

import type { DatasetVersion, DownloadContent, DownloadFormat, GroupCounts, KindCounts, ShapeChange, VersionRules, VersionWhich } from './dataset-versions-client'

const many = (count: number, one: string) => `${count.toLocaleString()} ${one}${count === 1 ? '' : 's'}`

// ---------------------------------------------------------------- a form that is left for Explore

export interface VersionDraft {
  rules: VersionRules
  note: string
  /** The address of the filter in Explore, to go on with it there. */
  view?: string
}

/** By project. Only as long as the page is open: which images is chosen in Explore, and the rest of the form waits here. */
export const versionDrafts = new Map<number, VersionDraft>()

export const FIRST_RULES: VersionRules = { which: 'approved', duplicates: 'last' }

// ---------------------------------------------------------------- the list

export interface Month {
  title: string
  versions: DatasetVersion[]
}

/** Newest first, as they come. A month of another year says which. */
export function byMonth(versions: readonly DatasetVersion[], now = new Date()): Month[] {
  const months: Month[] = []
  for (const version of versions) {
    const date = new Date(version.created_at)
    const isThisYear = date.getFullYear() === now.getFullYear()
    const title = isThisYear && date.getMonth() === now.getMonth() ? 'This month' : date.toLocaleDateString(undefined, { month: 'long', ...(!isThisYear && { year: 'numeric' }) })
    const last = months.at(-1)
    if (last?.title === title) last.versions.push(version)
    else months.push({ title, versions: [version] })
  }
  return months
}

export const changesText = (counts: GroupCounts) =>
  counts.new + counts.changed + counts.gone === 0 ? 'Nothing differs' : `${counts.new.toLocaleString()} new, ${counts.changed.toLocaleString()} changed, ${counts.gone.toLocaleString()} gone`

/** The files are read one after another. Before that the labels are copied, all in one moment. */
export const freezingText = ({ files_total, files_done }: Pick<DatasetVersion, 'files_total' | 'files_done'>) =>
  files_total === 0 ? 'Copying the labels' : `Checking the files: ${files_done.toLocaleString()} of ${files_total.toLocaleString()}`

const FROM: Record<VersionWhich, string> = { approved: 'Approved jobs', completed: 'Completed and approved jobs', all: 'Every image in a task', chosen: 'A filter of Explore' }

export const madeFromText = ({ which, label_filter }: Pick<DatasetVersion, 'which' | 'label_filter'>) => `${FROM[which]}, ${label_filter === null ? 'all labels' : `only ${many(label_filter, 'label')}`}`

const SPLITS = [
  { split: 'train', name: 'Train', colour: 'bg-brand-500' },
  { split: 'val', name: 'Val', colour: 'bg-brand-300' },
  { split: 'test', name: 'Test', colour: 'bg-gray-500' },
]

/** Train, val and test always, and the images of tasks without a split if there are any. */
export function splitParts(splits: Record<string, number>) {
  const parts = SPLITS.map(({ split, name, colour }) => ({ name, colour, count: splits[split] ?? 0 }))
  const known = parts.reduce((sum, { count }) => sum + count, 0)
  const rest = Object.values(splits).reduce((sum, count) => sum + count, 0) - known
  return rest > 0 ? [...parts, { name: 'No split', colour: 'bg-gray-300', count: rest }] : parts
}

// ---------------------------------------------------------------- differences

/** What changed on one image, in a few words. */
export function kindsText(kinds: KindCounts): string {
  const { added = 0, removed = 0, split = 0, file = 0 } = kinds
  const other = (kinds.relabelled ?? 0) + (kinds.moved ?? 0) + (kinds.details ?? 0)
  const labels = added + removed + other
  if (labels === 0) return file ? 'Another file' : split ? 'Another split' : 'Changed'
  return `${many(labels, 'label')} ${labels === added ? 'added' : labels === removed ? 'removed' : 'changed'}`
}

export interface ChangeChip {
  kind: ShapeChange['kind']
  before: string | null
  after: string | null
  count: number
}

/** The same change of the same label once, with how often. */
export function changeChips(changes: readonly ShapeChange[]): ChangeChip[] {
  const chips = new Map<string, ChangeChip>()
  for (const { kind, before, after } of changes) {
    const chip = { kind, before: before?.label ?? null, after: after?.label ?? null }
    const name = JSON.stringify(chip)
    chips.set(name, { ...chip, count: (chips.get(name)?.count ?? 0) + 1 })
  }
  return [...chips.values()]
}

export const signed = (difference: number) => (difference > 0 ? '+' : difference < 0 ? '−' : '') + Math.abs(difference).toLocaleString()

interface Counted { id: string; name: string; color: string | null; count: number }

/** The labels of now with how many more there are than before, and those that were there before only. */
export function labelDifferences(now: readonly Counted[], before: readonly Counted[]) {
  const old = new Map(before.map((label) => [label.id, label]))
  const rows = now.map(({ id, name, color, count }) => ({ id, name, color, after: count, before: old.get(id)?.count ?? 0 }))
  const kept = new Set(now.map(({ id }) => id))
  return [...rows, ...before.filter(({ id }) => !kept.has(id)).map(({ id, name, color, count }) => ({ id, name, color, after: 0, before: count }))]
}

// ---------------------------------------------------------------- downloads

export const FORMATS: Record<DownloadContent, { format: DownloadFormat; name: string; detail: string }[]> = {
  outlines: [
    { format: 'yolo', name: 'YOLO11 segmentation', detail: 'One text file for each image, and data.yaml' },
    { format: 'coco', name: 'COCO JSON', detail: 'One file for each split' },
  ],
  boxes: [
    { format: 'yolo', name: 'YOLO11 detection', detail: 'One text file for each image, and data.yaml' },
    { format: 'coco', name: 'COCO JSON', detail: 'One file for each split' },
  ],
  tags: [{ format: 'csv', name: 'CSV', detail: 'One line for each image and tag' }],
}

/** What there is most to take of. */
export const contentFor = ({ kinds }: Pick<DatasetVersion, 'kinds'>): DownloadContent => (kinds.outline ? 'outlines' : kinds.box ? 'boxes' : kinds.tag ? 'tags' : 'outlines')

/** What happens to labels of the other kind, so that nobody wonders where they are. */
export function convertedText(content: DownloadContent, { kinds }: Pick<DatasetVersion, 'kinds'>): string {
  const { outline = 0, box = 0, tag = 0 } = kinds
  const left = tag > 0 ? [`${many(tag, 'tag')} on whole images ${tag === 1 ? 'is' : 'are'} not in it.`] : []
  if (content === 'outlines') return [box > 0 && `${box === 1 ? '1 box becomes an outline' : `${box.toLocaleString()} boxes become outlines`} with four corners.`, ...left].filter(Boolean).join(' ')
  if (content === 'boxes') return [outline > 0 && `${outline === 1 ? '1 outline becomes a box' : `${outline.toLocaleString()} outlines become boxes`}.`, ...left].filter(Boolean).join(' ')
  return tag === 0 ? 'This version has no tags on whole images.' : outline + box > 0 ? 'Outlines and boxes are not in it.' : ''
}

export const downloadName = (number: number, content: DownloadContent, format: DownloadFormat) => `version-${number}-${content}-${format}.zip`
