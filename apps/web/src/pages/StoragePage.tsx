/** The S3 buckets this install can read from and publish to. */

import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import toast from 'react-hot-toast'
import ConfirmationModal from '@/components/ConfirmationModal'
import { AddBucketDialog } from '@/components/storage/AddBucketDialog'
import { BucketBrowser } from '@/components/storage/BucketBrowser'
import { Button } from '@/components/ui/button'
import { Database, FolderOpen, Plus, RefreshCw, Trash2 } from '@/components/ui/icons'
import { PageBody, PageHeader } from '@/components/ui/PageHeader'
import { EmptyState, ErrorState } from '@/components/ui/PageState'
import { getApiErrorMessage } from '@/lib/api-error'
import { storageQuery } from '@/lib/queries'
import { storageClient, type StorageConnection } from '@/lib/storage-client'
import { cn } from '@/lib/utils'

const isHealthy = (connection: StorageConnection) => !!connection.last_status?.toLowerCase().includes('reachable')

export default function StoragePage() {
  const queryClient = useQueryClient()
  const { data: connections, error, isFetching, refetch } = useQuery(storageQuery)
  const [isAdding, setIsAdding] = useState(false)
  const [checkingId, setCheckingId] = useState<string | null>(null)
  const [toRemove, setToRemove] = useState<StorageConnection | null>(null)
  const [browsing, setBrowsing] = useState<StorageConnection | null>(null)
  const reload = () => void queryClient.invalidateQueries({ queryKey: storageQuery.queryKey })

  const check = async (connection: StorageConnection) => {
    setCheckingId(connection.id)
    try {
      const result = await storageClient.check(connection.id)
      if (result.healthy) toast.success(`${connection.name} answers`)
      else toast.error(`${connection.name}: ${result.status}`)
      reload()
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'The bucket could not be tested'))
    } finally {
      setCheckingId(null)
    }
  }

  const remove = async (connection: StorageConnection) => {
    try {
      await storageClient.remove(connection.id)
      toast.success(`${connection.name} was disconnected`)
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'The bucket could not be disconnected'))
    }
    reload()
  }

  return (
    <div>
      <PageHeader title="Storage" description="S3 and MinIO buckets, to import images from and to publish review results to.">
        {!!connections?.length && (
          <Button size="sm" onClick={() => setIsAdding(true)}>
            <Plus />
            Connect a bucket
          </Button>
        )}
      </PageHeader>
      <PageBody>

      {!connections ? (
        <div className="surface">
          {error ? (
            <ErrorState title="Could not load the buckets" error={error} onRetry={() => void refetch()} isRetrying={isFetching} />
          ) : (
            <div role="status" aria-label="Loading the buckets" className="space-y-3 p-5">
              <div className="skeleton h-5 w-48" />
              <div className="skeleton h-4 w-72" />
            </div>
          )}
        </div>
      ) : connections.length === 0 ? (
        <div className="surface">
          <EmptyState
            icon={Database}
            title="No buckets connected"
            action={<Button onClick={() => setIsAdding(true)}>Connect a bucket</Button>}
          >
            You need the name of the bucket and an access key. Images on this server do not need one: they are under Files.
          </EmptyState>
        </div>
      ) : (
        <ul className="surface divide-y divide-gray-100">
          {connections.map((connection) => (
            <li key={connection.id} className="flex flex-wrap items-center gap-x-4 gap-y-3 px-4 py-4">
              <div className="min-w-0 flex-1 basis-64">
                <p className="flex items-center gap-2 text-sm font-semibold text-gray-900">
                  {connection.name}
                  <span
                    className={cn(
                      'rounded-full px-2 py-0.5 text-xs font-medium',
                      isHealthy(connection) ? 'bg-success-100 text-success-800' : 'bg-amber-100 text-amber-900'
                    )}
                  >
                    {isHealthy(connection) ? 'Connected' : connection.last_status ? 'Not reachable' : 'Not tested'}
                  </span>
                </p>
                <p className="mt-0.5 truncate text-sm text-gray-700">
                  s3://{connection.bucket}
                  {connection.prefix && `/${connection.prefix}`} on {connection.endpoint_url || 'Amazon S3'}
                </p>
                {!isHealthy(connection) && connection.last_status && (
                  <p className="mt-0.5 text-sm text-amber-800 [overflow-wrap:anywhere]">{connection.last_status}</p>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                <Button variant="outline" size="sm" onClick={() => setBrowsing(connection)}>
                  <FolderOpen />
                  Browse
                </Button>
                <Button variant="ghost" size="sm" onClick={() => void check(connection)} disabled={checkingId === connection.id}>
                  <RefreshCw className={checkingId === connection.id ? 'animate-spin' : ''} />
                  Test
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="hover:bg-red-50 hover:text-red-700"
                  onClick={() => setToRemove(connection)}
                  aria-label={`Disconnect ${connection.name}`}
                  title="Disconnect"
                >
                  <Trash2 />
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {isAdding && <AddBucketDialog onClose={() => setIsAdding(false)} onAdded={reload} />}
      {browsing && <BucketBrowser connection={browsing} onClose={() => setBrowsing(null)} />}
      <ConfirmationModal
        isOpen={toRemove !== null}
        onClose={() => setToRemove(null)}
        onConfirm={() => (toRemove ? remove(toRemove) : undefined)}
        title={`Disconnect ${toRemove?.name}?`}
        message="AnnotateANU forgets the address and the keys. Nothing in the bucket is changed or deleted."
        confirmText="Disconnect"
        isDangerous
      />
      </PageBody>
    </div>
  )
}
