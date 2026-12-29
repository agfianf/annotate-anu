/** What the page about imports from CVAT says. */

import type { CvatImport, ImportReport, ImportedProject } from './cvat-import-client'
import { formatFileSize } from './export-client'
import { plural } from './format'

export const isOver = ({ status }: Pick<CvatImport, 'status'>) => status !== 'waiting' && status !== 'running'

const list = (parts: (string | false | undefined)[]) => parts.filter(Boolean).join(' · ')

/** "12 tasks · 1,864 images · 6,074 boxes" */
export function contentText({ counts }: ImportReport): string {
  const some = (count: number | undefined, one: string, many?: string) => !!count && plural(count, one, many)
  return list([
    plural(counts.tasks ?? 0, 'task'),
    plural(counts.images ?? 0, 'image'),
    some(counts.boxes, 'box', 'boxes'),
    some(counts.polygons, 'polygon'),
    some(counts.image_tags, 'image tag'),
  ])
}

const KINDS: Record<string, string> = { rectangle: 'box', polygon: 'polygon', polyline: 'polyline', points: 'point shape', cuboid: 'cuboid', track: 'track', tag: 'image tag' }
const REASONS: Record<string, string> = {
  'no area inside the image': 'without an area inside the image',
  'the image has this tag already': 'that the image has already',
  'its image or label is not in the project': 'whose image or label is gone',
  'unreadable points': 'with unreadable points',
}

export interface Note {
  text: string
  /** Something somebody should know before going on. */
  isWarning: boolean
  /** The names behind it, or the first of them. */
  names?: string[]
  /** How many there are, when `names` is only the first. */
  count?: number
}

/** What is worth knowing about a project, the most important first. */
export function notesOf({ report, state }: Pick<ImportedProject, 'report' | 'state'>, isCheck: boolean): Note[] {
  if (!report || state === 'here') return []
  // Its message says why it did not come over, and the rest did not happen
  if (state === 'failed') return report.missing.count ? [{ text: `CVAT has lost ${plural(report.missing.count, 'picture')}`, isWarning: true, names: report.missing.files, count: report.missing.count }] : []
  const { counts, download, missing, left_out: leftOut, unknown_people: people } = report
  const notes: Note[] = []
  if (missing.count) {
    const pictures = plural(missing.count, 'picture')
    notes.push({ text: isCheck ? `CVAT has lost ${pictures} of the few that were tried, so there may be more` : `CVAT has lost ${pictures}. Their labels are here, the pictures are not`, isWarning: true, names: missing.files, count: missing.count })
  }
  if (people.length) notes.push({ text: `${plural(people.length, 'person', 'people')} without an account here, so their jobs have nobody`, isWarning: true, names: people })
  for (const { kind, reason, count } of leftOut) {
    if (kind === 'tag attributes') {
      notes.push({ text: `The attributes of ${plural(count, 'image tag')} stay behind`, isWarning: true })
      continue
    }
    const name = KINDS[kind] ?? kind
    const noun = plural(count, name, name === 'box' ? 'boxes' : undefined)
    // "no place for a polyline" says nothing that the name does not
    const why = REASONS[reason]
    notes.push({ text: `${noun}${why ? ` ${why}` : ''} ${count === 1 ? 'stays' : 'stay'} behind`, isWarning: true })
  }
  if (report.other_sizes) notes.push({ text: `${plural(report.other_sizes, 'picture')} with another size than CVAT knows, so look at their labels`, isWarning: true })
  if (download?.files) notes.push({ text: `${plural(download.files, 'picture')} to download${download.bytes ? `, about ${formatFileSize(download.bytes)}` : ''}`, isWarning: false })
  if (counts.turned_images) notes.push({ text: `${plural(counts.turned_images, 'photo')} turned upright, with the labels`, isWarning: false })
  if (counts.moved_to_the_edge) notes.push({ text: `${plural(counts.moved_to_the_edge, 'shape')} reached over the edge of the image and now ${counts.moved_to_the_edge === 1 ? 'ends' : 'end'} there`, isWarning: false })
  if (counts.files_to_convert) notes.push({ text: `${plural(counts.files_to_convert, 'TIFF picture')} with a PNG copy, because browsers do not show TIFF`, isWarning: false })
  return notes
}

/** What happens to a project right now, or what came of it. */
export function projectStateText({ state, step, done, total }: ImportedProject, isCheck: boolean): string {
  if (state === 'working') {
    if (step === 'pictures') return `Downloading ${done.toLocaleString()} of ${total.toLocaleString()}`
    if (step === 'storing') return isCheck ? 'Reading the labels' : 'Storing the labels'
    return 'Reading the images'
  }
  return { waiting: 'Waiting', checked: 'Checked', imported: 'Imported', here: 'Here already', failed: 'Failed', stopped: 'Stopped' }[state]
}

/** "3 imported, 1 failed", for the list of earlier imports. */
export function outcomeText({ states, project_count: count }: Pick<CvatImport, 'states' | 'project_count'>): string {
  const names = { checked: 'checked', imported: 'imported', here: 'here already', failed: 'failed', stopped: 'stopped' } as const
  const parts = (Object.keys(names) as (keyof typeof names)[]).filter((state) => states[state]).map((state) => `${states[state]!.toLocaleString()} ${names[state]}`)
  return parts.length ? `${plural(count, 'project')}: ${parts.join(', ')}` : plural(count, 'project')
}
