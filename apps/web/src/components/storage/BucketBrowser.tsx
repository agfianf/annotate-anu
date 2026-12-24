import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { ChevronRight, FolderOpen } from '@/components/ui/icons'
import { Modal } from '@/components/ui/Modal'
import { EmptyState, ErrorState } from '@/components/ui/PageState'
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
  const parts = path.split('/').filter(Boolean)
  const crumb = 'rounded text-gray-700 hover:text-emerald-700 hover:underline'

  return (
    <Modal isOpen onClose={onClose} title={connection.name} maxWidth="2xl">
      <nav aria-label="Folder" className="mb-3 flex flex-wrap items-center gap-1.5 text-sm">
        <button type="button" onClick={() => setPath('')} className={crumb}>
          {connection.bucket}
        </button>
        {parts.map((part, index) => (
          <span key={index} className="flex items-center gap-1.5">
            <ChevronRight className="h-3 w-3 text-gray-500" />
            <button type="button" onClick={() => setPath(`${parts.slice(0, index + 1).join('/')}/`)} className={crumb}>
              {part}
            </button>
          </span>
        ))}
      </nav>
      <div className="h-96 overflow-y-auto rounded-lg border border-gray-200" aria-busy={isFetching}>
        {error && !isFetching ? (
          <ErrorState title="Could not open this folder" error={error} onRetry={() => void refetch()} />
        ) : !data ? (
          <div role="status" aria-label="Loading the folder" className="space-y-3 p-4">
            {[50, 35, 60, 42].map((width) => (
              <div key={width} className="skeleton h-4" style={{ width: `${width}%` }} />
            ))}
          </div>
        ) : data.prefixes.length + data.objects.length === 0 ? (
          <EmptyState icon={FolderOpen} title="This folder is empty" />
        ) : (
          <ul className={`divide-y divide-gray-100 text-sm ${isPlaceholderData ? 'opacity-60' : ''}`}>
            {data.prefixes.map((prefix) => (
              <li key={prefix}>
                <button
                  type="button"
                  onClick={() => setPath(prefix)}
                  className="flex w-full items-center gap-2 px-3 py-2 text-left text-gray-900 transition-colors hover:bg-emerald-50 focus-visible:-outline-offset-2"
                >
                  <FolderOpen className="h-4 w-4 shrink-0 text-emerald-600" />
                  <span className="truncate">{prefix.split('/').filter(Boolean).at(-1)}</span>
                </button>
              </li>
            ))}
            {data.objects.map((object) => (
              <li key={object.key} className="flex items-center gap-2 px-3 py-2 text-gray-900" title={object.key}>
                <span className="min-w-0 flex-1 truncate">{object.key.split('/').at(-1)}</span>
                <span className="text-xs tabular-nums text-gray-600">
                  {Math.ceil(object.size / 1024).toLocaleString()} KB
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Modal>
  )
}
