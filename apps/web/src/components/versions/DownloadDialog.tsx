import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import { Radio } from '@/components/auto-label/Radio'
import { Button } from '@/components/ui/button'
import { Choice } from '@/components/ui/Choice'
import { Modal } from '@/components/ui/Modal'
import { tabClass } from '@/components/ui/tab-class'
import { getApiErrorMessage } from '@/lib/api-error'
import { contentFor, convertedText, downloadName, FORMATS } from '@/lib/dataset-versions'
import { versionsApi, versionsKey, type DatasetVersion, type DownloadContent, type VersionDownload } from '@/lib/dataset-versions-client'
import { downloadExportArtifact, formatFileSize } from '@/lib/export-client'
import { plural } from '@/lib/format'
import { storageClient } from '@/lib/storage-client'
import { cn } from '@/lib/utils'
import { Remark } from './Remark'

interface DownloadDialogProps {
  projectId: number
  version: DatasetVersion
  /** Sending it to a bucket is for those who manage the project. */
  canSend: boolean
  onClose: () => void
}

const CONTENTS: { content: DownloadContent; name: string }[] = [
  { content: 'outlines', name: 'Outlines' },
  { content: 'boxes', name: 'Boxes' },
  { content: 'tags', name: 'Tags as classes' },
]
const section = '-mx-6 border-t border-rule px-6 pt-4'
const question = 'type-name mb-2 text-gray-900'
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Builds the files on the server, and then saves them here or sends them on. Closed, it goes on as long as the page is open. */
export function DownloadDialog({ projectId, version, canSend, onClose }: DownloadDialogProps) {
  const queryClient = useQueryClient()
  const [content, setContent] = useState(() => contentFor(version))
  const [format, setFormat] = useState(FORMATS[content][0].format)
  const [withImages, setWithImages] = useState(true)
  const [connectionId, setConnectionId] = useState<string | null>(null)
  const [step, setStep] = useState<'building' | 'saving' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const isOpen = useRef(true)
  useEffect(() => {
    isOpen.current = true
    return () => {
      isOpen.current = false
    }
  }, [])
  const connections = useQuery({ queryKey: ['storage-connections', 'of-project', projectId], queryFn: () => storageClient.list(projectId), enabled: canSend, staleTime: 30_000 })
  const buckets = (connections.data ?? []).filter(({ is_active }) => is_active)
  const bucket = buckets.find(({ id }) => id === connectionId)
  const hasTags = !!version.kinds.tag
  const hint = convertedText(content, version)

  const run = async () => {
    setError(null)
    setStep('building')
    try {
      let found: VersionDownload = await versionsApi.requestDownload(projectId, version.id, { content, format, with_images: withImages, connection_id: bucket?.id })
      while (found.status === 'pending' || found.status === 'processing') {
        await pause(1_200)
        found = await versionsApi.getDownload(projectId, version.id, found.id)
      }
      if (found.status === 'failed') throw new Error(found.error ?? 'The files could not be built')
      if (bucket) {
        toast.success(`Version ${version.number} is in ${bucket.bucket}`)
      } else {
        setStep('saving')
        await downloadExportArtifact(projectId, found.id, downloadName(version.number, content, format))
      }
      void queryClient.invalidateQueries({ queryKey: versionsKey(projectId) })
      if (isOpen.current) onClose()
    } catch (failure) {
      const text = getApiErrorMessage(failure, failure instanceof Error ? failure.message : 'The version could not be downloaded')
      if (isOpen.current) setError(text)
      else toast.error(text)
      setStep(null)
    }
  }

  return (
    <Modal
      isOpen
      onClose={onClose}
      maxWidth="lg"
      title={`Download version ${version.number}`}
      footer={
        <>
          <p role="status" className="mr-auto min-w-0 flex-1 basis-52 text-xs text-gray-600">
            {step === 'building' ? 'Building the files. You can close this and stay in the app, it goes on.' : step === 'saving' ? 'Saving the file' : 'Always the same annotations, whenever you download it.'}
          </p>
          <Button isLoading={step !== null} disabled={connectionId !== null && !bucket} onClick={() => void run()}>
            {bucket ? 'Send' : 'Download'}
          </Button>
        </>
      }
    >
      <fieldset disabled={step !== null} className={cn('min-w-0 space-y-4 transition-opacity', step !== null && 'opacity-60')}>
        <div role="group" aria-label="What to take" className="-mx-6 -mt-6 flex h-10 gap-5 border-b border-rule bg-band px-6">
          {CONTENTS.map((one) => (
            <button
              key={one.content}
              type="button"
              aria-pressed={content === one.content}
              disabled={one.content === 'tags' && !hasTags}
              title={one.content === 'tags' && !hasTags ? 'No image has a tag in this version' : undefined}
              onClick={() => {
                setContent(one.content)
                setFormat(FORMATS[one.content][0].format)
              }}
              className={cn(tabClass(content === one.content), 'disabled:opacity-50')}
            >
              {one.name}
            </button>
          ))}
        </div>
        {hint && <p className="text-sm text-gray-600">{hint}</p>}

        <div>
          <h3 id="version-format" className={question}>Which format?</h3>
          <div role="radiogroup" aria-labelledby="version-format" className="-mx-3">
            {FORMATS[content].map((one) => (
              <Radio key={one.format} name="version-format" checked={format === one.format} title={one.name} detail={one.detail} onChange={() => setFormat(one.format)} />
            ))}
          </div>
        </div>

        <label className={cn(section, 'flex cursor-pointer items-center gap-3 text-sm font-medium text-gray-900')}>
          <input type="checkbox" checked={withImages} onChange={(event) => setWithImages(event.target.checked)} className="size-4 accent-brand-600" />
          With the image files
          <span className="type-figure ml-auto text-gray-600">{formatFileSize(version.size_bytes)}</span>
        </label>

        {canSend && (
          <div className={section}>
            <h3 className={question}>Where to?</h3>
            <div role="radiogroup" aria-label="Where to" className="-mx-3">
              <Radio name="version-target" checked={connectionId === null} title="This computer" detail="As one ZIP file" onChange={() => setConnectionId(null)} />
              <Radio
                name="version-target"
                checked={connectionId !== null}
                disabled={buckets.length === 0}
                title="A bucket"
                detail={connections.isPending ? 'Looking for connections' : buckets.length === 0 ? 'No connection yet' : buckets.length === 1 ? buckets[0].name : `One of ${plural(buckets.length, 'connection')}`}
                onChange={() => setConnectionId(buckets[0]?.id ?? null)}
              />
            </div>
            {connectionId !== null && buckets.length > 0 && (
              <div className="ml-7 mt-2">
                <Choice isField label="Connection" value={connectionId} onChange={setConnectionId}>
                  {buckets.map(({ id, name, bucket: of }) => <option key={id} value={id}>{name} ({of})</option>)}
                </Choice>
              </div>
            )}
            {connections.isSuccess && buckets.length === 0 && (
              <p className="ml-7 mt-1 text-xs text-gray-600">
                Connect one under <Link to="/dashboard/storage" className="font-medium text-brand-700 hover:underline">Files, Buckets</Link>.
              </p>
            )}
          </div>
        )}
      </fieldset>
      {error && (
        <Remark tone="bad" role="alert" className="mt-4">
          {error}
        </Remark>
      )}
    </Modal>
  )
}
