import { memo, useState } from 'react'
import { RefreshCw, Upload, FolderPlus, CheckSquare, Square, Trash2 } from '@/components/ui/icons'
import { Button } from '@/components/ui/button'
import { plural } from '@/lib/format'
import { validateFolderPath } from '../utils/validation'
import { PathAutocomplete } from './PathAutocomplete'
import { shareApi } from '../api/share'
import toast from 'react-hot-toast'
import { getApiErrorMessage } from '@/lib/api-error'

interface FileExplorerToolbarProps {
  currentPath: string
  /** Only selecting, no changes to the files. */
  isPicker: boolean
  isRefreshing: boolean
  onRefresh: () => void
  onUpload: () => void
  onSelectAllInFolder: () => void
  onClearSelection: () => void
  onDeleteSelected: () => void
  selectedCount: number
  folderItemCount: number
  allInFolderSelected: boolean
}

export const FileExplorerToolbar = memo(function FileExplorerToolbar({
  currentPath,
  isPicker,
  isRefreshing,
  onRefresh,
  onUpload,
  onSelectAllInFolder,
  onClearSelection,
  onDeleteSelected,
  selectedCount,
  folderItemCount,
  allInFolderSelected,
}: FileExplorerToolbarProps) {
  const [showNewFolder, setShowNewFolder] = useState(false)
  const [newFolderName, setNewFolderName] = useState('')
  const [isCreating, setIsCreating] = useState(false)
  const validation = newFolderName ? validateFolderPath(newFolderName) : { valid: true }

  const closeNewFolder = () => {
    setShowNewFolder(false)
    setNewFolderName('')
  }

  const handleCreateFolder = async () => {
    if (!newFolderName.trim() || !validation.valid) return
    setIsCreating(true)
    try {
      const result = await shareApi.createNestedDirectories(currentPath, newFolderName.trim())
      if (result.created.length > 0) {
        toast.success('Folder created')
        closeNewFolder()
        onRefresh()
      } else {
        toast.error('A folder with this name is already here')
      }
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'The folder could not be created'))
    } finally {
      setIsCreating(false)
    }
  }

  return (
    <div className="border-b border-gray-200 px-3 py-2">
      <div className="flex flex-wrap items-center gap-1.5">
        {!isPicker && (
          <>
            <Button type="button" size="sm" onClick={onUpload}>
              <Upload />
              Upload
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-expanded={showNewFolder}
              onClick={() => (showNewFolder ? closeNewFolder() : setShowNewFolder(true))}
            >
              <FolderPlus />
              New folder
            </Button>
          </>
        )}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={allInFolderSelected ? onClearSelection : onSelectAllInFolder}
          disabled={folderItemCount === 0}
        >
          {allInFolderSelected ? <CheckSquare /> : <Square />}
          {allInFolderSelected ? 'Select none' : 'Select all'}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={onRefresh}
          aria-label="Refresh"
          title="Refresh"
        >
          <RefreshCw className={isRefreshing ? 'animate-spin' : ''} />
        </Button>
        {selectedCount > 0 && (
          <div className="ml-auto flex items-center gap-1.5">
            <span className="text-sm text-gray-700" aria-live="polite">
              {plural(selectedCount, 'item')} selected
            </span>
            {!isPicker && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="text-red-600 hover:bg-red-50 hover:text-red-700"
                onClick={onDeleteSelected}
              >
                <Trash2 />
                Delete
              </Button>
            )}
          </div>
        )}
      </div>

      {showNewFolder && (
        <form
          className="mt-2 flex flex-wrap items-start gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            void handleCreateFolder()
          }}
        >
          <div className="w-72 max-w-full">
            <PathAutocomplete
              value={newFolderName}
              onChange={setNewFolderName}
              placeholder="folder or folder/subfolder"
              label="Name of the new folder"
              _mode="create"
              disabled={isCreating}
              className="field !py-1.5 text-sm"
            />
            {!validation.valid && (
              <p role="alert" className="mt-1 text-xs text-red-700">
                {validation.error}
              </p>
            )}
          </div>
          <Button type="submit" size="sm" disabled={!newFolderName.trim() || !validation.valid} isLoading={isCreating}>
            Create folder
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={closeNewFolder}>
            Cancel
          </Button>
        </form>
      )}
    </div>
  )
})
