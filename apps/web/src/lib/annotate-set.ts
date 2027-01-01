/**
 * Sets: images out of any tasks and jobs of a project, put together in Explore to be annotated in one go. A set is only a list of ids in this browser. Its annotations are those of the jobs, so a fix is a fix in the job.
 *
 * Who is in a set is settled when it is made, and which shapes matched too. An image that is fixed would otherwise vanish from under the person who fixes it.
 */

import { plural } from './plural.ts'

/** As many as the server puts into one set. */
export const MOST_IMAGES_IN_SET = 2000
/** As many chosen boxes and polygons as it takes. */
export const MOST_OBJECTS_IN_SET = 5000

const KEPT_FOR_MS = 14 * 24 * 60 * 60_000
const KEY = 'annotate-set:'
/** Which images of it were opened, apart from the set because it is written at every step. */
const OPENED_KEY = 'annotate-set-opened:'
/** The set of this tab, which goes on after a new one took its place in the browser. */
const TAB_KEY = 'annotate-set-of-tab'

export interface SetEntry {
  jobImageId: string
  /** Ids on the server of the boxes and polygons that the filters asked for, or that were chosen. */
  matches: string[]
  /** What they matched, when it is something else than for the rest of the set. */
  why?: string
}

export interface AnnotateSet {
  id: string
  projectId: string
  /** Where it is from: the filters in words, or "12 selected images". */
  name: string
  /** What the matches of its first images have in common, in the words of the filters. */
  why: string
  createdAt: number
  /** How many images came later, from other filters. */
  added: number
  /** The address of Explore it was made from, without the path, to go back to the same filters. */
  explore: Record<string, unknown>
  leftOut: { withoutJob: number; overLimit: number }
  entries: SetEntry[]
}

/** What the server found for a set, as far as it is kept. */
export interface FoundImages {
  images: ReadonlyArray<{ id: string; matches: string[] }>
  total: number
  skipped: { without_job: number }
}

export type SetOrigin = Pick<AnnotateSet, 'projectId' | 'name' | 'why' | 'explore'>

const leftOutOf = ({ images, total, skipped }: FoundImages) => ({ withoutJob: skipped.without_job, overLimit: Math.max(0, total - images.length) })

/** The id names the project, so that an address whose set is gone still leads back there. It begins with a letter, because the router reads a number as a number. */
export function newSet(origin: SetOrigin, found: FoundImages, now = Date.now()): AnnotateSet {
  return {
    ...origin, id: `p${origin.projectId}-${now.toString(36)}${Math.random().toString(36).slice(2, 8)}`, createdAt: now, added: 0, leftOut: leftOutOf(found),
    entries: found.images.map(({ id, matches }) => ({ jobImageId: id, matches })),
  }
}

/** The set with more images at its end. One that is in it already keeps its place and gets the new matches as well. */
export function withMore(set: AnnotateSet, { why }: Pick<SetOrigin, 'why'>, found: FoundImages): AnnotateSet {
  const more = new Map(found.images.map(({ id, matches }) => [id, matches]))
  const entries = set.entries.map((entry) => {
    const matches = (more.get(entry.jobImageId) ?? []).filter((id) => !entry.matches.includes(id))
    more.delete(entry.jobImageId)
    if (matches.length === 0) return entry
    const reasons = [...new Set([entry.matches.length > 0 ? entry.why ?? set.why : '', why].filter(Boolean))]
    return { ...entry, matches: [...entry.matches, ...matches], why: reasons.join(' or ') }
  })
  const room = Math.max(0, MOST_IMAGES_IN_SET - entries.length)
  const added = [...more].slice(0, room).map(([jobImageId, matches]): SetEntry => ({ jobImageId, matches, ...(why !== set.why && { why }) }))
  const { withoutJob, overLimit } = leftOutOf(found)
  return {
    ...set, entries: [...entries, ...added], added: set.added + added.length,
    leftOut: { withoutJob: set.leftOut.withoutJob + withoutJob, overLimit: set.leftOut.overLimit + overLimit + more.size - added.length },
  }
}

export const nameOf = ({ name, added }: Pick<AnnotateSet, 'name' | 'added'>): string => (added > 0 ? `${name}, and ${added.toLocaleString()} more` : name)

/** Why the matches of an image are in the set. */
export const reasonOf = (set: AnnotateSet, entry: SetEntry): string => entry.why ?? set.why

export const lastDayOf = ({ createdAt }: Pick<AnnotateSet, 'createdAt'>): Date => new Date(createdAt + KEPT_FOR_MS)

/** How long the list is still kept, in whole days that have begun. */
export const daysLeftOf = (set: Pick<AnnotateSet, 'createdAt'>, now = Date.now()): number => Math.max(1, Math.ceil((lastDayOf(set).getTime() - now) / (24 * 60 * 60_000)))

/** Which images are missing and why, or null when none is. */
export function leftOutWords({ withoutJob, overLimit }: AnnotateSet['leftOut'], gone = 0): string | null {
  const parts = [
    withoutJob > 0 && `${plural(withoutJob, 'image')} ${withoutJob === 1 ? 'is' : 'are'} in no job, so nobody can annotate ${withoutJob === 1 ? 'it' : 'them'} yet`,
    overLimit > 0 && `${plural(overLimit, 'image')} ${overLimit === 1 ? 'is' : 'are'} left out, because a set holds ${MOST_IMAGES_IN_SET.toLocaleString()} at most`,
    gone > 0 && `${plural(gone, 'image')} ${gone === 1 ? 'is' : 'are'} not in the project any more`,
  ].filter(Boolean)
  return parts.length > 0 ? `${parts.join('. ')}.` : null
}

/* ---------- kept in this browser, one for each project ---------- */

const listeners = new Set<() => void>()
/** The text that was read last with what it means, so that the same set is the same object. */
const read = new Map<string, { text: string; set: AnnotateSet | null }>()

function parsed(text: string): AnnotateSet | null {
  try {
    const set = JSON.parse(text) as AnnotateSet
    return Array.isArray(set.entries) && typeof set.id === 'string' ? set : null
  } catch {
    return null
  }
}

/** The current set of a project, or null. */
export function setOfProject(projectId: string, now = Date.now()): AnnotateSet | null {
  const text = localStorage.getItem(KEY + projectId)
  if (text === null) return null
  let known = read.get(projectId)
  if (known?.text !== text) {
    known = { text, set: parsed(text) }
    read.set(projectId, known)
  }
  return known.set && now - known.set.createdAt < KEPT_FOR_MS ? known.set : null
}

export const projectOfSet = (setId: string): string | null => /^p(.+)-[^-]+$/.exec(setId)?.[1] ?? null

function setOfTab(now = Date.now()): AnnotateSet | null {
  try {
    const set = parsed(sessionStorage.getItem(TAB_KEY) ?? '')
    return set && now - set.createdAt < KEPT_FOR_MS ? set : null
  } catch {
    return null
  }
}

/** The set with this id, or null when it is too old or finished, or when another one took its place and this tab never had it. */
export function setById(setId: string): AnnotateSet | null {
  const projectId = projectOfSet(setId)
  const set = projectId === null ? null : setOfProject(projectId)
  if (set?.id === setId) return set
  const here = setOfTab()
  return here?.id === setId ? here : null
}

/** So that a reload of this tab finds it again, also after Explore made a new one in another tab. */
export function keepInTab(set: AnnotateSet): void {
  try {
    sessionStorage.setItem(TAB_KEY, JSON.stringify(set))
  } catch {
    // Without room for it only the reload after a new set is lost
  }
}

/** Ids in their jobs of the images of this set that somebody had on the screen. */
export function openedOf({ id, projectId }: Pick<AnnotateSet, 'id' | 'projectId'>): string[] {
  try {
    const kept = JSON.parse(localStorage.getItem(OPENED_KEY + projectId) ?? 'null') as { id: string; images: string[] } | null
    return kept?.id === id ? kept.images : []
  } catch {
    return []
  }
}

export function keepOpened({ id, projectId }: Pick<AnnotateSet, 'id' | 'projectId'>, images: Iterable<string>): void {
  // A set that was replaced does not write over the one that is there now
  if (setOfProject(projectId)?.id !== id) return
  try {
    localStorage.setItem(OPENED_KEY + projectId, JSON.stringify({ id, images: [...images] }))
  } catch {
    // It is counted again from here after a reload
  }
}

/** The work is done, so the list goes. The annotations are in the jobs. */
export function dropSet({ id, projectId }: Pick<AnnotateSet, 'id' | 'projectId'>): void {
  if (setOfProject(projectId)?.id === id) {
    localStorage.removeItem(KEY + projectId)
    localStorage.removeItem(OPENED_KEY + projectId)
  }
  if (setOfTab()?.id === id) sessionStorage.removeItem(TAB_KEY)
  listeners.forEach((listener) => listener())
}

function dropOld(now: number): void {
  const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i) ?? '').filter((key) => key.startsWith(KEY))
  for (const key of keys) {
    const createdAt = parsed(localStorage.getItem(key) ?? '')?.createdAt ?? 0
    if (now - createdAt < KEPT_FOR_MS) continue
    localStorage.removeItem(key)
    localStorage.removeItem(OPENED_KEY + key.slice(KEY.length))
  }
}

/** Makes it the current set of its project, in place of the one before. */
export function keepSet(set: AnnotateSet, now = Date.now()): void {
  dropOld(now)
  const write = (kept: AnnotateSet) => localStorage.setItem(KEY + set.projectId, JSON.stringify(kept))
  try {
    write(set)
  } catch {
    // Thousands of matches can be more than the browser has room for. The images matter more
    write({ ...set, entries: set.entries.map(({ jobImageId }) => ({ jobImageId, matches: [] })) })
  }
  listeners.forEach((listener) => listener())
}

/** Also told about changes in another tab. */
export function subscribeToSets(listener: () => void): () => void {
  const onStorage = ({ key }: StorageEvent) => { if (key === null || key.startsWith(KEY)) listener() }
  listeners.add(listener)
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', onStorage)
  }
}
