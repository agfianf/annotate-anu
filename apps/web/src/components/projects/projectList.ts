/** Which projects the page shows, in what order, and which of them need their pictures. */

import type { Project } from '@/lib/api-client'
import type { ProjectOverview } from '@/lib/previews'

export const PROJECT_ORDERS = [
  { value: 'changed', name: 'Last changed first' },
  { value: 'name', name: 'Name, A to Z' },
  { value: 'progress', name: 'Most done first' },
] as const

export type ProjectOrder = (typeof PROJECT_ORDERS)[number]['value']

/** The order named in the address, or the usual one. */
export const toProjectOrder = (value: unknown): ProjectOrder => PROJECT_ORDERS.find((order) => order.value === value)?.value ?? 'changed'

/** The number, the name or the description holds the text. */
export function findProjects(projects: Project[], text: string): Project[] {
  const query = text.trim().toLowerCase()
  if (!query) return projects
  return projects.filter((project) => `#${project.id} ${project.name} ${project.description ?? ''}`.toLowerCase().includes(query))
}

// "Batch 2" comes before "Batch 10", and capitals make no difference.
const names = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

/** Projects without images, or whose numbers are not known, come after all others. */
const shareDone = (overview: ProjectOverview | undefined) => (overview && overview.total_images > 0 ? overview.annotated_images / overview.total_images : -1)

export function sortProjects(projects: Project[], order: ProjectOrder, overviews?: ReadonlyMap<number, ProjectOverview>): Project[] {
  // The project itself only knows when its name or settings were changed.
  const changedAt = (project: Project) => Date.parse(overviews?.get(project.id)?.changed_at ?? project.updated_at)
  const byChange = (a: Project, b: Project) => changedAt(b) - changedAt(a) || b.id - a.id
  return [...projects].sort((a, b) => {
    if (order === 'name') return names.compare(a.name, b.name) || byChange(a, b)
    if (order === 'progress') return shareDone(overviews?.get(b.id)) - shareDone(overviews?.get(a.id)) || byChange(a, b)
    return byChange(a, b)
  })
}

export interface SeenCards {
  /** Cards in the window or close to it. */
  near: ReadonlySet<number>
  /** The projects whose pictures were asked for, in the groups they were asked in. */
  groups: readonly number[][]
}

export const NOTHING_SEEN: SeenCards = { near: new Set(), groups: [] }

/**
 * Cards came near the window or left it. Projects that are near for the first time form new groups of at most `size`.
 * The old groups stay as they are, so a search or another order never asks for the same pictures again.
 */
export function seeCards(seen: SeenCards, changes: { id: number; isNear: boolean }[], size: number): SeenCards {
  const near = new Set(seen.near)
  for (const { id, isNear } of changes) {
    if (isNear) near.add(id)
    else near.delete(id)
  }
  const asked = new Set(seen.groups.flat())
  const added = [...near].filter((id) => !asked.has(id)).sort((a, b) => a - b)
  if (added.length === 0) return { near, groups: seen.groups }
  const groups = [...seen.groups]
  for (let at = 0; at < added.length; at += size) groups.push(added.slice(at, at + size))
  return { near, groups }
}

/** Between two labels on a cover, and the room that "12 more" takes, in pixels. */
export const LABEL_GAP = 5
export const MORE_WIDTH = 60

/** How many labels fit in a row, with room for "12 more" when some do not. At least one. */
export function howManyFit(widths: number[], room: number, total: number): number {
  let fitting = Math.min(1, total)
  let used = -LABEL_GAP
  widths.forEach((width, index) => {
    used += LABEL_GAP + width
    const isLast = index + 1 === total
    if (used + (isLast ? 0 : LABEL_GAP + MORE_WIDTH) <= room) fitting = index + 1
  })
  return fitting
}
