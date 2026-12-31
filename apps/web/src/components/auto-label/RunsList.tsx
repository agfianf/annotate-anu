import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { useCallback, useMemo, useRef, useState } from 'react'
import ConfirmationModal from '@/components/ConfirmationModal'
import { RowsSkeleton } from '@/components/project-config/ConfigSkeleton'
import { HeaderAction, ListBar, ListFrame, ListHead } from '@/components/project-config/ListParts'
import { focusRow } from '@/components/project-config/rows'
import { Button } from '@/components/ui/button'
import { Choice } from '@/components/ui/Choice'
import { FilterMenu } from '@/components/ui/FilterMenu'
import { Bot, Plus, Search } from '@/components/ui/icons'
import { ListGroup } from '@/components/ui/ListGroup'
import { EmptyState, ErrorState } from '@/components/ui/PageState'
import { SearchField } from '@/components/ui/SearchField'
import { useAuth } from '@/contexts/AuthContext'
import type { ProjectDetail } from '@/lib/api-client'
import type { NewRunStart } from '@/lib/auto-label'
import { runPicturesQuery, runQuery, runsQuery, type AutoLabelRun } from '@/lib/auto-label-client'
import { plural } from '@/lib/format'
import { PREVIEW_IDS } from '@/lib/previews'
import { cn } from '@/lib/utils'
import { RunPanel } from './RunPanel'
import { RUN_COLUMNS, RunRow } from './RunRow'
import { useRunActions } from './useRunActions'

interface RunsListProps {
  project: ProjectDetail
  canManage: boolean
  chosenId: string | undefined
  onChoose: (runId: string | undefined) => void
  onNew: (start?: NewRunStart) => void
}

const NO_FILTER = { search: '', model: '', person: '' }

/** Rows whose pictures come in one answer. */
function Rows({ projectId, runs, render }: { projectId: number; runs: AutoLabelRun[]; render: (run: AutoLabelRun, picture: Parameters<typeof RunRow>[0]['picture']) => React.ReactNode }) {
  const { data, isPending } = useQuery(runPicturesQuery(projectId, runs.map(({ id }) => id), 1, runs.some(({ status }) => status === 'running')))
  return runs.map((run) => render(run, isPending ? undefined : (data?.[run.id]?.[0] ?? null)))
}

const inBatches = (runs: AutoLabelRun[]) => Array.from({ length: Math.ceil(runs.length / PREVIEW_IDS) }, (_, i) => runs.slice(i * PREVIEW_IDS, (i + 1) * PREVIEW_IDS))

/** What works or waits now, and what ran before, with the details of the chosen run next to it. */
export function RunsList({ project, canManage, chosenId, onChoose, onNew }: RunsListProps) {
  const { user } = useAuth()
  const newButton = useRef<HTMLButtonElement>(null)
  const [filter, setFilter] = useState(NO_FILTER)
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set())
  const [toRemove, setToRemove] = useState<AutoLabelRun | null>(null)
  const runs = useInfiniteQuery({ ...runsQuery(project.id, filter), placeholderData: (before) => before })
  const { data, error } = runs
  const first = data?.pages[0]
  const earlier = useMemo(() => {
    // A run that ends while pages load can be on two of them
    const seen = new Map(data?.pages.flatMap((page) => page.earlier).map((run) => [run.id, run]))
    return [...seen.values()]
  }, [data])
  const active = first?.active ?? []
  const listed = [...active, ...earlier].find(({ id }) => id === chosenId)
  // One from a link, or one that the filter hides
  const linked = useQuery({ ...runQuery(project.id, chosenId ?? ''), enabled: !!chosenId && chosenId !== 'new' && !!first && !listed })
  const chosen = listed ?? linked.data
  const actions = useRunActions(project.id)

  const close = useCallback(() => {
    focusRow(chosenId, newButton.current)
    onChoose(undefined)
  }, [chosenId, onChoose])

  const toggle = (group: string) => setClosed((before) => new Set(before.has(group) ? [...before].filter((name) => name !== group) : [...before, group]))
  const isFiltered = Object.values(filter).some(Boolean)
  const isEmpty = !!first && active.length + earlier.length === 0
  /** Then the page itself offers the first run. */
  const hasNoRuns = isEmpty && !isFiltered && !runs.isPlaceholderData

  /** With only one group in sight its name would say nothing. */
  const isGrouped = active.length > 0 && earlier.length > 0

  const group = (title: string, list: AutoLabelRun[], count: number) => {
    if (list.length === 0) return null
    const rows = (
      <ul aria-label={isGrouped ? title : 'Runs'}>
        {inBatches(list).map((batch, i) => (
          <Rows
            key={i}
            projectId={project.id}
            runs={batch}
            render={(run, picture) => (
              <RunRow key={run.id} projectId={project.id} run={run} picture={picture} isChosen={run.id === chosenId} canManage={canManage} actions={actions} onChoose={() => onChoose(run.id)} onAgain={onNew} onRemoveOpen={() => setToRemove(run)} />
            )}
          />
        ))}
      </ul>
    )
    if (!isGrouped) return rows
    return (
      <ListGroup title={title} count={count} isOpen={!closed.has(title)} onToggle={() => toggle(title)}>
        {rows}
      </ListGroup>
    )
  }

  return (
    <div className="flex flex-col bg-white max-lg:min-h-[calc(100dvh-105px)] lg:h-[calc(100dvh-69px)] lg:flex-row">
      {canManage && !hasNoRuns && (
        <HeaderAction>
          <Button ref={newButton} size="sm" onClick={() => onNew()}>
            <Plus />
            New run
          </Button>
        </HeaderAction>
      )}
      <ListFrame chosen={chosen?.id} onChoose={onChoose}>
        {!first && error ? (
          <ErrorState title="Could not load the runs" error={error} onRetry={() => void runs.refetch()} isRetrying={runs.isFetching} />
        ) : hasNoRuns ? (
          <EmptyState icon={Bot} title="No runs yet" action={canManage && <Button onClick={() => onNew()}>Start the first run</Button>}>
            {canManage
              ? 'A model looks at many images on the server, also when your browser is closed. What it finds waits as suggestions until somebody accepts it.'
              : 'Nobody has sent a model over the images of this project yet.'}
          </EmptyState>
        ) : (
          <>
            <ListBar>
              <SearchField label="Find a run" value={filter.search} onChange={(search) => setFilter({ ...filter, search })} className="min-w-0 @max-[520px]:flex-1 @min-[520px]:w-80" />
              <span className="@max-[520px]:[&_[role=dialog]]:left-auto @max-[520px]:[&_[role=dialog]]:right-0">
                <FilterMenu count={[filter.model, filter.person].filter(Boolean).length} onClear={() => setFilter({ ...filter, model: '', person: '' })}>
                  <Choice isField label="Model" value={filter.model} onChange={(model) => setFilter({ ...filter, model })}>
                    <option value="">Any model</option>
                    {first?.models.map((name) => (
                      <option key={name} value={name}>{name}</option>
                    ))}
                  </Choice>
                  <Choice isField label="Started by" value={filter.person} onChange={(person) => setFilter({ ...filter, person })}>
                    <option value="">Anyone</option>
                    {first?.people.map(({ id, name }) => (
                      <option key={id} value={id}>{name}{id === user?.id && ' (you)'}</option>
                    ))}
                  </Choice>
                </FilterMenu>
              </span>
              <span className="sr-only" aria-live="polite">{isFiltered && first && plural(active.length + first.total_earlier, 'run')}</span>
            </ListBar>
            {!first ? (
              <RowsSkeleton label="Loading the runs" rows={5} className="h-[88px]" />
            ) : isEmpty ? (
              <EmptyState icon={Search} title="No run matches" action={<Button variant="outline" onClick={() => setFilter(NO_FILTER)}>Show all runs</Button>} />
            ) : (
              <>
                <ListHead
                  // Two grey strips one below the other would look like one thick one
                  className={cn('@max-[760px]:hidden', isGrouped && 'bg-white', RUN_COLUMNS)}
                  columns={
                    <>
                      <span className="col-span-2">Run</span>
                      <span>Status</span>
                      <span>Images done</span>
                      <span className="text-right">Found</span>
                    </>
                  }
                />
                {group('Now', active, active.length)}
                {group('Earlier', earlier, first.total_earlier)}
                {runs.hasNextPage && !(isGrouped && closed.has('Earlier')) && (
                  <div className="flex justify-center p-4">
                    <Button variant="outline" size="sm" isLoading={runs.isFetchingNextPage} onClick={() => void runs.fetchNextPage()}>
                      Show more
                    </Button>
                  </div>
                )}
              </>
            )}
          </>
        )}
      </ListFrame>
      {chosen && <RunPanel key={chosen.id} projectId={project.id} run={chosen} canManage={canManage} actions={actions} onClose={close} onAgain={onNew} onRemoveOpen={() => setToRemove(chosen)} />}
      <ConfirmationModal
        isOpen={toRemove !== null}
        onClose={() => setToRemove(null)}
        onConfirm={() => (toRemove ? actions.removeOpen(toRemove) : undefined)}
        title="Remove the open suggestions?"
        message={`Those of “${toRemove?.name}” that nobody has decided on are deleted. What was accepted stays, and so does the run.`}
        confirmText="Remove them"
        isDangerous
      />
    </div>
  )
}

