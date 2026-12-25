/** What the pages of auto-labelling work out by themselves: which models can do it, what becomes a label, and how it is put in words. */

import type { RegisteredModel } from '../types/byom'
import type { AutoLabelRun, FoundShape, ImageChoice, NamedLabel, RunStatus, SamplePicture, StartRun } from './auto-label-client'
import type { PreviewPicture } from './previews'
import { labelNamed } from './text-prompt.ts'
import { detectProvider } from './vision-models.ts'

interface LabelLike { id: string; name: string; color: string }

const plain = (text: string) => text.trim().toLowerCase()
const many = (count: number, one: string) => `${count.toLocaleString()} ${one}${count === 1 ? '' : 's'}`

/** The trial asks for everything from here on, so that the slider answers without asking again. Below it models mostly guess. */
export const LEAST_PERCENT = 25
export const START_PERCENT = 80

/** With more classes than this, the choice of what becomes a label needs the room of the form. */
export const FEW_CLASSES = 8

export interface RunModel {
  id: string
  name: string
  detail: string
  state: string
  isReady: boolean
  /** What it was trained on. Null when it looks for whatever it is told, or nobody wrote its classes down. */
  classes: string[] | null
}

/** The models that can label many images by themselves, SAM3 first. The server has the same rule in `can_auto_label`. */
export function runModels(registered: readonly RegisteredModel[], allowedIds: readonly string[] | null | undefined): RunModel[] {
  const sam3: RunModel = { id: 'sam3', name: 'SAM3', detail: 'Finds and outlines what you name', state: 'Built in', isReady: true, classes: null }
  const own = registered.flatMap((model): RunModel[] => {
    const can = model.capabilities
    if (!model.is_active || !can || detectProvider(model) !== 'byom' || !(can.supports_auto_detect || can.supports_text_prompt)) return []
    const shape = can.output_types.some(type => type !== 'bbox') ? 'Outlines' : 'Boxes'
    const classes = can.supports_auto_detect && can.classes?.length ? can.classes : null
    return [{
      id: model.id, name: model.name, detail: classes ? `${shape}, ${classes.length === 1 ? '1 class' : `${classes.length.toLocaleString()} classes`}` : `${shape} around what you name`,
      state: model.is_healthy ? 'Ready' : 'Does not answer', isReady: model.is_healthy, classes,
    }]
  })
  // The list is long to look through for one that works
  const all = [sam3, ...own.filter(({ isReady }) => isReady), ...own.filter(({ isReady }) => !isReady)]
  return allowedIds?.length ? all.filter(({ id }) => allowedIds.includes(id)) : all
}

/** One line of the form: what to look for, and the label it gets. */
export interface NameRow {
  key: number
  name: string
  labelId: string
}

const ROWS_AT_FIRST = 5

/** To start with, the labels themselves: each is looked for by its name. */
export const rowsFor = (labels: readonly LabelLike[]): NameRow[] =>
  labels.slice(0, ROWS_AT_FIRST).map(({ id, name }, i) => ({ key: i, name, labelId: id }))

/** After a name was typed, it gets the label with the same name if there is one. One chosen by hand stays. */
export function renamed(row: NameRow, name: string, labels: readonly LabelLike[]): NameRow {
  const before = labelNamed(labels, row.name)?.id
  const same = labelNamed(labels, name)?.id
  return { ...row, name, labelId: same && (!row.labelId || row.labelId === before) ? same : row.labelId }
}

/** Which label each ticked class gets. Empty until one was chosen. */
export type ClassLabels = Readonly<Record<string, string>>

/** Classes named like a label get that label, and the others are left out. */
export function matchingClasses(classes: readonly string[], labels: readonly LabelLike[]): ClassLabels {
  return Object.fromEntries(classes.flatMap(name => {
    const label = labelNamed(labels, name)
    return label ? [[name, label.id]] : []
  }))
}

/** What the server is asked to look for. Empty lines and those without a label do not count, and of the same name the first does. */
export function namedLabels(rows: readonly { name: string; labelId: string }[]): NamedLabel[] {
  const named = new Map<string, NamedLabel>()
  for (const { name, labelId } of rows) if (plain(name) && labelId && !named.has(plain(name))) named.set(plain(name), { name: name.trim(), label_id: labelId })
  return [...named.values()]
}

/** The names that are there more than once. */
export function repeated(rows: readonly NameRow[]): Set<number> {
  const seen = new Set<string>()
  return new Set(rows.filter(({ name }) => plain(name) && seen.size === seen.add(plain(name)).size).map(({ key }) => key))
}

const isSure = (shape: FoundShape, percent: number) => shape.confidence === null || shape.confidence * 100 + 1e-6 >= percent

export interface Trial {
  picture: PreviewPicture
  found: number
  /** Under the line, and so left out. */
  below: number
  labels: { label: LabelLike; count: number }[]
}

/** What the trial of an image shows with this line. */
export function trialOf(sample: SamplePicture, shapes: readonly FoundShape[], names: readonly NamedLabel[], labels: readonly LabelLike[], percent: number): Trial {
  const labelOf = new Map(names.map(({ name, label_id }) => [plain(name), labels.find(({ id }) => id === label_id)]))
  const kept = shapes.flatMap(shape => {
    const label = labelOf.get(plain(shape.name))
    return label && isSure(shape, percent) ? [{ shape, label }] : []
  })
  const counts = new Map<LabelLike, number>()
  for (const { label } of kept) counts.set(label, (counts.get(label) ?? 0) + 1)
  const look = ({ shape, label }: (typeof kept)[number]) => ({ label_color: label.color, label_name: label.name, confidence: shape.confidence ?? undefined })
  const polygons = kept.flatMap(item => item.shape.polygon ? [{ ...look(item), points: item.shape.polygon }] : [])
  const bboxes = kept.flatMap(item => {
    const { polygon, x_min, y_min, x_max, y_max } = item.shape
    return polygon ? [] : [{ ...look(item), x_min, y_min, x_max, y_max }]
  })
  return {
    picture: { ...sample, annotation_summary: { detection_count: bboxes.length, segmentation_count: polygons.length, bboxes, polygons } },
    found: kept.length,
    below: shapes.filter(shape => labelOf.has(plain(shape.name))).length - kept.length,
    labels: [...counts].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count),
  }
}

/** “about 38 minutes” */
export function durationText(seconds: number): string {
  if (seconds < 50) return 'less than a minute'
  const minutes = Math.round(seconds / 60)
  if (minutes < 90) return `about ${many(minutes, 'minute')}`
  const hours = Math.round(minutes / 60)
  return hours < 36 ? `about ${many(hours, 'hour')}` : `about ${many(Math.round(hours / 24), 'day')}`
}

/** “19 min left” */
export function leftText(seconds: number): string {
  const minutes = Math.ceil(seconds / 60)
  if (minutes <= 1) return 'Under 1 min left'
  if (minutes < 90) return `${minutes} min left`
  const hours = Math.round(minutes / 60)
  return hours < 36 ? `${hours} h left` : `${Math.round(hours / 24)} days left`
}

/** Which images a run looks at, in one line. */
export function imagesText({ which, task_count, images }: Pick<AutoLabelRun, 'which' | 'task_count' | 'images'>): string {
  const count = many(images.total, 'image')
  return { unlabelled: `${count} without labels`, all: `${count}, the whole project`, tasks: `${count} in ${many(task_count, 'task')}`, chosen: `${count} from Explore` }[which]
}

export const STATUS_LOOK: Record<RunStatus, { name: string; tone: string }> = {
  running: { name: 'Running', tone: 'bg-brand-100 text-brand-800' },
  waiting: { name: 'Waiting', tone: 'bg-gray-200 text-gray-700' },
  done: { name: 'Done', tone: 'bg-gray-200 text-gray-700' },
  stopped: { name: 'Stopped', tone: 'bg-amber-100 text-amber-900' },
  failed: { name: 'Failed', tone: 'bg-red-100 text-red-800' },
}

/** What stands at the end of the progress line. */
export function stateText({ status, seconds_left, ahead, stopped_by, images }: AutoLabelRun): string {
  if (status === 'running') return seconds_left === null ? 'Starting' : leftText(seconds_left)
  if (status === 'waiting') return ahead ? `${many(ahead, 'run')} first` : 'Next in line'
  if (status === 'stopped') return stopped_by ? `Stopped by ${stopped_by}` : 'Stopped'
  if (status === 'failed') return 'See why'
  return images.failed > 0 ? `${images.failed.toLocaleString()} left out` : 'All of them'
}

export const isActive = ({ status }: Pick<AutoLabelRun, 'status'>) => status === 'waiting' || status === 'running'

/** Images it still has to look at. */
export const imagesLeft = ({ images }: Pick<AutoLabelRun, 'images'>) => images.total - images.done - images.failed

/** What the form of a new run starts with: images chosen in Explore, or an earlier run. It travels in the state of the address, because chosen images do not fit into one. */
export interface NewRunStart {
  images?: ImageChoice
  again?: StartRun
}

