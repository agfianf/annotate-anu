/** Sets of versions 0.9.0 and 0.10.0, which were only in the browser they were made in. They can be moved to the project, and no new ones are made here. */

import { nameOf, shortened } from './annotate-set.ts'

const KEY = 'annotate-set:'
const OPENED_KEY = 'annotate-set-opened:'
/** One that nobody put into the archive was kept this long. */
const KEPT_FOR_MS = 14 * 24 * 60 * 60_000

export interface BrowserSet {
  key: string
  /** As long as the server takes it, like `why`. */
  name: string
  /** With the reasons of images that were added later. The server takes one for all images that are moved together. */
  why: string
  explore: Record<string, unknown>
  isArchived: boolean
  imageIds: string[]
  matches: Record<string, string[]>
  opened: string[]
}

interface Stored {
  projectId: string
  name: string
  why: string
  createdAt: number
  archivedAt?: number
  restoredAt?: number
  /** How many images were added later. */
  added?: number
  explore?: Record<string, unknown>
  entries: Array<{ jobImageId: string; matches: string[]; /** When it is another one than that of the set. */ why?: string }>
}

function read<T>(key: string): T | null {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') as T | null
  } catch {
    return null
  }
}

/** Each reason once, of the images that have matches. One that was asked for twice has both reasons in one text. */
const reasonsOf = ({ why, entries }: Stored) => [...new Set(entries.filter(({ matches }) => matches?.length > 0).flatMap((entry) => (entry.why ?? why ?? '').split(' or ')))].filter(Boolean).join(' or ')

/** The oldest first, so that they stand in the same order once they are moved one after the other. */
export function browserSets(projectId: string, now = Date.now()): BrowserSet[] {
  return Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i) ?? '')
    .filter((key) => key.startsWith(KEY))
    .flatMap((key) => {
      const set = read<Stored>(key)
      if (!set || !Array.isArray(set.entries) || set.entries.length === 0 || set.projectId !== projectId) return []
      if (set.archivedAt === undefined && now >= (set.restoredAt ?? set.createdAt) + KEPT_FOR_MS) return []
      const opened = read<unknown>(OPENED_KEY + key.slice(KEY.length))
      return [{ key, set, opened: Array.isArray(opened) ? (opened as string[]) : [] }]
    })
    .sort((a, b) => a.set.createdAt - b.set.createdAt)
    .map(({ key, set, opened }) => ({
      key, opened, name: shortened(nameOf({ name: set.name || 'Selected images', added_count: set.added ?? 0 })), why: shortened(reasonsOf(set)), explore: set.explore ?? {}, isArchived: set.archivedAt !== undefined,
      imageIds: set.entries.map(({ jobImageId }) => jobImageId),
      matches: Object.fromEntries(set.entries.filter(({ matches }) => matches?.length > 0).map(({ jobImageId, matches }) => [jobImageId, matches])),
    }))
}

export function forgetBrowserSet({ key }: BrowserSet): void {
  localStorage.removeItem(key)
  localStorage.removeItem(OPENED_KEY + key.slice(KEY.length))
}
