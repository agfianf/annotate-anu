import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useCallback, useMemo, useRef, useState } from 'react'
import ConfirmationModal from '@/components/ConfirmationModal'
import { SearchField } from '@/components/explore/toolbar/SearchField'
import { ExportHistoryPanel } from '@/components/export/ExportHistoryPanel'
import { RowsSkeleton } from '@/components/project-config/ConfigSkeleton'
import { Choice, HeaderAction, ListFrame } from '@/components/project-config/ListParts'
import { focusRow } from '@/components/project-config/rows'
import { Button } from '@/components/ui/button'
import { Layers, Plus, Search } from '@/components/ui/icons'
import { Count, ListGroup } from '@/components/ui/ListGroup'
import { EmptyState, ErrorState } from '@/components/ui/PageState'
import { useAuth } from '@/contexts/AuthContext'
import type { ProjectDetail } from '@/lib/api-client'
import { byMonth } from '@/lib/dataset-versions'
import { versionPicturesQuery, versionQuery, versionsQuery, type DatasetVersion } from '@/lib/dataset-versions-client'
import { exportsApi } from '@/lib/export-client'
import { plural } from '@/lib/format'
import { PREVIEW_IDS } from '@/lib/previews'
import { cn } from '@/lib/utils'
import { DownloadDialog } from './DownloadDialog'
import { useVersionActions } from './useVersionActions'
import { VersionPanel } from './VersionPanel'
import { VersionRow } from './VersionRow'

interface VersionsListProps {
  project: ProjectDetail
  canManage: boolean
  chosenId: string | undefined
  /** Shows the exports made from Explore instead. */
  isExports: boolean
  onChoose: (versionId: string | undefined) => void
  onNew: () => void
  onCompare: (versionId: string) => void
}

const NO_FILTER = { search: '', person: '' }

/** Rows whose pictures come in one answer. */
function Rows({ projectId, versions, render }: { projectId: number; versions: DatasetVersion[]; render: (version: DatasetVersion, pictures: Parameters<typeof VersionRow>[0]['pictures']) => React.ReactNode }) {
  const { data, isPending } = useQuery({ ...versionPicturesQuery(projectId, versions, 3), placeholderData: (before) => before })
  return versions.map((version) => render(version, isPending ? undefined : (data?.[version.id] ?? [])))
}

const inBatches = (versions: DatasetVersion[]) => Array.from({ length: Math.ceil(versions.length / PREVIEW_IDS) }, (_, i) => versions.slice(i * PREVIEW_IDS, (i + 1) * PREVIEW_IDS))

/** Which of the two lists. They are links, so each has an address. */
function Lists({ projectId, isExports, versions, exports }: { projectId: number; isExports: boolean; versions: number | undefined; exports: number | undefined }) {
  return (
    <nav aria-label="Lists" className="flex shrink-0 gap-0.5 rounded-lg bg-tint/5 p-[3px] dark:bg-canvas @max-[520px]:w-full">
      {[
        { name: 'Versions', count: versions, list: undefined, isOpen: !isExports },
        { name: 'Quick exports', count: exports, list: 'exports' as const, isOpen: isExports },
      ].map(({ name, count, list, isOpen }) => (
        <Link
          key={name}
          to="/dashboard/projects/$projectId"
          params={{ projectId: String(projectId) }}
          search={{ tab: 'versions', list }}
          aria-current={isOpen ? 'page' : undefined}
          className={cn('flex h-[30px] items-center justify-center gap-2 whitespace-nowrap rounded-md px-3 text-[13px] font-medium transition-colors focus-visible:-outline-offset-2 @max-[520px]:flex-1', isOpen ? 'bg-white text-brand-700 shadow-sm dark:bg-gray-200' : 'text-gray-600 hover:bg-white/60 hover:text-gray-900')}
        >
          {name}
          {count !== undefined && <Count>{count.toLocaleString()}</Count>}
        </Link>
      ))}
    </nav>
  )
}

export function VersionsList({ project, canManage, chosenId, isExports, onChoose, onNew, onCompare }: VersionsListProps) {
  const { user } = useAuth()
  const newButton = useRef<HTMLButtonElement>(null)
  const [filter, setFilter] = useState(NO_FILTER)
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set())
  const [toRemove, setToRemove] = useState<DatasetVersion | null>(null)
  const [toDownload, setToDownload] = useState<DatasetVersion | null>(null)
  const list = useInfiniteQuery({ ...versionsQuery(project.id, filter), placeholderData: (before) => before })
  const { data, error } = list
  const all = useInfiniteQuery(versionsQuery(project.id, NO_FILTER))
  const exports = useQuery({ queryKey: ['exports', String(project.id), 'count'], queryFn: () => exportsApi.list(project.id, { pageSize: 1 }).then(({ total }) => total), staleTime: 0 })
  const first = data?.pages[0]
  const versions = useMemo(() => {
    // One that is made while pages load moves the others on by one
    const seen = new Map(data?.pages.flatMap((page) => page.versions).map((version) => [version.id, version]))
    return [...seen.values()]
  }, [data])
  const months = useMemo(() => byMonth(versions), [versions])
  const listed = versions.find(({ id }) => id === chosenId)
  // One from a link, or one that the filter hides
  const linked = useQuery({ ...versionQuery(project.id, chosenId ?? ''), enabled: !!chosenId && !isExports && !!first && !listed })
  const chosen = isExports ? undefined : (listed ?? linked.data)
  const actions = useVersionActions(project.id)
  const isFiltered = Object.values(filter).some(Boolean)
  const newest = first?.newest ?? null
  /** Then the page itself offers the first version. */
  const hasNoVersions = !isExports && !!first && versions.length === 0 && !isFiltered

  const close = useCallback(() => {
    focusRow(chosenId, newButton.current)
    onChoose(undefined)
  }, [chosenId, onChoose])

  const toggle = (month: string) => setClosed((before) => new Set(before.has(month) ? [...before].filter((name) => name !== month) : [...before, month]))
  /** There is another one to compare it with. */
  const canCompare = (version: DatasetVersion) => version.state === 'frozen' && (version.changes !== null || (newest !== null && newest !== version.number))

  return (
    <div className="flex flex-col bg-white max-lg:min-h-[calc(100dvh-105px)] lg:h-[calc(100dvh-69px)] lg:flex-row">
      {canManage && !hasNoVersions && (
        <HeaderAction>
          <Button ref={newButton} className="h-9 px-[13px]" onClick={onNew}>
            <Plus />
            Create version
          </Button>
        </HeaderAction>
      )}
      <ListFrame chosen={chosen?.id} onChoose={onChoose}>
        <div className="flex min-h-[52px] flex-wrap items-center gap-2 border-b border-gray-200 bg-white px-3 py-2 lg:sticky lg:top-0 lg:z-20">
          <Lists projectId={project.id} isExports={isExports} versions={all.data?.pages[0].total} exports={exports.data} />
          {!isExports && (first?.total || isFiltered) ? (
            <span className="ml-auto flex items-center gap-2 @max-[720px]:ml-0 @max-[720px]:w-full">
              <SearchField label="Find a version" placeholder="Find a version" value={filter.search} onChange={(search) => setFilter({ ...filter, search })} className="min-w-0 flex-1 @min-[720px]:w-[220px] [&_input]:h-9 [&_input]:!py-0" />
              <Choice label="Filter by person" value={filter.person} onChange={(person) => setFilter({ ...filter, person })}>
                <option value="">Anyone</option>
                {first?.people.map(({ id, name }) => (
                  <option key={id} value={id}>{name}{id === user?.id && ' (you)'}</option>
                ))}
              </Choice>
              <span className="sr-only" aria-live="polite">{isFiltered && first && plural(first.total, 'version')}</span>
            </span>
          ) : null}
        </div>

        {isExports ? (
          <ExportHistoryPanel projectId={project.id} />
        ) : !first && error ? (
          <ErrorState title="Could not load the versions" error={error} onRetry={() => void list.refetch()} isRetrying={list.isFetching} />
        ) : !first ? (
          <RowsSkeleton label="Loading the versions" rows={5} className="h-[84px]" />
        ) : versions.length === 0 && isFiltered ? (
          <EmptyState icon={Search} title="No version matches" action={<Button variant="outline" onClick={() => setFilter(NO_FILTER)}>Show all versions</Button>} />
        ) : versions.length === 0 ? (
          <EmptyState icon={Layers} title="No versions yet" action={canManage && <Button onClick={onNew}>Create the first version</Button>}>
            A version keeps the images and labels as they are now. You can go on labelling, compare it with a later one, and download the same labels whenever you want.
          </EmptyState>
        ) : (
          <>
            {months.map(({ title, versions: ofMonth }, i) => (
              <ListGroup key={title} title={title} count={list.hasNextPage && i === months.length - 1 ? undefined : ofMonth.length} isOpen={!closed.has(title)} onToggle={() => toggle(title)}>
                <ul aria-label={title}>
                  {inBatches(ofMonth).map((batch, at) => (
                    <Rows
                      key={at}
                      projectId={project.id}
                      versions={batch}
                      render={(version, pictures) => (
                        <VersionRow
                          key={version.id}
                          version={version}
                          pictures={pictures}
                          isChosen={version.id === chosenId}
                          canManage={canManage}
                          isBusy={actions.busyId === version.id}
                          onChoose={() => onChoose(version.id)}
                          onCompare={canCompare(version) ? () => onCompare(version.id) : undefined}
                          onDownload={() => setToDownload(version)}
                          onCheck={() => void actions.checkFiles(version)}
                          onRemove={() => (version.state === 'frozen' ? setToRemove(version) : void actions.remove(version))}
                        />
                      )}
                    />
                  ))}
                </ul>
              </ListGroup>
            ))}
            {list.hasNextPage && (
              <div className="flex justify-center p-4">
                <Button variant="outline" size="sm" isLoading={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
                  Show more
                </Button>
              </div>
            )}
          </>
        )}
      </ListFrame>
      {chosen && (
        <VersionPanel
          key={chosen.id}
          projectId={project.id}
          version={chosen}
          canManage={canManage}
          actions={actions}
          onClose={close}
          onCompare={canCompare(chosen) ? () => onCompare(chosen.id) : undefined}
          onDownload={() => setToDownload(chosen)}
        />
      )}
      {toDownload && <DownloadDialog key={toDownload.id} projectId={project.id} version={toDownload} canSend={canManage} onClose={() => setToDownload(null)} />}
      <ConfirmationModal
        isOpen={toRemove !== null}
        onClose={() => setToRemove(null)}
        onConfirm={async () => {
          if (!toRemove) return
          await actions.remove(toRemove)
          if (toRemove.id === chosenId) onChoose(undefined)
        }}
        title={`Delete version ${toRemove?.number}?`}
        message={`The labels it kept and its downloads are deleted, and this cannot be undone. The images and labels in the project stay as they are. The number ${toRemove?.number} is not used again.`}
        confirmText="Delete version"
        isDangerous
      />
    </div>
  )
}
