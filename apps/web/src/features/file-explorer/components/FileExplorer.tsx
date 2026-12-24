import { useMemo } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { CheckSquare, FolderOpen, RefreshCw, Square } from '@/components/ui/icons'
import { EmptyState, ErrorState } from '@/components/ui/PageState'
import { plural } from '@/lib/format'
import { cn } from '@/lib/utils'
import { useDirectoryContents, usePrefetchDirectory, fileTreeKeys } from '../hooks/useFileTree'
import { useSelectionActions } from '../hooks/useSelectionActions'
import { useFileSelectionStore } from '../stores/fileSelectionStore'
import type { FileExplorerProps } from '../types'
import { foldersAround, isChosen } from '../utils/selection'
import { BreadcrumbNav } from './BreadcrumbNav'
import { FileTree } from './FileTree'

/** A list of folders and files to pick from, for a dialog. The selection is read from the store. */
export function FileExplorer({ className }: FileExplorerProps) {
  const { currentPath, setCurrentPath, toggleExpand, selection } = useFileSelectionStore()
  const { choose, unchoose } = useSelectionActions()
  const queryClient = useQueryClient()
  const { data, error, isFetching, refetch } = useDirectoryContents(currentPath)
  const prefetch = usePrefetchDirectory()

  // Only the entries directly in this folder, not anything nested
  const items = data?.items ?? []
  const areAllSelected = items.length > 0 && items.every(({ path }) => isChosen(selection, path))
  const around = useMemo(() => foldersAround(selection), [selection])

  return (
    // Contained, because a dialog with a fieldset would otherwise grow as wide as the longest name in the list.
    <div className={cn('flex h-full flex-col overflow-hidden rounded-xl border border-gray-200 bg-white [contain:inline-size]', className)}>
      <div className="flex shrink-0 flex-wrap items-center gap-x-2 border-b border-gray-200 py-1.5 pl-3 pr-1.5">
        <BreadcrumbNav currentPath={currentPath} onNavigate={setCurrentPath} className="flex-1 basis-40" />
        <div className="ml-auto flex items-center gap-1">
          {selection.size > 0 && (
            <span className="text-sm tabular-nums text-gray-700" aria-live="polite">
              {plural(selection.size, 'item')} selected
            </span>
          )}
          <Button type="button" variant="ghost" size="sm" className="h-8" onClick={() => (areAllSelected ? unchoose(items) : choose(items))} disabled={items.length === 0}>
            {areAllSelected ? <CheckSquare /> : <Square />}
            {areAllSelected ? 'Select none' : 'Select all'}
          </Button>
          <Button type="button" variant="ghost" size="icon" className="size-8" onClick={() => void queryClient.invalidateQueries({ queryKey: fileTreeKeys.all })} aria-label="Refresh" title="Refresh">
            <RefreshCw className={isFetching ? 'animate-spin motion-reduce:animate-none' : ''} />
          </Button>
        </div>
      </div>
      <div className="flex-1 overflow-auto">
        {items.length > 0 ? (
          <FileTree items={items} around={around} onToggleExpand={toggleExpand} onNavigate={setCurrentPath} onMouseEnterFolder={prefetch} />
        ) : data ? (
          <EmptyState icon={FolderOpen} title="This folder is empty" />
        ) : error ? (
          <ErrorState title="Could not open this folder" error={error} onRetry={() => void refetch()} isRetrying={isFetching} />
        ) : (
          <div role="status" aria-label="Loading the folder" className="space-y-3 p-4">
            {[40, 56, 32, 48, 36].map((width) => (
              <div key={width} className="skeleton h-4" style={{ width: `${width}%` }} />
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
