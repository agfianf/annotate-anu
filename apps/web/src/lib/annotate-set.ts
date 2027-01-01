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
/** Sets of one project in this browser, with those in the archive. There is room for about 5 MB, and a full set can take 0.2. */
export const MOST_SETS = 20
/** With the id of the set behind it. Until each project could have several, it was the id of the project. */
const KEY = 'annotate-set:'
/** Which images of it were opened, apart from the set because it is written at every step. */
const OPENED_KEY = 'annotate-set-opened:'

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
  /** When its images or matches last became others, to tell a page that shows it from before. */
  changedAt?: number
  /** When somebody finished it or put it away. Until it is brought back, it is kept and not worked on. */
  archivedAt?: number
  /** When it came back from there. Its days count from then. */
  restoredAt?: number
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
export function withMore(set: AnnotateSet, { why }: Pick<SetOrigin, 'why'>, found: FoundImages, now = Date.now()): AnnotateSet {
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
    ...set, changedAt: now, entries: [...entries, ...added], added: set.added + added.length,
    leftOut: { withoutJob: set.leftOut.withoutJob + withoutJob, overLimit: set.leftOut.overLimit + overLimit + more.size - added.length },
  }
}

/** What `withMore` did: how many images are new, how many shapes are marked on those that were there, and the first new image. */
export function addedTo(before: AnnotateSet, after: AnnotateSet): { images: number; objects: number; first: string | null } {
  const matches = ({ entries }: AnnotateSet) => entries.slice(0, before.entries.length).reduce((sum, entry) => sum + entry.matches.length, 0)
  return { images: after.entries.length - before.entries.length, objects: matches(after) - matches(before), first: after.entries[before.entries.length]?.jobImageId ?? null }
}

export const nameOf = ({ name, added }: Pick<AnnotateSet, 'name' | 'added'>): string => (added > 0 ? `${name}, and ${added.toLocaleString()} more` : name)

/** Why the matches of an image are in the set. */
export const reasonOf = (set: AnnotateSet, entry: SetEntry): string => entry.why ?? set.why

type Dated = Pick<AnnotateSet, 'createdAt' | 'restoredAt'>

export const lastDayOf = ({ createdAt, restoredAt = createdAt }: Dated): Date => new Date(restoredAt + KEPT_FOR_MS)

/** One in the archive stays until somebody deletes it. */
const isKept = (set: AnnotateSet, now: number) => set.archivedAt !== undefined || now < lastDayOf(set).getTime()

/** How long the list is still kept, in whole days that have begun. */
export const daysLeftOf = (set: Dated, now = Date.now()): number => Math.max(1, Math.ceil((lastDayOf(set).getTime() - now) / (24 * 60 * 60_000)))

/** Which images are missing and why, or null when none is. */
export function leftOutWords({ withoutJob, overLimit }: AnnotateSet['leftOut'], gone = 0): string | null {
  const parts = [
    withoutJob > 0 && `${plural(withoutJob, 'image')} ${withoutJob === 1 ? 'is' : 'are'} in no job, so nobody can annotate ${withoutJob === 1 ? 'it' : 'them'} yet`,
    overLimit > 0 && `${plural(overLimit, 'image')} ${overLimit === 1 ? 'is' : 'are'} left out, because a set holds ${MOST_IMAGES_IN_SET.toLocaleString()} at most`,
    gone > 0 && `${plural(gone, 'image')} ${gone === 1 ? 'is' : 'are'} not in the project any more`,
  ].filter(Boolean)
  return parts.length > 0 ? `${parts.join('. ')}.` : null
}

/* ---------- kept in this browser ---------- */

const listeners = new Set<() => void>()
/** The text of each key that was read last with what it means, so that the same set is the same object. */
const read = new Map<string, { text: string; set: AnnotateSet | null }>()
/** The sets of a project, as long as somebody is told about changes. Reading them compares megabytes. */
const lists = new Map<string, readonly AnnotateSet[]>()

function changed(): void {
  lists.clear()
  listeners.forEach((listener) => listener())
}

function parsed(text: string): AnnotateSet | null {
  try {
    const set = JSON.parse(text) as AnnotateSet
    return Array.isArray(set.entries) && typeof set.id === 'string' ? set : null
  } catch {
    return null
  }
}

function readKey(key: string): AnnotateSet | null {
  const text = localStorage.getItem(key)
  if (text === null) return null
  let known = read.get(key)
  if (known?.text !== text) {
    known = { text, set: parsed(text) }
    read.set(key, known)
  }
  return known.set
}

export const projectOfSet = (setId: string): string | null => /^p(.+)-[^-]+$/.exec(setId)?.[1] ?? null

/** The one set that a project could have before gets a key like the others. */
function carryOver(projectId: string): void {
  const text = localStorage.getItem(KEY + projectId)
  if (text === null) return
  const set = parsed(text)
  const opened = localStorage.getItem(OPENED_KEY + projectId)
  // First away and then back, because there may be no room for both
  localStorage.removeItem(KEY + projectId)
  localStorage.removeItem(OPENED_KEY + projectId)
  if (!set) return
  localStorage.setItem(KEY + set.id, text)
  try {
    const kept = JSON.parse(opened ?? 'null') as { id: string; images: string[] } | null
    if (kept?.id === set.id) localStorage.setItem(OPENED_KEY + set.id, JSON.stringify(kept.images))
  } catch {
    // They are counted again
  }
}

const keysOfSets = () => Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i) ?? '').filter((key) => key.startsWith(KEY))

let before: readonly AnnotateSet[] = []

/** The sets of a project, the newest first, with those in the archive. */
export function setsOfProject(projectId: string, now = Date.now()): readonly AnnotateSet[] {
  const known = lists.get(projectId)
  if (known) return known
  carryOver(projectId)
  const found = keysOfSets()
    .filter((key) => projectOfSet(key.slice(KEY.length)) === projectId)
    .flatMap((key) => readKey(key) ?? [])
    .filter((set) => isKept(set, now))
    .sort((a, b) => b.createdAt - a.createdAt)
  // React asks twice and wants the same list
  if (before.length !== found.length || found.some((set, i) => set !== before[i])) before = found
  if (listeners.size > 0) lists.set(projectId, before)
  return before
}

/** The set with this id, or null when it is too old or was deleted. */
export function setById(setId: string, now = Date.now()): AnnotateSet | null {
  const projectId = projectOfSet(setId)
  if (projectId === null) return null
  carryOver(projectId)
  const set = readKey(KEY + setId)
  return set && isKept(set, now) ? set : null
}

/** Ids in their jobs of the images of this set that somebody had on the screen. */
export function openedOf(setId: string): string[] {
  try {
    const images: unknown = JSON.parse(localStorage.getItem(OPENED_KEY + setId) ?? '[]')
    return Array.isArray(images) ? images : []
  } catch {
    return []
  }
}

export function keepOpened(setId: string, images: Iterable<string>): void {
  // Nothing would clear this away for a set that was deleted
  if (localStorage.getItem(KEY + setId) === null) return
  try {
    localStorage.setItem(OPENED_KEY + setId, JSON.stringify([...images]))
  } catch {
    // It is counted again from here after a reload
  }
}

function remove(setId: string): void {
  localStorage.removeItem(KEY + setId)
  localStorage.removeItem(OPENED_KEY + setId)
  read.delete(KEY + setId)
}

/** Keeps the set beside the others, or in the place of how it was before. Throws when the browser has no room, and then it is as it was. */
export function keepSet(set: AnnotateSet, now = Date.now()): void {
  for (const key of keysOfSets()) {
    const old = readKey(key)
    if (!old || !isKept(old, now)) remove(key.slice(KEY.length))
  }
  localStorage.setItem(KEY + set.id, JSON.stringify(set))
  changed()
}

/** For a change of a few letters, which a full browser may still have no room for. */
function keepNote(set: AnnotateSet, now: number): void {
  try {
    keepSet(set, now)
  } catch {
    // Which images were opened matters less than where the set is
    localStorage.removeItem(OPENED_KEY + set.id)
    keepSet(set, now)
  }
}

/** Puts it away as it is now. The annotations are in the jobs anyway. */
export function archiveSet(setId: string, now = Date.now()): void {
  const set = setById(setId, now)
  if (set) keepNote({ ...set, archivedAt: now }, now)
}

export function restoreSet(setId: string, now = Date.now()): void {
  const set = setById(setId, now)
  if (set) keepNote({ ...set, archivedAt: undefined, restoredAt: now }, now)
}

/** Only the list. The images and their annotations stay. */
export function deleteSet(setId: string): void {
  remove(setId)
  changed()
}

/** Also told about changes in another tab. */
export function subscribeToSets(listener: () => void): () => void {
  const onStorage = ({ key }: StorageEvent) => {
    if (key !== null && !key.startsWith(KEY)) return
    lists.clear()
    listener()
  }
  // Nobody heard what changed before the first one
  if (listeners.size === 0) lists.clear()
  listeners.add(listener)
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', onStorage)
  }
}
