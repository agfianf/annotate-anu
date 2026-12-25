import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import { Radio } from '@/components/auto-label/Radio'
import { Choice } from '@/components/project-config/ListParts'
import { Button } from '@/components/ui/button'
import { AlertTriangle, Download, UploadCloud } from '@/components/ui/icons'
import { Modal } from '@/components/ui/Modal'
import { getApiErrorMessage } from '@/lib/api-error'
import { contentFor, convertedText, downloadName, FORMATS } from '@/lib/dataset-versions'
import { versionsApi, versionsKey, type DatasetVersion, type DownloadContent, type VersionDownload } from '@/lib/dataset-versions-client'
import { downloadExportArtifact, formatFileSize } from '@/lib/export-client'
import { plural } from '@/lib/format'
import { storageClient } from '@/lib/storage-client'
import { cn } from '@/lib/utils'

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
const heading = 'text-sm font-semibold text-gray-900'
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
          <p role="status" className="mr-auto min-w-0 flex-1 basis-52 text-xs leading-4 text-gray-600">
            {step === 'building' ? 'Building the files. You can close this and stay in the app, it goes on.' : step === 'saving' ? 'Saving the file' : 'Always the same labels, whenever you download it.'}
          </p>
          <Button className="h-9 px-[13px]" isLoading={step !== null} disabled={connectionId !== null && !bucket} onClick={() => void run()}>
            {step === null && (bucket ? <UploadCloud /> : <Download />)}
            {bucket ? 'Send' : 'Download'}
          </Button>
        </>
      }
    >
      <fieldset disabled={step !== null} className={cn('min-w-0 transition-opacity', step !== null && 'opacity-60')}>
        <div role="group" aria-label="What to take" className="flex gap-0.5 rounded-lg bg-tint/5 p-[3px] dark:bg-canvas">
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
              className={cn('h-8 flex-1 whitespace-nowrap rounded-md px-2 text-[13px] font-medium transition-colors disabled:opacity-50', content === one.content ? 'bg-white text-brand-700 shadow-sm dark:bg-gray-200' : 'text-gray-600 enabled:hover:bg-white/60 enabled:hover:text-gray-900')}
            >
              {one.name}
            </button>
          ))}
        </div>
        {hint && <p className="mt-2 text-xs leading-4 text-gray-600">{hint}</p>}

        <h3 id="version-format" className={cn(heading, 'mb-1.5 mt-3.5')}>Format</h3>
        <div role="radiogroup" aria-labelledby="version-format" className="-mx-[11px]">
          {FORMATS[content].map((one) => (
            <Radio key={one.format} name="version-format" checked={format === one.format} title={one.name} detail={one.detail} onChange={() => setFormat(one.format)} />
          ))}
        </div>

        <label className="mt-3 flex min-h-11 cursor-pointer items-center gap-[11px] border-y border-gray-200 text-sm font-medium text-gray-900">
          <input type="checkbox" checked={withImages} onChange={(event) => setWithImages(event.target.checked)} className="size-4 accent-brand-600" />
          With the image files
          <span className="ml-auto text-xs font-normal tabular-nums text-gray-600">{formatFileSize(version.size_bytes)}</span>
        </label>

        {canSend && (
          <>
            <h3 className={cn(heading, 'mb-2 mt-3.5')}>Where to</h3>
            <div role="radiogroup" aria-label="Where to" className="grid grid-cols-2 gap-2">
              {[
                { name: 'This computer', detail: 'As one ZIP file', icon: Download, isChosen: connectionId === null, choose: () => setConnectionId(null), isOff: false },
                {
                  name: 'A bucket',
                  detail: connections.isPending ? 'Looking for connections' : buckets.length === 0 ? 'No connection yet' : buckets.length === 1 ? buckets[0].name : `One of ${plural(buckets.length, 'connection')}`,
                  icon: UploadCloud, isChosen: connectionId !== null, choose: () => setConnectionId(buckets[0]?.id ?? null), isOff: buckets.length === 0,
                },
              ].map(({ name, detail, icon: Icon, isChosen, choose, isOff }) => (
                <label key={name} className={cn('flex min-w-0 items-center gap-3 rounded-lg border px-3 py-2.5 transition-colors has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-brand-600', isChosen ? 'border-brand-500 bg-brand-50' : 'border-gray-200', isOff ? 'cursor-not-allowed opacity-60' : 'cursor-pointer')}>
                  <input type="radio" name="version-target" checked={isChosen} disabled={isOff} onChange={choose} className="sr-only" />
                  <Icon className="size-4 shrink-0 text-gray-700" />
                  <span className="min-w-0">
                    <span className="block text-sm font-medium leading-[18px] text-gray-900">{name}</span>
                    <span className="block truncate text-xs leading-[18px] text-gray-600">{detail}</span>
                  </span>
                </label>
              ))}
            </div>
            {connectionId !== null && buckets.length > 0 && (
              <div className="mt-2">
                <Choice label="Connection" value={connectionId} onChange={setConnectionId} className="w-full">
                  {buckets.map(({ id, name, bucket: of }) => <option key={id} value={id}>{name} ({of})</option>)}
                </Choice>
              </div>
            )}
            {connections.isSuccess && buckets.length === 0 && (
              <p className="mt-2 text-xs text-gray-600">
                A bucket can be connected on the <Link to="/dashboard/storage" className="font-medium text-brand-700 hover:underline">Storage page</Link>.
              </p>
            )}
          </>
        )}
      </fieldset>
      {error && (
        <p role="alert" className="mt-3 flex gap-2 rounded-lg bg-red-50 px-3 py-2.5 text-[13px] leading-[18px] text-red-800">
          <AlertTriangle className="mt-px size-4 shrink-0" />
          <span className="min-w-0 break-words">{error}</span>
        </p>
      )}
    </Modal>
  )
}
