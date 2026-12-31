import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Folder, FolderOpen } from '@/components/ui/icons'
import { Modal } from '@/components/ui/Modal'
import { EmptyState, ErrorState } from '@/components/ui/PageState'
import { PanelStrip } from '@/components/ui/Panel'
import { BreadcrumbNav } from '@/features/file-explorer/components/BreadcrumbNav'
import { formatFileSize } from '@/features/file-explorer/utils/format'
import { storageClient, type StorageConnection } from '@/lib/storage-client'

/** Looks into a bucket, folder by folder. */
export function BucketBrowser({ connection, onClose }: { connection: StorageConnection; onClose: () => void }) {
  const [path, setPath] = useState('')
  const { data, error, isFetching, isPlaceholderData, refetch } = useQuery({
    queryKey: ['bucket', connection.id, path],
    queryFn: () => storageClient.browse(connection.id, path),
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  })

  return (
    <Modal isOpen onClose={onClose} title={connection.name} description={connection.bucket !== connection.name && connection.bucket} maxWidth="2xl">
      <div className="-m-6">
        <PanelStrip className="h-auto min-h-10 py-1">
          <BreadcrumbNav currentPath={path} onNavigate={(folder) => setPath(folder && `${folder}/`)} />
        </PanelStrip>
        <div className="h-96 overflow-y-auto" aria-busy={isFetching}>
          {error && !isFetching ? (
            <ErrorState title="Could not open this folder" error={error} onRetry={() => void refetch()} />
          ) : !data ? (
            <div role="status" aria-label="Loading the folder" className="space-y-4 px-6 py-4">
              {[50, 35, 60, 42].map((width) => (
                <div key={width} className="skeleton h-4" style={{ width: `${width}%` }} />
              ))}
            </div>
          ) : data.prefixes.length + data.objects.length === 0 ? (
            <EmptyState icon={FolderOpen} title="This folder is empty" />
          ) : (
            <ul className={`text-sm text-gray-900 ${isPlaceholderData ? 'opacity-60' : ''}`}>
              {data.prefixes.map((prefix) => (
                <li key={prefix} className="border-b border-rule">
                  <button
                    type="button"
                    onClick={() => setPath(prefix)}
                    className="flex min-h-9 w-full items-center gap-2 px-6 py-1.5 text-left transition-colors hover:bg-band focus-visible:-outline-offset-2"
                  >
                    <Folder className="size-4 shrink-0 text-gray-600" />
                    <span className="truncate">{prefix.split('/').filter(Boolean).at(-1)}</span>
                  </button>
                </li>
              ))}
              {data.objects.map((object) => (
                <li key={object.key} className="flex min-h-9 items-center gap-4 border-b border-rule px-6 py-1.5" title={object.key}>
                  <span className="min-w-0 flex-1 truncate">{object.key.split('/').at(-1)}</span>
                  <span className="type-figure text-gray-600">{formatFileSize(object.size)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </Modal>
  )
}
