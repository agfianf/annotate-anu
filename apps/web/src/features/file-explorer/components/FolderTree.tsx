import { useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { useQueries } from '@tanstack/react-query'
import { useVirtualizer } from '@tanstack/react-virtual'
import { flushSync } from 'react-dom'
import { ChevronRight, Folder, FolderOpen } from '@/components/ui/icons'
import { cn } from '@/lib/utils'
import { rangeWith } from '../hooks/rangeWith'
import { directoryQuery, usePrefetchDirectory } from '../hooks/useFileTree'
import { useSelectionActions } from '../hooks/useSelectionActions'
import { useFileSelectionStore } from '../stores/fileSelectionStore'
import type { FileItem } from '../types'
import { getAncestorPaths, getParentPath } from '../utils/pathUtils'
import { foldersAround, stateOf } from '../utils/selection'
import { SelectionCheckbox } from './SelectionCheckbox'

const ROW = 36

interface FolderRow {
  folder: FileItem
  depth: number
  isExpanded: boolean
  isLoading: boolean
  hasFailed: boolean
  /** False for a folder that is known to have no folders in it. */
  canExpand: boolean
}

/** The folders that can be seen, from top to bottom. */
function useFolderRows() {
  const expandedPaths = useFileSelectionStore((state) => state.expandedPaths)
  // A folder that is open in a closed one is not seen, and does not have to be loaded.
  const folders = useMemo(() => ['', ...[...expandedPaths].filter((path) => path && getAncestorPaths(path).every((around) => !around || expandedPaths.has(around)))], [expandedPaths])
  return useQueries({
    queries: folders.map(directoryQuery),
    combine: (results) => {
      const byPath = new Map(folders.map((path, index) => [path, results[index]]))
      const rows: FolderRow[] = []
      const add = (path: string, depth: number) => {
        for (const folder of byPath.get(path)?.data?.items ?? []) {
          if (folder.type !== 'directory') continue
          const result = byPath.get(folder.path)
          const isExpanded = result !== undefined
          rows.push({
            folder,
            depth,
            isExpanded,
            isLoading: isExpanded && result.isPending,
            hasFailed: isExpanded && result.isError && !result.data,
            canExpand: result?.data ? result.data.items.some(({ type }) => type === 'directory') : folder.childrenCount !== 0,
          })
          if (isExpanded) add(folder.path, depth + 1)
        }
      }
      add('', 0)
      return { rows, isPending: results[0].isPending, hasFailed: results[0].isError && !results[0].data }
    },
  })
}

/** All folders of the file share, with the open one marked. Choosing a folder chooses everything in it. */
export function FolderTree({ onOpen }: { onOpen: (path: string) => void }) {
  const view = useRef<HTMLDivElement>(null)
  const { rows, isPending, hasFailed } = useFolderRows()
  const { currentPath, selection, toggleExpand } = useFileSelectionStore()
  const around = useMemo(() => foldersAround(selection), [selection])
  const { toggle } = useSelectionActions()
  const prefetch = usePrefetchDirectory()
  const stopPrefetch = useRef<(() => void) | null>(null)

  const [focused, setFocused] = useState<string | null>(null)
  const find = (path: string | null) => rows.findIndex(({ folder }) => folder.path === path)
  const tabStop = Math.max(find(focused) >= 0 ? find(focused) : find(currentPath), 0)

  // eslint-disable-next-line react-hooks/incompatible-library -- TanStack Virtual's functions cannot be memoized. The React Compiler is not part of this build, and nothing here hands them to a memoized child.
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => view.current,
    estimateSize: () => ROW,
    getItemKey: (index) => rows[index].folder.path,
    overscan: 8,
    rangeExtractor: rangeWith(tabStop),
    useFlushSync: false,
  })

  const focus = (index: number) => {
    if (!rows[index]) return
    flushSync(() => setFocused(rows[index].folder.path))
    virtualizer.scrollToIndex(index)
    view.current?.querySelector<HTMLElement>('[role="treeitem"][tabindex="0"]')?.focus({ preventScroll: true })
  }

  const onKeyDown = (event: KeyboardEvent) => {
    const row = rows[tabStop]
    if (!row || event.altKey || event.ctrlKey || event.metaKey) return
    const { folder, isExpanded, canExpand } = row
    if (event.key === 'ArrowDown') focus(tabStop + 1)
    else if (event.key === 'ArrowUp') focus(tabStop - 1)
    else if (event.key === 'Home') focus(0)
    else if (event.key === 'End') focus(rows.length - 1)
    else if (event.key === 'ArrowRight') {
      if (canExpand && !isExpanded) toggleExpand(folder.path)
      else if (canExpand) focus(tabStop + 1)
    } else if (event.key === 'ArrowLeft') {
      if (canExpand && isExpanded) toggleExpand(folder.path)
      else focus(find(getParentPath(folder.path)))
    } else if (event.key === 'Enter') onOpen(folder.path)
    else if (event.key === ' ') toggle(folder)
    else return
    event.preventDefault()
  }

  if (isPending) {
    return (
      <div role="status" aria-label="Loading the folders" className="space-y-4 p-4">
        {[56, 72, 48, 64].map((width) => (
          <div key={width} className="skeleton h-4" style={{ width: `${width}%` }} />
        ))}
      </div>
    )
  }
  if (rows.length === 0) return <p className="p-4 text-sm text-gray-600">{hasFailed ? 'The folders could not be loaded' : 'No folders yet'}</p>

  return (
    <div ref={view} className={cn('min-h-0 flex-1 overflow-y-auto', selection.size > 0 && 'max-lg:pb-20')}>
      <div role="tree" aria-label="Folders" onKeyDown={onKeyDown} className="relative" style={{ height: virtualizer.getTotalSize() }}>
        {virtualizer.getVirtualItems().map(({ index, key, start }) => {
          const { folder, depth, isExpanded, isLoading, hasFailed, canExpand } = rows[index]
          const isOpen = folder.path === currentPath
          const state = stateOf(selection, around, folder.path)
          const Icon = isOpen ? FolderOpen : Folder
          return (
            <div
              key={key}
              role="treeitem"
              aria-level={depth + 1}
              aria-expanded={canExpand ? isExpanded : undefined}
              aria-checked={state === 'full' ? true : state === 'partial' ? 'mixed' : false}
              aria-current={isOpen ? 'true' : undefined}
              aria-label={`${folder.name}${folder.childrenCount === undefined ? '' : `, ${folder.childrenCount.toLocaleString()} inside`}`}
              title={folder.name}
              tabIndex={index === tabStop ? 0 : -1}
              onFocus={() => setFocused(folder.path)}
              onClick={() => onOpen(folder.path)}
              onMouseEnter={() => {
                stopPrefetch.current = prefetch(folder.path)
              }}
              onMouseLeave={() => stopPrefetch.current?.()}
              className={cn(
                'group/folder absolute inset-x-0 top-0 flex cursor-pointer items-center gap-2 pr-3.5 text-sm transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-600',
                isOpen ? 'bg-brand-50 font-semibold text-brand-900' : 'text-gray-900 hover:bg-gray-50'
              )}
              style={{ height: ROW, paddingLeft: 8 + depth * 18, transform: `translateY(${start}px)` }}
            >
              {canExpand ? (
                <button
                  type="button"
                  tabIndex={-1}
                  aria-label={isExpanded ? `Close the list of ${folder.name}` : `Show the folders in ${folder.name}`}
                  onClick={(event) => {
                    event.stopPropagation()
                    toggleExpand(folder.path)
                  }}
                  className="grid size-6 shrink-0 place-items-center rounded text-gray-600 hover:bg-gray-900/5"
                >
                  {isLoading ? (
                    <span className="size-3 animate-spin rounded-full border border-gray-400 border-t-transparent motion-reduce:animate-none" />
                  ) : (
                    <ChevronRight className={cn('size-3.5 transition-transform duration-150 motion-reduce:transition-none', isExpanded && 'rotate-90')} />
                  )}
                </button>
              ) : (
                <span className="size-6 shrink-0" />
              )}
              {/* The check box takes the place of the icon where it is needed: under the pointer, in focus, once chosen, and on touch. */}
              <span
                className="grid size-4 shrink-0 place-items-center"
                // A click leaves the focus where it is: the box is gone again once the pointer is.
                onMouseDown={(event) => event.preventDefault()}
              >
                <Icon className={cn('size-4 text-brand-600', state === 'none' ? 'group-hover/folder:hidden group-focus-visible/folder:hidden pointer-coarse:hidden' : 'hidden')} />
                <SelectionCheckbox
                  state={state}
                  onChange={() => toggle(folder)}
                  tabIndex={-1}
                  label={`Select ${folder.name} with everything in it`}
                  className={cn(state === 'none' && 'hidden group-hover/folder:flex group-focus-visible/folder:flex pointer-coarse:flex')}
                />
              </span>
              <span className="min-w-0 flex-1 truncate">{folder.name}</span>
              {hasFailed ? (
                <span className="text-xs font-normal text-red-700">Not available</span>
              ) : (
                folder.childrenCount !== undefined && <span className="text-xs font-normal tabular-nums text-gray-600">{folder.childrenCount.toLocaleString()}</span>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
