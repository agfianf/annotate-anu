import { create } from 'zustand'
import { getAncestorPaths, getParentPath, isChildOf } from '../utils/pathUtils'
import { without, type Selection } from '../utils/selection'

interface FileSelectionState {
  /** What is chosen, across all folders. */
  selection: Selection
  /** Only the paths of it, for the server. */
  selectedPaths: ReadonlySet<string>
  /** Folders that show what is in them in the list of folders */
  expandedPaths: ReadonlySet<string>
  /** The open folder */
  currentPath: string

  setSelection: (selection: Selection) => void
  clearSelection: () => void
  toggleExpand: (path: string) => void
  setCurrentPath: (path: string) => void
  /** Opens a folder and shows it in the list of folders. */
  openFolder: (path: string) => void
  /** Forgets what was deleted. When the open folder was, the one around it opens. */
  forget: (paths: string[]) => void
}

const selectionOf = (selection: Selection) => ({ selection, selectedPaths: new Set(selection.keys()) })

export const useFileSelectionStore = create<FileSelectionState>()((set) => ({
  ...selectionOf(new Map()),
  expandedPaths: new Set(),
  currentPath: '',

  setSelection: (selection) => set(selectionOf(selection)),
  clearSelection: () => set(selectionOf(new Map())),

  toggleExpand: (path) =>
    set(({ expandedPaths }) => {
      const next = new Set(expandedPaths)
      if (!next.delete(path)) next.add(path)
      return { expandedPaths: next }
    }),

  setCurrentPath: (currentPath) => set({ currentPath }),

  openFolder: (path) =>
    set(({ expandedPaths }) => ({ currentPath: path, expandedPaths: new Set([...expandedPaths, ...getAncestorPaths(path), path]) })),

  forget: (paths) =>
    set(({ selection, expandedPaths, currentPath }) => {
      const isGone = (path: string) => paths.some((gone) => path === gone || isChildOf(path, gone))
      const lost = paths.find((gone) => currentPath === gone || isChildOf(currentPath, gone))
      return {
        ...selectionOf(without(selection, paths)),
        expandedPaths: new Set([...expandedPaths].filter((path) => !isGone(path))),
        currentPath: lost === undefined ? currentPath : (getParentPath(lost) ?? ''),
      }
    }),
}))
