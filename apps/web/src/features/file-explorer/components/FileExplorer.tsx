import { useCallback, useEffect, useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import toast from 'react-hot-toast'
import ConfirmationModal from '@/components/ConfirmationModal'
import { Button } from '@/components/ui/button'
import { FolderOpen } from '@/components/ui/icons'
import { EmptyState, ErrorState } from '@/components/ui/PageState'
import { getApiErrorMessage } from '@/lib/api-error'
import { plural } from '@/lib/format'
import { cn } from '@/lib/utils'
import { shareApi } from '../api/share'
import { useDirectoryContents, usePrefetchDirectory, fileTreeKeys } from '../hooks/useFileTree'
import { useFileSelectionStore } from '../stores/fileSelectionStore'
import { FileTree } from './FileTree'
import { BreadcrumbNav } from './BreadcrumbNav'
import { FileExplorerToolbar } from './FileExplorerToolbar'
import { UploadModal } from './upload/UploadModal'
import type { FileExplorerProps } from '../types'

export function FileExplorer({
  selectionMode = 'multiple',
  isPicker = false,
  initialPath = '',
  className,
}: FileExplorerProps) {
  const [isUploadModalOpen, setUploadModalOpen] = useState(false)
  const [pathsToDelete, setPathsToDelete] = useState<string[]>([])
  const { currentPath, setCurrentPath, getSelectedPaths, toggleExpand, selectAll, clearSelection } =
    useFileSelectionStore()
  const selectedPathSet = useFileSelectionStore((state) => state.selectedPaths)
  const queryClient = useQueryClient()

  useEffect(() => {
    if (initialPath) setCurrentPath(initialPath)
  }, [initialPath, setCurrentPath])

  const { data, error, isFetching, refetch } = useDirectoryContents(currentPath)
  const prefetch = usePrefetchDirectory()

  // Only the entries directly in this folder, not anything nested
  const folderPaths = useMemo(() => (data?.items ?? []).map((item) => item.path), [data])
  const allInFolderSelected = folderPaths.length > 0 && folderPaths.every((path) => selectedPathSet.has(path))

  const handleSelectAllInFolder = useCallback(() => selectAll(folderPaths), [folderPaths, selectAll])
  const handleRefresh = useCallback(
    () => void queryClient.invalidateQueries({ queryKey: fileTreeKeys.all }),
    [queryClient]
  )

  const handleDelete = async () => {
    try {
      const result = await shareApi.deletePaths(pathsToDelete)
      if (result.deleted.length > 0) toast.success(`Deleted ${plural(result.deleted.length, 'item')}`)
      if (result.failed.length > 0) {
        const [first] = result.failed
        toast.error(`${plural(result.failed.length, 'item')} could not be deleted. ${first.path}: ${first.error}`)
      }
      clearSelection()
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'The files could not be deleted'))
    }
    handleRefresh()
  }

  return (
    <div className={cn('flex h-full flex-col overflow-hidden rounded-xl border border-gray-200 bg-white', className)}>
      <FileExplorerToolbar
        currentPath={currentPath}
        isPicker={isPicker}
        isRefreshing={isFetching}
        onRefresh={handleRefresh}
        onUpload={() => setUploadModalOpen(true)}
        onSelectAllInFolder={handleSelectAllInFolder}
        onClearSelection={clearSelection}
        onDeleteSelected={() => setPathsToDelete(getSelectedPaths())}
        selectedCount={selectedPathSet.size}
        folderItemCount={folderPaths.length}
        allInFolderSelected={allInFolderSelected}
      />
      <BreadcrumbNav currentPath={currentPath} onNavigate={setCurrentPath} />
      <div className="flex-1 overflow-auto">
        {data && data.items.length > 0 ? (
          <FileTree
            items={data.items}
            currentPath={currentPath}
            selectionMode={selectionMode}
            onToggleExpand={toggleExpand}
            onNavigate={setCurrentPath}
            onMouseEnterFolder={prefetch}
          />
        ) : data ? (
          <EmptyState
            icon={FolderOpen}
            title="This folder is empty"
            action={
              !isPicker && (
                <Button type="button" onClick={() => setUploadModalOpen(true)}>
                  Upload images here
                </Button>
              )
            }
          />
        ) : error ? (
          <ErrorState
            title="Could not open this folder"
            error={error}
            onRetry={() => void refetch()}
            isRetrying={isFetching}
          />
        ) : (
          <div role="status" aria-label="Loading the folder" className="space-y-3 p-4">
            {[40, 56, 32, 48, 36].map((width, index) => (
              <div key={index} className="skeleton h-4" style={{ width: `${width}%` }} />
            ))}
          </div>
        )}
      </div>

      {!isPicker && (
        <>
          {isUploadModalOpen && (
            <UploadModal onClose={() => setUploadModalOpen(false)} initialDestination={currentPath} />
          )}
          <ConfirmationModal
            isOpen={pathsToDelete.length > 0}
            onClose={() => setPathsToDelete([])}
            onConfirm={handleDelete}
            title={`Delete ${plural(pathsToDelete.length, 'item')}?`}
            message="Folders are deleted with everything in them, and tasks that use these images can no longer show them. This cannot be undone."
            confirmText="Delete"
            isDangerous
          />
        </>
      )}
    </div>
  )
}
