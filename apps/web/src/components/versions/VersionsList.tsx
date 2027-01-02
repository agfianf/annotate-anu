import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useCallback, useMemo, useRef, useState } from 'react'
import ConfirmationModal from '@/components/ConfirmationModal'
import { EXPORT_TOOLS_ID } from '@/components/export/export-tools'
import { ExportHistoryPanel } from '@/components/export/ExportHistoryPanel'
import { RowsSkeleton } from '@/components/project-config/ConfigSkeleton'
import { HeaderAction, ListBar, ListFrame, ListHead } from '@/components/project-config/ListParts'
import { focusRow } from '@/components/project-config/rows'
import { Avatar } from '@/components/ui/Avatar'
import { Button } from '@/components/ui/button'
import { Choice } from '@/components/ui/Choice'
import { FilterMenu } from '@/components/ui/FilterMenu'
import { Layers, Plus, Search } from '@/components/ui/icons'
import { Count, ListGroup } from '@/components/ui/ListGroup'
import { EmptyState, ErrorState } from '@/components/ui/PageState'
import { SearchField } from '@/components/ui/SearchField'
import { tabClass } from '@/components/ui/tab-class'
import { useAuth } from '@/contexts/AuthContext'
import type { ProjectDetail } from '@/lib/api-client'
import { byMonth } from '@/lib/dataset-versions'
import { versionQuery, versionsQuery, type DatasetVersion } from '@/lib/dataset-versions-client'
import { exportsApi } from '@/lib/export-client'
import { plural } from '@/lib/format'
import { cn } from '@/lib/utils'
import { DownloadDialog } from './DownloadDialog'
import { useVersionActions } from './useVersionActions'
import { VersionPanel } from './VersionPanel'
import { VERSION_COLUMNS, VersionRow } from './VersionRow'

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

/** The two lists as tabs. They are links, so each has an address. */
function Lists({ projectId, isExports, versions, exports }: { projectId: number; isExports: boolean; versions: number | undefined; exports: number | undefined }) {
  return (
    <nav aria-label="Lists" className="flex h-[52px] shrink-0 gap-5 -my-2 @max-[720px]:w-full">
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
          className={tabClass(isOpen)}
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
  /** With only one group in sight its name would say nothing. */
  const isGrouped = months.length > 1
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
          <Button ref={newButton} size="sm" onClick={onNew}>
            <Plus />
            Create version
          </Button>
        </HeaderAction>
      )}
      <ListFrame chosen={chosen?.id} onChoose={onChoose}>
        <ListBar>
          <Lists projectId={project.id} isExports={isExports} versions={all.data?.pages[0].total} exports={exports.data} />
          {!isExports && (first?.total || isFiltered) ? (
            <span className="ml-auto flex items-center gap-2 @max-[720px]:mt-2 @max-[720px]:w-full">
              <SearchField label="Find a version" value={filter.search} onChange={(search) => setFilter({ ...filter, search })} className="@max-[720px]:flex-1 @min-[720px]:w-60" />
              {/* It is at the right edge here, so its menu opens to the left */}
              <span className="shrink-0 ">
                <FilterMenu count={filter.person ? 1 : 0} onClear={() => setFilter({ ...filter, person: '' })}>
                  <Choice
                    isField label="Made by" search="Find a person" value={filter.person} onChange={(person) => setFilter({ ...filter, person })}
                    options={[{ value: '', name: 'Anyone' }, ...(first?.people ?? []).map(({ id, name }) => ({ value: id, name: id === user?.id ? `${name} (you)` : name, mark: <Avatar name={name} /> }))]}
                  />
                </FilterMenu>
              </span>
              <span className="sr-only" aria-live="polite">{isFiltered && first && plural(first.total, 'version')}</span>
            </span>
          ) : null}
          {isExports && <span id={EXPORT_TOOLS_ID} className="ml-auto flex flex-wrap items-center gap-2 empty:hidden @max-[720px]:mt-2 @max-[720px]:w-full" />}
        </ListBar>

        {isExports ? (
          <ExportHistoryPanel projectId={project.id} />
        ) : !first && error ? (
          <ErrorState title="Could not load the versions" error={error} onRetry={() => void list.refetch()} isRetrying={list.isFetching} />
        ) : !first ? (
          <RowsSkeleton label="Loading the versions" rows={5} className="h-20" />
        ) : versions.length === 0 && isFiltered ? (
          <EmptyState icon={Search} title="No version matches" action={<Button variant="outline" onClick={() => setFilter(NO_FILTER)}>Show all versions</Button>} />
        ) : versions.length === 0 ? (
          <EmptyState icon={Layers} title="No versions yet" action={canManage && <Button onClick={onNew}>Create the first version</Button>}>
            A version keeps the images and annotations as they are now, so that you can download the same ones later.
          </EmptyState>
        ) : (
          <>
            <ListHead
              // Two grey strips one below the other would look like one thick one
              className={cn('@max-[760px]:hidden', isGrouped && 'bg-white', VERSION_COLUMNS)}
              columns={
                <>
                  <span>Version</span>
                  <span>Status</span>
                  <span className="text-right">Images</span>
                  <span className="text-right">Annotations</span>
                  <span className="@max-[1100px]:hidden">Since the last</span>
                </>
              }
            />
            {months.map(({ title, versions: ofMonth }, i) => {
              const rows = (
                <ul key={title} aria-label={isGrouped ? title : 'Versions'}>
                  {ofMonth.map((version) => (
                    <VersionRow
                      key={version.id}
                      version={version}
                      isChosen={version.id === chosenId}
                      canManage={canManage}
                      isBusy={actions.busyId === version.id}
                      onChoose={() => onChoose(version.id)}
                      onCompare={canCompare(version) ? () => onCompare(version.id) : undefined}
                      onDownload={() => setToDownload(version)}
                      onCheck={() => void actions.checkFiles(version)}
                      onRemove={() => (version.state === 'frozen' ? setToRemove(version) : void actions.remove(version))}
                    />
                  ))}
                </ul>
              )
              if (!isGrouped) return rows
              return (
                <ListGroup key={title} title={title} count={list.hasNextPage && i === months.length - 1 ? undefined : ofMonth.length} isOpen={!closed.has(title)} onToggle={() => toggle(title)}>
                  {rows}
                </ListGroup>
              )
            })}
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
        message={`The annotations it kept and its downloads are deleted, and this cannot be undone. The images and annotations in the project stay as they are. The number ${toRemove?.number} is not used again.`}
        confirmText="Delete version"
        isDangerous
      />
    </div>
  )
}
