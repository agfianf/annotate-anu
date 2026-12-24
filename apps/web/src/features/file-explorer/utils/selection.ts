/**
 * What is chosen in the file share. A chosen folder stands for everything in it, so no chosen path ever lies inside another one.
 * Choosing every image of a folder is not the same as choosing the folder: deleting the images leaves the folder.
 */

import type { FileItem, SelectionState } from '../types'
import { getAncestorPaths } from './pathUtils.ts'

export type Choice = Pick<FileItem, 'path' | 'type'>
export type Selection = ReadonlyMap<string, FileItem['type']>
/** What a folder holds, or undefined while that is not known. */
export type ListingOf = (folder: string) => readonly Choice[] | undefined

export const isChosen = (selection: Selection, path: string): boolean =>
  selection.has(path) || getAncestorPaths(path).some((folder) => selection.has(folder))

export function choose(selection: Selection, items: readonly Choice[]): Selection {
  const next = new Map(selection)
  for (const { path, type } of items) next.set(path, type)
  for (const path of [...next.keys()]) {
    if (getAncestorPaths(path).some((folder) => next.has(folder))) next.delete(path)
  }
  return next
}

/** The folders whose contents are not known yet and are needed to take these out: from each up to the chosen folder around it. */
export function unknownFolders(selection: Selection, items: readonly Choice[], listingOf: ListingOf): string[] {
  const unknown = new Set<string>()
  for (const { path } of items) {
    const folders = getAncestorPaths(path)
    const chosen = folders.findIndex((folder) => selection.has(folder))
    for (const folder of folders.slice(0, chosen + 1)) if (!listingOf(folder)) unknown.add(folder)
  }
  return [...unknown]
}

/** Out of a chosen folder, everything else in it stays chosen. For that its contents have to be known; until then the folder stays as it is. */
export function unchoose(selection: Selection, items: readonly Choice[], listingOf: ListingOf): Selection {
  const next = new Map(selection)
  for (const { path } of items) {
    const folders = getAncestorPaths(path)
    const chosen = folders.findIndex((folder) => next.has(folder))
    if (chosen >= 0) {
      const opened = folders.slice(0, chosen + 1)
      const listings = opened.map(listingOf)
      if (listings.includes(undefined)) continue
      next.delete(opened[chosen])
      opened.forEach((folder, depth) => {
        const inside = depth === 0 ? path : opened[depth - 1]
        for (const item of listings[depth]!) {
          if (item.path !== inside) next.set(item.path, item.type)
        }
      })
    }
    next.delete(path)
  }
  return next
}

/** The selection after dragging over a list from one item to another. `before` is the selection when the drag began, so going back gives up what was gone over. */
export function dragOver(before: Selection, items: readonly Choice[], from: number, to: number, isChoosing: boolean, listingOf: ListingOf): Selection {
  const covered = items.slice(Math.min(from, to), Math.max(from, to) + 1)
  return isChoosing ? choose(before, covered) : unchoose(before, covered, listingOf)
}

/** Every folder with something chosen in it. */
export function foldersAround(selection: Selection): ReadonlySet<string> {
  return new Set([...selection.keys()].flatMap(getAncestorPaths))
}

export function stateOf(selection: Selection, around: ReadonlySet<string>, path: string): SelectionState {
  if (isChosen(selection, path)) return 'full'
  return around.has(path) ? 'partial' : 'none'
}

/** Without these paths and what lies in them, for after they were deleted. */
export function without(selection: Selection, paths: readonly string[]): Selection {
  const gone = new Set(paths)
  return new Map([...selection].filter(([path]) => !gone.has(path) && !getAncestorPaths(path).some((folder) => gone.has(folder))))
}
