/** Which projects the page shows, by text and by tag, and in what order. */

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

/** The number, the name, the description or a tag holds the text. */
export function findProjects(projects: Project[], text: string): Project[] {
  const query = text.trim().toLowerCase()
  if (!query) return projects
  return projects.filter((project) => `#${project.id} ${project.name} ${project.description ?? ''} ${project.tags?.join(' ') ?? ''}`.toLowerCase().includes(query))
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

/** Capitals make no difference between tags, as on the server. */
const tagKey = (tag: string) => tag.toLowerCase()

export const isSameTag = (a: string, b: string) => tagKey(a) === tagKey(b)

/** Every tag in use, the most common first. */
export function tagsOf(projects: Project[]): { tag: string; count: number }[] {
  const found = new Map<string, { tag: string; count: number }>()
  for (const tag of projects.flatMap((project) => project.tags ?? [])) {
    const known = found.get(tagKey(tag))
    if (known) known.count++
    else found.set(tagKey(tag), { tag, count: 1 })
  }
  return [...found.values()].sort((a, b) => b.count - a.count || names.compare(a.tag, b.tag))
}

/** Those that have all of the tags, so that each one more leaves fewer. */
export function withTags(projects: Project[], tags: string[]): Project[] {
  if (tags.length === 0) return projects
  return projects.filter((project) => tags.every((tag) => project.tags?.some((own) => isSameTag(own, tag))))
}

/** What somebody changed from `before` to `after`, applied to the tags the project has by now, so that those others gave or took away meanwhile stay as they are. */
export function applyTagChanges(before: string[], after: string[], now: string[]): string[] {
  const holds = (tags: string[], tag: string) => tags.some((other) => isSameTag(other, tag))
  // Also a tag that was only written in another way
  const written = after.filter((tag) => !before.includes(tag))
  const kept = now.filter((tag) => holds(after, tag) || !holds(before, tag)).map((tag) => written.find((other) => isSameTag(other, tag)) ?? tag)
  return [...kept, ...written.filter((tag) => !holds(before, tag) && !holds(kept, tag))]
}

/** The tags named in the address. A tag that is a number arrives as one. */
export const readTags = (value: unknown): string[] => (Array.isArray(value) ? value : [value]).filter((tag) => typeof tag === 'string' || typeof tag === 'number').map(String)

/** Letters of tags that have room on the narrowest card, between its labels and its people. */
const TAG_LETTERS = 13

/** How many tags a card shows. The first one always, cut short if it must be, so that a tag never needs a line of its own. */
export function tagsThatFit(tags: string[]): number {
  let letters = 0
  // Every further tag also needs its edges
  const isOver = tags.findIndex((tag, index) => (letters += tag.length + (index > 0 ? 3 : 0)) > TAG_LETTERS)
  return isOver < 0 ? tags.length : Math.max(isOver, 1)
}
