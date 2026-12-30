/** The images on the server: folders on the left, the images of the open one as a gallery. Tasks are made from these files. */

import { useQueryClient } from '@tanstack/react-query'
import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import ConfirmationModal from '@/components/ConfirmationModal'
import { Button } from '@/components/ui/button'
import { CheckSquare, Folder, FolderOpen, FolderPlus, RefreshCw, Search, Square, UploadCloud } from '@/components/ui/icons'
import { PageHeader } from '@/components/ui/PageHeader'
import { EmptyState, ErrorState } from '@/components/ui/PageState'
import { Toolbar } from '@/components/ui/Toolbar'
import { BreadcrumbNav, FileGallery, fileTreeKeys, FolderTree, isChosen, NewFolderModal, removeFromListings, SelectionBar, shareApi, UploadModal, useDirectoryContents, useFileSelectionStore, useSelectionActions } from '@/features/file-explorer'
import { getApiErrorMessage } from '@/lib/api-error'
import { plural } from '@/lib/format'
import { cn } from '@/lib/utils'

export default function FileSharePage() {
  const queryClient = useQueryClient()
  const { currentPath, selection, openFolder, clearSelection, forget } = useFileSelectionStore()
  const { choose, unchoose } = useSelectionActions()
  const [dialog, setDialog] = useState<'upload' | 'folder' | null>(null)
  const [pathsToDelete, setPathsToDelete] = useState<string[]>([])
  // Only below 1024 px, where the folders have no place next to the images.
  const [isFoldersOpen, setIsFoldersOpen] = useState(false)
  const [filterText, setFilterText] = useState('')
  const deferredFilter = useDeferredValue(filterText).trim().toLowerCase()
  const searchInput = useRef<HTMLInputElement>(null)
  const foldersButton = useRef<HTMLButtonElement>(null)
  const gallery = useRef<HTMLElement>(null)

  const { data, error, isFetching, refetch } = useDirectoryContents(currentPath)
  const allImages = useMemo(() => (data?.items ?? []).filter(({ type }) => type !== 'directory'), [data])
  const images = useMemo(
    () => (deferredFilter ? allImages.filter(({ name }) => name.toLowerCase().includes(deferredFilter)) : allImages),
    [allImages, deferredFilter]
  )
  const hasFolders = data !== undefined && data.items.length > allImages.length
  const areAllSelected = useMemo(() => images.length > 0 && images.every(({ path }) => isChosen(selection, path)), [images, selection])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented) return
      const target = event.target as HTMLElement | null
      if (target && (target.isContentEditable || target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) return
      if (searchInput.current) {
        event.preventDefault()
        searchInput.current.focus()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const refresh = () => queryClient.invalidateQueries({ queryKey: fileTreeKeys.all })
  const open = (path: string) => {
    setFilterText('')
    openFolder(path)
    // The list goes away, and the focus would go with it.
    if (isFoldersOpen) foldersButton.current?.focus()
    setIsFoldersOpen(false)
  }
  /** The bar goes away with the selection, and the focus would go with it. */
  const focusGallery = () => gallery.current?.querySelector<HTMLElement>('[role="option"][tabindex="0"]')?.focus({ preventScroll: true })

  const deletePaths = async () => {
    try {
      const { deleted, failed } = await shareApi.deletePaths(pathsToDelete)
      if (deleted.length > 0) toast.success(`Deleted ${plural(deleted.length, 'item')}`)
      if (failed.length > 0) toast.error(`${plural(failed.length, 'item')} could not be deleted. ${failed[0].path}: ${failed[0].error}`)
      forget(deleted)
      removeFromListings(queryClient, deleted)
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'The files could not be deleted'))
    }
    // Not waited for: a slow folder would keep the dialog open.
    void refresh()
  }

  const uploadButton = (
    <Button type="button" onClick={() => setDialog('upload')}>
      Upload images here
    </Button>
  )

  return (
    <div className="flex h-[calc(100dvh-65px)] flex-col lg:h-dvh">
      <PageHeader isWide small={currentPath && 'Files'} title={currentPath.split('/').pop() || 'Files'}>
        <Button type="button" variant="outline" size="sm" onClick={() => setDialog('folder')}>
          <FolderPlus />
          <span className="max-sm:sr-only">New folder</span>
        </Button>
        {/* An empty folder offers it in the middle of the page */}
        {(!data || images.length > 0 || hasFolders) && (
          <Button type="button" size="sm" onClick={() => setDialog('upload')}>
            <UploadCloud />
            Upload
          </Button>
        )}
      </PageHeader>

      <div className="flex min-h-0 flex-1 flex-col gap-1.5 p-2">
        <Toolbar className="shrink-0 lg:pl-3">
          <Button ref={foldersButton} type="button" variant="outline" size="sm" className="h-8 lg:hidden" aria-expanded={isFoldersOpen} onClick={() => setIsFoldersOpen(!isFoldersOpen)}>
            <Folder />
            Folders
          </Button>
          <BreadcrumbNav currentPath={currentPath} onNavigate={open} className={cn('max-lg:order-last max-lg:w-full', !currentPath && 'max-lg:hidden')} />
          {data && (
            <span className="shrink-0 px-1 text-sm tabular-nums text-gray-600">
              {deferredFilter ? `${images.length.toLocaleString()} of ${plural(allImages.length, 'image')}` : plural(allImages.length, 'image')}
            </span>
          )}
          <div className="ml-auto flex shrink-0 items-center gap-1.5">
            {allImages.length > 0 && (
              <label className="relative hidden sm:block sm:w-44 lg:w-56">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-gray-500" />
                <input
                  ref={searchInput}
                  type="search"
                  value={filterText}
                  onChange={(event) => setFilterText(event.target.value)}
                  placeholder="Filter images (/)"
                  aria-label="Filter images in this folder"
                  className="field h-8 !py-0 !pl-8 text-xs"
                />
              </label>
            )}
            <Button type="button" variant="outline" size="sm" className="h-8 text-[13px]" disabled={images.length === 0} onClick={() => (areAllSelected ? unchoose(images) : choose(images))}>
              {areAllSelected ? <CheckSquare /> : <Square />}
              {areAllSelected ? 'Select none' : 'Select all'}
            </Button>
            <Button type="button" variant="ghost" size="icon" className="size-8" onClick={() => void refresh()} aria-label="Refresh" title="Refresh">
              <RefreshCw className={isFetching ? 'animate-spin motion-reduce:animate-none' : ''} />
            </Button>
          </div>
        </Toolbar>

        <div className="relative flex min-h-0 flex-1 gap-1.5">
          <aside
            aria-label="Folders"
            className={cn('w-72 shrink-0 flex-col overflow-hidden rounded-xl border border-gray-200 bg-white max-lg:absolute max-lg:inset-0 max-lg:z-20 max-lg:w-auto', isFoldersOpen ? 'flex' : 'hidden lg:flex')}
          >
            <h2 className="flex h-11 shrink-0 items-center border-b border-gray-200 px-3.5 text-sm font-semibold text-gray-900">Folders</h2>
            <FolderTree onOpen={open} />
          </aside>

          <section ref={gallery} aria-label="Images" className="relative min-w-0 flex-1 overflow-hidden rounded-xl bg-white">
            {images.length > 0 ? (
              <FileGallery key={`${currentPath}:${deferredFilter}`} items={images} label={`Images in ${currentPath || 'All files'}`} hasBar={selection.size > 0} onDelete={setPathsToDelete} />
            ) : deferredFilter ? (
              <EmptyState
                icon={Search}
                title={`No image matches “${filterText.trim()}”`}
                action={
                  <Button type="button" variant="outline" onClick={() => setFilterText('')}>
                    Clear filter
                  </Button>
                }
              />
            ) : data ? (
              <EmptyState
                icon={FolderOpen}
                title={hasFolders ? 'The images are in the folders' : 'This folder is empty'}
                action={
                  <>
                    {hasFolders && (
                      <Button type="button" variant="outline" className="lg:hidden" onClick={() => setIsFoldersOpen(true)}>
                        Show the folders
                      </Button>
                    )}
                    {!hasFolders && uploadButton}
                  </>
                }
              >
                {hasFolders ? 'Open one of them to see its images.' : 'Tasks are made from the images you put here.'}
              </EmptyState>
            ) : error ? (
              <ErrorState
                title="Could not open this folder"
                error={error}
                onRetry={() => void refetch()}
                isRetrying={isFetching}
                action={
                  currentPath && (
                    <Button type="button" variant="ghost" onClick={() => open('')}>
                      Go to all files
                    </Button>
                  )
                }
              />
            ) : (
              <div role="status" aria-label="Loading the folder" className="grid grid-cols-2 gap-[7px] p-3 sm:grid-cols-3 xl:grid-cols-4">
                {Array.from({ length: 12 }, (_, index) => (
                  <div key={index} className="skeleton aspect-[1.14] !rounded" />
                ))}
              </div>
            )}
            <SelectionBar
              onDelete={() => {
                focusGallery()
                setPathsToDelete([...selection.keys()])
              }}
              onClear={() => {
                focusGallery()
                clearSelection()
              }}
            />
          </section>
        </div>
      </div>

      {dialog === 'upload' && <UploadModal onClose={() => setDialog(null)} initialDestination={currentPath} />}
      {dialog === 'folder' && <NewFolderModal parent={currentPath} onClose={() => setDialog(null)} onCreated={() => void refresh()} />}
      <ConfirmationModal
        isOpen={pathsToDelete.length > 0}
        onClose={() => setPathsToDelete([])}
        onConfirm={deletePaths}
        title={`Delete ${plural(pathsToDelete.length, 'item')}?`}
        message="Folders are deleted with everything in them, and tasks that use these images can no longer show them. This cannot be undone."
        confirmText="Delete"
        isDangerous
      />
    </div>
  )
}
