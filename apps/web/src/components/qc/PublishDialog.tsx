import { useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useState } from 'react'
import toast from 'react-hot-toast'
import { Button } from '@/components/ui/button'
import { Modal } from '@/components/ui/Modal'
import { Download } from '@/components/ui/icons'
import { EmptyState, ErrorState } from '@/components/ui/PageState'
import { getApiErrorMessage } from '@/lib/api-error'
import { saveBlob } from '@/lib/export-client'
import { plural } from '@/lib/format'
import { qcClient, type QCSession } from '@/lib/qc-client'
import { storageQuery } from '@/lib/queries'

/** Writes the verdicts of a review into a bucket, or saves the same file on this computer. */
export function PublishDialog({ session, onClose }: { session: QCSession; onClose: () => void }) {
  const navigate = useNavigate()
  const { data: connections, error, isFetching, refetch } = useQuery(storageQuery)
  const [chosen, setChosen] = useState('')
  const [isPublishing, setIsPublishing] = useState(false)
  const target = chosen || connections?.[0]?.id || ''

  const [isDownloading, setIsDownloading] = useState(false)

  const download = async () => {
    setIsDownloading(true)
    try {
      saveBlob(await qcClient.downloadManifest(session.id), `${session.name.replace(/\//g, '_')}-${session.id}.json`)
      onClose()
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'The file could not be downloaded'))
      setIsDownloading(false)
    }
  }
  const downloadButton = (
    <Button variant="outline" onClick={() => void download()} isLoading={isDownloading} disabled={isPublishing}>
      {!isDownloading && <Download />}
      Download the file
    </Button>
  )

  const publish = async () => {
    setIsPublishing(true)
    try {
      const result = await qcClient.publish(session.id, target)
      toast.success(`Published ${plural(result.entries, 'verdict')} to ${result.bucket}/${result.key}`)
      onClose()
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'The verdicts could not be published'))
      setIsPublishing(false)
    }
  }

  return (
    <Modal
      isOpen
      onClose={onClose}
      title="Publish the verdicts"
      description="Writes a JSON file with every verdict into a bucket, or saves the same file on your computer. The images are not changed."
      maxWidth="md"
      blocking={isPublishing}
      footer={
        !!connections?.length && (
          <>
            <div className="mr-auto">{downloadButton}</div>
            <Button variant="ghost" onClick={onClose} disabled={isPublishing}>
              Cancel
            </Button>
            <Button onClick={() => void publish()} isLoading={isPublishing} disabled={isDownloading}>
              Publish
            </Button>
          </>
        )
      }
    >
      {!connections ? (
        error ? (
          <ErrorState title="Could not load the buckets" error={error} onRetry={() => void refetch()} isRetrying={isFetching} action={downloadButton} className="py-4" />
        ) : (
          <div className="skeleton h-10" role="status" aria-label="Loading the buckets" />
        )
      ) : connections.length === 0 ? (
        <EmptyState
          title="No bucket is connected yet"
          className="py-4"
          action={
            <>
              {downloadButton}
              <Button variant="ghost" onClick={() => navigate({ to: '/dashboard/storage' })}>Go to Storage</Button>
            </>
          }
        >
          Download the file, or connect a bucket first and publish from here. Your verdicts are saved.
        </EmptyState>
      ) : (
        <>
          <label htmlFor="publish-to" className="mb-1.5 block text-sm font-medium text-gray-800">
            Bucket
          </label>
          <select id="publish-to" className="field" value={target} onChange={(event) => setChosen(event.target.value)}>
            {connections.map((connection) => (
              <option key={connection.id} value={connection.id}>
                {connection.name}, s3://{connection.bucket}
                {connection.prefix && `/${connection.prefix}`}
              </option>
            ))}
          </select>
        </>
      )}
    </Modal>
  )
}
