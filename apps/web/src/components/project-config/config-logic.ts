/** The rules behind the configuration of a project that need no page: which part is open, the order of the labels, and where to cut an example out of a picture. */

import type { Label, LabelAttributeDefinition, ProjectMember } from '../../lib/api-client'
import { plural } from '../../lib/format.ts'
import { inOrderMade } from '../../lib/label-order.ts'
import type { LabelOverview, MemberOverview } from '../../lib/project-config'

export const PARTS = ['labels', 'members', 'models', 'settings'] as const
export type ConfigPart = (typeof PARTS)[number]

/** Stands in the address instead of an id while something is added. */
export const NEW = 'new'

/** The part an address opens. Older links name it after the `#`, from when all parts were on one page. */
export const partOf = (part: string | undefined, hash: string): ConfigPart =>
  PARTS.find((known) => known === part) ?? PARTS.find((known) => known === hash.replace(/^#/, '')) ?? 'labels'

// ---------------------------------------------------------------- labels

/** So many labels have a key of their own on the annotation page. */
export const KEYS = 9

/** The order the digit keys of the annotation page follow. It is made by the same function there. */
export function inProjectOrder(labels: readonly Label[]): Label[] {
  const byId = new Map(labels.map((label) => [label.id, label]))
  // As the annotation page reads the date, see `useJobStorage`.
  const now = Date.now()
  return inOrderMade(labels.map(({ id, name, color, created_at }) => ({ id, name, color, createdAt: created_at ? new Date(created_at).getTime() : now }))).map(({ id }) => byId.get(id)!)
}

export type LabelSort = 'project' | 'used'

/** `labels` in project order in, the ones to show out. Without numbers nothing is known to be unused, and the order stays. */
export function shownLabels(labels: readonly Label[], { text, sort, isUnusedOnly }: { text: string; sort: LabelSort; isUnusedOnly: boolean }, overview?: ReadonlyMap<string, LabelOverview>): Label[] {
  const wanted = text.trim().toLowerCase()
  const shown = labels.filter(({ id, name }) => (!wanted || name.toLowerCase().includes(wanted)) && (!isUnusedOnly || !overview || isUnused(overview.get(id))))
  if (sort !== 'used' || !overview) return shown
  const images = ({ id }: Label) => overview.get(id)?.image_count ?? 0
  const annotations = ({ id }: Label) => overview.get(id)?.annotation_count ?? 0
  return shown.sort((a, b) => images(b) - images(a) || annotations(b) - annotations(a))
}

/** What is left to save after `sent` was stored: only what was typed since. */
export const withoutSent = <Edits extends object>(now: Edits, sent: Edits): Edits => Object.fromEntries(Object.entries(now).filter(([key, value]) => value !== sent[key as keyof Edits])) as Edits

export const isUnused = (overview: LabelOverview | undefined) => overview !== undefined && overview.image_count === 0 && overview.annotation_count === 0

/** The server counts only the jobs that this person may open, and no image tags. */
export const unusedText = (isLimitedMember: boolean) => (isLimitedMember ? 'Not used in the tasks you can open' : 'No boxes or outlines yet')

/** What goes when a label is deleted. `undefined` stands for a number that could not be loaded. The server counts boxes and outlines. Image tags with the label go as well, so `0` does not mean that nothing is lost. */
export function deletionText(overview: LabelOverview | undefined): string {
  if (!overview) return 'Every annotation with this label is deleted too, in all jobs of the project. How many there are could not be loaded. This cannot be undone.'
  if (overview.annotation_count === 0) return 'No box or outline has this label. Image tags with it are deleted too. This cannot be undone.'
  return `${plural(overview.annotation_count, 'annotation')} in ${plural(overview.image_count, 'image')} ${overview.annotation_count === 1 ? 'is' : 'are'} deleted with it, in all jobs of the project. Image tags with it go too. This cannot be undone.`
}

/** What an attribute takes. */
export function attributeDetail({ type, options, min, max }: LabelAttributeDefinition): string {
  if (type === 'boolean') return 'Yes or no'
  if (type === 'select') return options?.length ? `One of: ${options.join(', ')}` : 'One of a list'
  if (type !== 'number') return 'Text'
  if (min != null && max != null) return `A number from ${min} to ${max}`
  if (min != null) return `A number from ${min} up`
  if (max != null) return `A number up to ${max}`
  return 'A number'
}

/** As they are stored: names without spaces round them, and none without a name. */
export const cleanAttributes = (attributes: readonly LabelAttributeDefinition[]): LabelAttributeDefinition[] =>
  attributes.map((attribute) => ({ ...attribute, name: attribute.name.trim() })).filter(({ name }) => name)

export const isSameAttributes = (a: readonly LabelAttributeDefinition[], b: readonly LabelAttributeDefinition[]) => {
  const [one, other] = [cleanAttributes(a), cleanAttributes(b)]
  return one.length === other.length && one.every(({ id, name }, index) => id === other[index].id && name === other[index].name)
}

/** The name that two attributes share, whatever its capitals. Annotations store their values by name. */
export function repeatedName(attributes: readonly LabelAttributeDefinition[]): string | undefined {
  const seen = new Set<string>()
  return cleanAttributes(attributes).find(({ name }) => seen.size === seen.add(name.toLowerCase()).size)?.name
}

const COLOR_NAMES: Record<string, string> = {
  '#ef4444': 'Red',
  '#f97316': 'Orange',
  '#f59e0b': 'Amber',
  '#eab308': 'Yellow',
  '#84cc16': 'Lime',
  '#22c55e': 'Green',
  '#10b981': 'Emerald',
  '#14b8a6': 'Teal',
  '#06b6d4': 'Cyan',
  '#0ea5e9': 'Sky blue',
  '#3b82f6': 'Blue',
  '#6366f1': 'Indigo',
  '#8b5cf6': 'Violet',
  '#a855f7': 'Purple',
  '#d946ef': 'Fuchsia',
  '#ec4899': 'Pink',
  '#f43f5e': 'Rose',
  '#64748b': 'Slate',
  '#78716c': 'Stone',
  '#a8a29e': 'Warm grey',
}

/** The name of a preset colour, the code of any other. */
export const colorName = (color: string) => COLOR_NAMES[color.toLowerCase()] ?? color

export const isColor = (color: string) => /^#[0-9a-f]{6}$/i.test(color)

// ---------------------------------------------------------------- models

/** The models to allow after one was ticked or unticked. Null, which is every model and the ones to come, once all that are `there` are ticked. */
export function allowedAfter(ticked: readonly string[], id: string, there: readonly string[]): string[] | null {
  const next = ticked.includes(id) ? ticked.filter((other) => other !== id) : [...ticked, id]
  return there.every((other) => next.includes(other)) ? null : next
}

// ---------------------------------------------------------------- examples

export interface Cut {
  x: number
  y: number
  width: number
  height: number
}

/** The part of a picture to show for one shape, in pixels of the picture and in the proportions `width` to `height`. There is `room` round the shape (1.25 is a quarter more) as far as the picture reaches. Only a shape that does not fit in otherwise leaves empty edges. */
export function cutRound(picture: { width: number; height: number }, box: { x_min: number; y_min: number; x_max: number; y_max: number }, { width, height, room }: { width: number; height: number; room: number }): Cut {
  const ratio = width / height
  const need = Math.max((box.x_max - box.x_min) * picture.width, (box.y_max - box.y_min) * picture.height * ratio)
  // Never a cut of nothing, and never one so small that only a few pixels are left to see
  const bare = Math.max(need * 1.04, Math.min(picture.width, picture.height * ratio) / 40)
  const fits = Math.min(picture.width, picture.height * ratio)
  const cutWidth = Math.min(Math.max(need * room, bare), Math.max(bare, fits))
  const cutHeight = cutWidth / ratio
  const start = (from: number, to: number, size: number, cut: number) => (cut >= size ? (size - cut) / 2 : Math.min(Math.max(((from + to) * size - cut) / 2, 0), size - cut))
  return { x: start(box.x_min, box.x_max, picture.width, cutWidth), y: start(box.y_min, box.y_max, picture.height, cutHeight), width: cutWidth, height: cutHeight }
}

/** The smallest thumbnail that is still sharp when `cutWidth` of the `pictureWidth` fills `shownWidth` pixels of the screen. */
export const thumbnailFor = (cutWidth: number, pictureWidth: number, shownWidth: number) => {
  const need = (shownWidth * pictureWidth) / cutWidth
  return need <= 256 ? '1x' : need <= 512 ? '2x' : need <= 768 ? '3x' : '4x'
}

// ---------------------------------------------------------------- members

export const ROLES = [
  { id: 'viewer', label: 'Viewer', detail: 'Looks at images and results' },
  { id: 'annotator', label: 'Annotator', detail: 'Also does jobs and reviews' },
  // Members are left to the owner: the server refuses it to everybody else.
  { id: 'maintainer', label: 'Maintainer', detail: 'Also manages tasks, labels and settings' },
] as const

export const roleName = (role: string) => ROLES.find(({ id }) => id === role)?.label ?? (role === 'owner' ? 'Owner' : role)

export const memberName = ({ user, user_id }: Pick<ProjectMember, 'user' | 'user_id'>) => (user ? user.full_name || user.username || user.email : `User ${user_id.slice(0, 8)}`)

export const firstName = (name: string) => name.trim().split(/\s+/)[0]

/** Only some tasks or jobs are open to this member. */
export const isLimited = (member: Pick<ProjectMember, 'allowed_task_ids' | 'allowed_job_ids'> | undefined) => !!(member?.allowed_task_ids?.length || member?.allowed_job_ids?.length)

export function limitText({ allowed_task_ids, allowed_job_ids }: Pick<ProjectMember, 'allowed_task_ids' | 'allowed_job_ids'>): string | null {
  const parts = [allowed_task_ids?.length && plural(allowed_task_ids.length, 'task'), allowed_job_ids?.length && plural(allowed_job_ids.length, 'job')].filter(Boolean)
  return parts.length > 0 ? `Can only open ${parts.join(' and ')} of this project` : null
}

/** The owner first, the others as they came. */
export function shownMembers(members: readonly ProjectMember[], text: string, isOwner: (member: ProjectMember) => boolean): ProjectMember[] {
  const wanted = text.trim().toLowerCase()
  return members
    .filter((member) => !wanted || memberName(member).toLowerCase().includes(wanted) || !!member.user?.email?.toLowerCase().includes(wanted))
    .sort((a, b) => Number(isOwner(b)) - Number(isOwner(a)))
}

export const openJobsText = ({ open_job_count, annotated_images, total_images }: Pick<MemberOverview, 'open_job_count' | 'annotated_images' | 'total_images'>) =>
  `${plural(open_job_count, 'job')}, ${annotated_images.toLocaleString()} of ${plural(total_images, 'image')}`

/** What a person loses who changes or removes their own membership. Admins may do everything in every project. */
export const ownChangeText = (isAdmin: boolean, change: 'role' | 'removal') =>
  isAdmin
    ? change === 'role'
      ? 'You are an admin, so you can still change everything in this project, whatever your role in it is.'
      : 'You are an admin, so you can still open this project. You are no longer in its list of members and get no more jobs in it.'
    : change === 'role'
      ? 'You may then no longer change this project, and only its owner can give you the role back.'
      : 'You can then no longer open this project, and only its owner can add you again. Your annotations stay.'
