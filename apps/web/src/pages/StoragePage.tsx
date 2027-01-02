/** The second half of Files: the S3 buckets this install can read from and publish to. */

import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import toast from 'react-hot-toast'
import ConfirmationModal from '@/components/ConfirmationModal'
import { columns, lastCell, middleCell } from '@/components/models/columns'
import { StateDot } from '@/components/ui/StateDot'
import { AddBucketDialog } from '@/components/storage/AddBucketDialog'
import { BucketBrowser } from '@/components/storage/BucketBrowser'
import { FilesTabs } from '@/components/storage/FilesTabs'
import { ActionsMenu } from '@/components/ui/ActionsMenu'
import { Button } from '@/components/ui/button'
import { Database, Plus, RefreshCw, Trash2 } from '@/components/ui/icons'
import { PageHeader } from '@/components/ui/PageHeader'
import { EmptyState, ErrorState } from '@/components/ui/PageState'
import { PanelStrip, rowClass } from '@/components/ui/Panel'
import { usePageTitle } from '@/hooks/usePageTitle'
import { getApiErrorMessage } from '@/lib/api-error'
import { storageQuery } from '@/lib/queries'
import { storageClient, type StorageConnection } from '@/lib/storage-client'
import { cn } from '@/lib/utils'

const isHealthy = (connection: StorageConnection) => !!connection.last_status?.toLowerCase().includes('reachable')

/** What is read of the bucket, unless its name says that already. */
const placeOf = ({ name, bucket, prefix }: StorageConnection) => (prefix || name !== bucket ? `${bucket}${prefix && `/${prefix}`}` : '')

function Health({ connection, isChecking }: { connection: StorageConnection; isChecking: boolean }) {
  if (isChecking) return <StateDot tone="quiet">Testing</StateDot>
  if (isHealthy(connection)) return <StateDot tone="good">Connected</StateDot>
  return connection.last_status ? <StateDot tone="bad">Not reachable</StateDot> : <StateDot tone="quiet">Not tested</StateDot>
}

export default function StoragePage() {
  usePageTitle('Buckets')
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
      <PageHeader isWide title="Files" tabs={<FilesTabs active="buckets" />}>
        {!!connections?.length && (
          <Button size="sm" onClick={() => setIsAdding(true)}>
            <Plus />
            Connect a bucket
          </Button>
        )}
      </PageHeader>

      {!connections ? (
        <div>
          {error ? (
            <ErrorState title="Could not load the buckets" error={error} onRetry={() => void refetch()} isRetrying={isFetching} />
          ) : (
            <div role="status" aria-label="Loading the buckets" className="space-y-3 px-4 py-5 sm:px-6">
              <div className="skeleton h-5 w-48" />
              <div className="skeleton h-4 w-72" />
            </div>
          )}
        </div>
      ) : connections.length === 0 ? (
        <EmptyState icon={Database} title="No buckets connected" action={<Button onClick={() => setIsAdding(true)}>Connect a bucket</Button>}>
          Connect S3 or MinIO to import images from there and to publish review results. You need the name of the bucket and an access key. The images under “On this server” need neither.
        </EmptyState>
      ) : (
        <div className="max-w-[1440px] border-b border-rule min-[1440px]:border-r">
          <PanelStrip className={cn(columns, 'max-md:hidden')}>
            {['Bucket', 'Address', 'Status'].map((name) => (
              <span key={name} aria-hidden="true" className="type-column text-gray-600">
                {name}
              </span>
            ))}
          </PanelStrip>
          <ul aria-label="Buckets">
            {connections.map((connection) => (
              <li key={connection.id} className={cn(rowClass, columns)}>
                <div className="min-w-0">
                  <p className="type-name text-gray-900 [overflow-wrap:anywhere]">{connection.name}</p>
                  {placeOf(connection) && <p className="text-xs text-gray-600 [overflow-wrap:anywhere]">{placeOf(connection)}</p>}
                </div>
                <p className={cn(middleCell, 'text-sm text-gray-900 [overflow-wrap:anywhere]')}>{connection.endpoint_url || 'Amazon S3'}</p>
                <div className={middleCell}>
                  <Health connection={connection} isChecking={checkingId === connection.id} />
                </div>
                <div className={lastCell}>
                  <Button variant="open" size="sm" className="min-w-22" onClick={() => setBrowsing(connection)} aria-label={`Browse ${connection.name}`}>
                    Browse
                  </Button>
                  <ActionsMenu
                    label={`Actions for ${connection.name}`}
                    items={[
                      { icon: <RefreshCw />, name: 'Test', onClick: () => void check(connection) },
                      { icon: <Trash2 />, name: 'Disconnect', isDanger: true, onClick: () => setToRemove(connection) },
                    ]}
                  />
                </div>
                {!isHealthy(connection) && connection.last_status && <p className="col-span-full text-sm text-red-700 [overflow-wrap:anywhere]">{connection.last_status}</p>}
              </li>
            ))}
          </ul>
        </div>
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
    </div>
  )
}
