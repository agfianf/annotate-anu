import { useQuery } from '@tanstack/react-query'
import { useState, type ReactNode } from 'react'
import { ConfigPanel } from '@/components/project-config/ConfigPanel'
import { Button } from '@/components/ui/button'
import { Preview } from '@/components/ui/Preview'
import { ProgressLine } from '@/components/ui/ProgressBar'
import { SoftTag } from '@/components/ui/SoftTag'
import { DEFAULT_TAG_COLOR } from '@/lib/colors'
import { changesText, madeFromText } from '@/lib/dataset-versions'
import { versionBucketsQuery, versionPicturesQuery, type DatasetVersion, type FilesNamed } from '@/lib/dataset-versions-client'
import { formatFileSize } from '@/lib/export-client'
import { plural } from '@/lib/format'
import { cn } from '@/lib/utils'
import { capital, exactDate, shortDate } from './dates'
import { DifferenceBar } from './DifferenceBar'
import { Remark } from './Remark'
import { Fact, Facts, Section } from './Section'
import { SplitBar } from './SplitBar'
import type { VersionActions } from './useVersionActions'
import { VersionState } from './VersionState'

interface VersionPanelProps {
  projectId: number
  version: DatasetVersion
  canManage: boolean
  actions: VersionActions
  onClose: () => void
  onCompare?: () => void
  onDownload: () => void
}

/** Files that are not as they were, or not there: how many, and which when somebody wants to know. */
function Files({ title, children, files }: { title: string; children: ReactNode; files: FilesNamed }) {
  return (
    <details className="group border-b border-rule px-6 py-3 last:border-b-0">
      <summary className="cursor-pointer list-none rounded-xs [&::-webkit-details-marker]:hidden">
        <Remark tone="warning">
          <span className="underline-offset-2 group-hover:underline">{title}</span>
        </Remark>
      </summary>
      <p className="mt-2 text-xs text-gray-600">{children}</p>
      <ul className="type-figure mt-2 space-y-1 text-gray-900">
        {files.files.map((file) => (
          <li key={file} className="break-all">{file}</li>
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
        <p className={cn('min-w-0 flex-1 break-words text-sm', version.note ? 'text-gray-900' : 'text-gray-600')}>{version.note || 'No note'}</p>
        {canManage && (
          <button type="button" onClick={() => setDraft(version.note)} aria-label="Edit the note" className="shrink-0 rounded-xs text-sm font-medium text-brand-700 hover:underline">
            Edit
          </button>
        )}
      </div>
    )
  }
  return (
    <form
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
        <Button type="button" variant="outline" size="sm" onClick={() => setDraft(null)}>Cancel</Button>
        <Button type="submit" size="sm" isLoading={actions.busyId === version.id}>Save</Button>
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
          <VersionState state={state} />
        </>
      }
      onClose={onClose}
      footer={
        isFrozen ? (
          <>
            {onCompare && (
              <Button variant="outline" onClick={onCompare}>
                Compare
              </Button>
            )}
            <Button className="ml-auto" onClick={onDownload}>
              Download
            </Button>
          </>
        ) : canManage ? (
          <Button variant="outline" className="ml-auto" isLoading={isBusy} onClick={() => void actions.remove(version).then((isGone) => isGone && onClose())}>
            {state === 'failed' ? 'Delete' : 'Cancel'}
          </Button>
        ) : undefined
      }
    >
      <div className="border-b border-rule px-6 py-4 last:border-b-0">
        <Note version={version} canManage={canManage} actions={actions} />
        <p className="mt-1 text-xs text-gray-600">{capital(`${version.created_by ? `${version.created_by}, ` : ''}${exactDate(version.created_at)}`)}</p>
        {state === 'failed' && (
          <Remark tone="bad" role="alert" className="mt-4">
            {version.error ?? 'It could not be made'}
          </Remark>
        )}
        {state === 'freezing' && (
          <div className="mt-4">
            <ProgressLine done={version.files_done} total={version.files_total} text={version.files_total === 0 ? 'Copying the annotations' : undefined} />
            <p className="mt-2 text-xs text-gray-600">You can close the browser, it goes on.{version.files_total > 0 && ' The annotations are kept already, so you can go on annotating.'}</p>
          </div>
        )}
        {(shown.length > 0 || (pictures.isPending && version.images > 0)) && (
          <div className="mt-4 grid grid-cols-3 gap-1">
            {(pictures.isPending ? Array<undefined>(3).fill(undefined) : shown).map((picture, i) => (
              <Preview key={picture?.id ?? i} picture={picture} size="1x" strokeWidth={1.2} className="aspect-[112/78] rounded-xs" />
            ))}
          </div>
        )}
      </div>
      {isFrozen && (
        <>
          <Section title="Images" end={version.images.toLocaleString()}>
            <SplitBar splits={version.splits} />
          </Section>
          <Section title="Annotations" end={version.label_count.toLocaleString()}>
            <ul aria-label="Labels" className="-my-2 divide-y divide-rule">
              {labels.map(({ id, name, color, count }) => (
                <li key={id} className="flex h-9 items-center gap-3">
                  <span className="flex min-w-0 flex-1">
                    <SoftTag name={name} color={color ?? DEFAULT_TAG_COLOR} title={name} />
                  </span>
                  <span className="type-figure text-gray-900">{count.toLocaleString()}</span>
                </li>
              ))}
              {labels.length === 0 && <li className="py-2 text-sm text-gray-600">No labels</li>}
            </ul>
          </Section>
          {version.changes && (
            <Section title="Since the last">
              <DifferenceBar counts={version.changes} />
              <p className="mt-2 text-sm text-gray-900">{changesText(version.changes)} since version {version.changes.number}</p>
            </Section>
          )}
        </>
      )}
      <Section title="Details">
        <Facts>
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
                  <span role="status">
                    <span className="sr-only">Checking, </span>
                    <ProgressLine done={version.files_done} total={version.files_total} className="pt-0.5" />
                  </span>
                ) : (
                  <>
                    {version.files_checked_at ? capital(shortDate(version.files_checked_at)) : 'Not yet'}
                    {version.files_checked_at && (version.file_problems.count === 0 ? ', all as they were' : `, ${version.file_problems.count.toLocaleString()} not as they were`)}
                    {canManage && (
                      <button type="button" disabled={isBusy} onClick={() => void actions.checkFiles(version)} className="block rounded-xs font-medium text-brand-700 hover:underline disabled:opacity-50">
                        Check again
                      </button>
                    )}
                  </>
                )}
              </Fact>
            </>
          )}
        </Facts>
      </Section>
      {version.file_problems.count > 0 && (
        <Files title={`${plural(version.file_problems.count, 'file')} not as ${version.file_problems.count === 1 ? 'it was' : 'they were'}`} files={version.file_problems}>
          They were replaced or deleted after this version was made. The annotations are kept, but a download with the image files needs the old ones back.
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
