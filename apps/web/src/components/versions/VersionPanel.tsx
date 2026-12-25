import { useQuery } from '@tanstack/react-query'
import { useState, type ReactNode } from 'react'
import { ConfigPanel } from '@/components/project-config/ConfigPanel'
import { Button } from '@/components/ui/button'
import { AlertTriangle, Compare, Download, Loader2, Lock } from '@/components/ui/icons'
import { ListGroup } from '@/components/ui/ListGroup'
import { Preview } from '@/components/ui/Preview'
import { ProgressBar } from '@/components/ui/ProgressBar'
import { SoftTag } from '@/components/ui/SoftTag'
import { DEFAULT_TAG_COLOR } from '@/lib/colors'
import { changesText, freezingText, madeFromText } from '@/lib/dataset-versions'
import { versionBucketsQuery, versionPicturesQuery, type DatasetVersion, type FilesNamed } from '@/lib/dataset-versions-client'
import { formatFileSize } from '@/lib/export-client'
import { plural } from '@/lib/format'
import { capital, exactDate, shortDate } from './dates'
import { SplitBar } from './SplitBar'
import type { VersionActions } from './useVersionActions'

interface VersionPanelProps {
  projectId: number
  version: DatasetVersion
  canManage: boolean
  actions: VersionActions
  onClose: () => void
  onCompare?: () => void
  onDownload: () => void
}

const Fact = ({ name, children }: { name: string; children: ReactNode }) => (
  <>
    <dt className="text-gray-600">{name}</dt>
    <dd className="min-w-0 break-words text-gray-900">{children}</dd>
  </>
)

/** Files that are not as they were, or not there: how many, and which when somebody wants to know. */
function Files({ title, children, files }: { title: string; children: ReactNode; files: FilesNamed }) {
  return (
    <details className="group border-t border-gray-200 px-[18px] py-3">
      <summary className="flex cursor-pointer list-none items-center gap-2.5 rounded text-[13px] text-gray-900 [&::-webkit-details-marker]:hidden">
        <AlertTriangle className="size-4 shrink-0 text-amber-700" />
        <span className="flex-1 underline-offset-2 group-hover:underline">{title}</span>
      </summary>
      <p className="mt-2 text-xs leading-4 text-gray-600">{children}</p>
      <ul className="mt-2 space-y-1 text-xs leading-4 text-gray-900">
        {files.files.map((file) => (
          <li key={file} title={file} className="break-all">{file}</li>
        ))}
        {files.count > files.files.length && <li className="text-gray-600">And {(files.count - files.files.length).toLocaleString()} more</li>}
      </ul>
    </details>
  )
}

function Note({ version, canManage, actions }: Pick<VersionPanelProps, 'version' | 'canManage' | 'actions'>) {
  const [draft, setDraft] = useState<string | null>(null)
  if (draft === null) {
    return (
      <div className="flex items-start gap-2">
        <p className="min-w-0 flex-1 break-words text-sm font-medium leading-5 text-gray-900">{version.note || <span className="font-normal text-gray-600">No note</span>}</p>
        {canManage && (
          <button type="button" onClick={() => setDraft(version.note)} aria-label="Edit the note" className="shrink-0 rounded text-xs font-medium leading-5 text-brand-700 hover:underline">
            Edit
          </button>
        )}
      </div>
    )
  }
  return (
    <form
      className="pb-1"
      onSubmit={(event) => {
        event.preventDefault()
        void actions.editNote(version, draft.trim()).then((isSaved) => isSaved && setDraft(null))
      }}
    >
      <textarea
        autoFocus
        aria-label="Note"
        value={draft}
        maxLength={500}
        rows={3}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Escape') return
          // Only the field, not the panel
          event.preventDefault()
          setDraft(null)
        }}
        className="field resize-none text-sm"
      />
      <span className="mt-2 flex justify-end gap-2">
        <Button type="button" variant="outline" className="h-[30px] rounded-md px-2.5 text-[13px]" onClick={() => setDraft(null)}>Cancel</Button>
        <Button type="submit" className="h-[30px] rounded-md px-2.5 text-[13px]" isLoading={actions.busyId === version.id}>Save</Button>
      </span>
    </form>
  )
}

export function VersionPanel({ projectId, version, canManage, actions, onClose, onCompare, onDownload }: VersionPanelProps) {
  const { number, state } = version
  const isFrozen = state === 'frozen'
  const pictures = useQuery(versionPicturesQuery(projectId, [version], 3))
  const buckets = useQuery({ ...versionBucketsQuery(projectId, version.id), enabled: isFrozen })
  const shown = pictures.data?.[version.id] ?? []
  const labels = [...version.labels].sort((a, b) => b.count - a.count)
  const isBusy = actions.busyId === version.id

  return (
    <ConfigPanel
      label={`Version ${number}`}
      title={
        <>
          <span className="truncate">Version {number}</span>
          <span className="inline-flex h-5 shrink-0 items-center gap-1 rounded-full bg-gray-200 px-2 text-xs font-medium text-gray-700">
            {isFrozen ? <Lock className="size-3" /> : state === 'freezing' ? <Loader2 className="size-3 animate-spin motion-reduce:animate-none" /> : <AlertTriangle className="size-3" />}
            {isFrozen ? 'Frozen' : state === 'freezing' ? 'Being made' : 'Not made'}
          </span>
        </>
      }
      onClose={onClose}
      footer={
        isFrozen ? (
          <>
            {onCompare && (
              <Button variant="outline" className="h-9 px-[13px]" onClick={onCompare}>
                <Compare />
                Compare
              </Button>
            )}
            <Button className="ml-auto h-9 px-[13px]" onClick={onDownload}>
              <Download />
              Download
            </Button>
          </>
        ) : canManage ? (
          <Button variant="outline" className="ml-auto h-9 px-[13px]" isLoading={isBusy} onClick={() => void actions.remove(version).then((isGone) => isGone && onClose())}>
            {state === 'failed' ? 'Delete' : 'Cancel'}
          </Button>
        ) : undefined
      }
    >
      <div className="px-[18px] pb-3.5 pt-3">
        <Note version={version} canManage={canManage} actions={actions} />
        <p className="mt-0.5 text-xs leading-4 text-gray-600">
          {capital(`${version.created_by ? `${version.created_by}, ` : ''}${exactDate(version.created_at)}`)}.{isFrozen && ' Labels edited since then are not in it.'}
        </p>
        {state === 'failed' && (
          <p role="alert" className="mt-3 flex gap-2 rounded-lg bg-red-50 px-3 py-2.5 text-[13px] leading-[18px] text-red-800">
            <AlertTriangle className="mt-px size-4 shrink-0" />
            {version.error ?? 'It could not be made'}
          </p>
        )}
        {state === 'freezing' && (
          <div className="mt-3">
            <p className="mb-1.5 text-[13px] tabular-nums text-gray-900">{freezingText(version)}</p>
            <ProgressBar done={version.files_done} total={version.files_total} className="h-1.5" />
            <p className="mt-2 text-xs leading-4 text-gray-600">You can close the browser, it goes on.{version.files_total > 0 && ' The labels are kept already, so you can go on labelling.'}</p>
          </div>
        )}
        {(shown.length > 0 || (pictures.isPending && version.images > 0)) && (
          <div className="mt-3 grid grid-cols-3 gap-1">
            {(pictures.isPending ? Array<undefined>(3).fill(undefined) : shown).map((picture, i) => (
              <Preview key={picture?.id ?? i} picture={picture} size="1x" strokeWidth={1.2} className="aspect-[112/78] rounded" />
            ))}
          </div>
        )}
      </div>
      {isFrozen && (
        <>
          <ListGroup title="Labels" count={version.label_count}>
            <ul aria-label="Labels">
              {labels.map(({ id, name, color, count }) => (
                <li key={id} className="flex h-9 items-center gap-3 border-b border-gray-200 px-[18px] text-sm tabular-nums text-gray-900 last:border-0">
                  <span className="min-w-0 flex-1">
                    <SoftTag name={name} color={color ?? DEFAULT_TAG_COLOR} title={name} />
                  </span>
                  {count.toLocaleString()}
                </li>
              ))}
              {labels.length === 0 && <li className="px-[18px] py-2.5 text-xs text-gray-600">No labels</li>}
            </ul>
          </ListGroup>
          <ListGroup title="Images" count={version.images}>
            <div className="border-b border-gray-200 px-[18px] py-3.5">
              <SplitBar splits={version.splits} />
            </div>
          </ListGroup>
        </>
      )}
      <dl className="grid grid-cols-[96px_minmax(0,1fr)] gap-x-3.5 gap-y-2.5 px-[18px] py-4 text-sm leading-5">
        {version.changes && <Fact name="Difference"><span className="tabular-nums">{changesText(version.changes)}</span> since version {version.changes.number}</Fact>}
        <Fact name="Made from">{madeFromText(version)}</Fact>
        {isFrozen && (
          <>
            <Fact name="Downloaded">{version.download_count === 0 ? 'Not yet' : `${plural(version.download_count, 'time')}${version.last_downloaded_at ? `, last ${/^\d/.test(shortDate(version.last_downloaded_at)) ? 'on ' : ''}${shortDate(version.last_downloaded_at)}` : ''}`}</Fact>
            {!!buckets.data?.length && (
              <Fact name="In a bucket">
                {buckets.data.map(({ connection_id, bucket, key }) => (
                  <span key={connection_id + key} className="block break-all">{bucket ? `${bucket}/${key}` : 'One you have no access to'}</span>
                ))}
              </Fact>
            )}
            <Fact name="Image files">{formatFileSize(version.size_bytes)}</Fact>
            <Fact name="Files checked">
              {version.is_checking ? (
                <span role="status" className="tabular-nums">{version.files_done.toLocaleString()} of {version.files_total.toLocaleString()} so far</span>
              ) : (
                <>
                  {version.files_checked_at ? capital(shortDate(version.files_checked_at)) : 'Not yet'}
                  {version.files_checked_at && (version.file_problems.count === 0 ? ', all as they were' : `, ${version.file_problems.count.toLocaleString()} not as they were`)}
                  {canManage && (
                    <button type="button" disabled={isBusy} onClick={() => void actions.checkFiles(version)} className="mr-2 block rounded text-xs font-medium text-brand-700 hover:underline disabled:opacity-50">
                      Check again
                    </button>
                  )}
                </>
              )}
            </Fact>
          </>
        )}
      </dl>
      {version.file_problems.count > 0 && (
        <Files title={`${plural(version.file_problems.count, 'file')} not as ${version.file_problems.count === 1 ? 'it was' : 'they were'}`} files={version.file_problems}>
          They were replaced or deleted after this version was made. The labels are kept, but a download with the image files needs the old ones back.
        </Files>
      )}
      {version.missing.count > 0 && (
        <Files title={`${plural(version.missing.count, 'image')} left out`} files={version.missing}>
          Their files were missing when this version was made.
        </Files>
      )}
    </ConfigPanel>
  )
}
