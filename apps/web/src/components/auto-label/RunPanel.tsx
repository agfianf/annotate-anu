import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useEffect, useRef, type ReactNode } from 'react'
import { ConfigPanel } from '@/components/project-config/ConfigPanel'
import { Button } from '@/components/ui/button'
import { buttonVariants } from '@/components/ui/button-variants'
import { AlertTriangle, Image, RefreshCw } from '@/components/ui/icons'
import { ListGroup } from '@/components/ui/ListGroup'
import { ErrorState } from '@/components/ui/PageState'
import { Preview } from '@/components/ui/Preview'
import { ProgressBar } from '@/components/ui/ProgressBar'
import { SoftTag } from '@/components/ui/SoftTag'
import { encodeExploreView } from '@/hooks/useExploreUrlSync'
import { imagesLeft, imagesText, isActive, stateText, type NewRunStart } from '@/lib/auto-label'
import { runDetailsQuery, runPicturesQuery, type AutoLabelRun, type RunDetails } from '@/lib/auto-label-client'
import { percent, plural } from '@/lib/format'
import { cn } from '@/lib/utils'
import { againFrom } from './again'
import { RunStatusBadge } from './RunStatusBadge'
import type { RunActions } from './useRunActions'

interface RunPanelProps {
  projectId: number
  run: AutoLabelRun
  canManage: boolean
  actions: RunActions
  onClose: () => void
  onAgain: (start: NewRunStart) => void
  onRemoveOpen: () => void
}

/** The parts of the bar: what people did with the suggestions. */
const DECISIONS = [
  { of: 'accepted', name: 'Accepted', colour: 'bg-brand-500' },
  { of: 'corrected', name: 'Corrected', colour: 'bg-brand-300' },
  { of: 'rejected', name: 'Rejected', colour: 'bg-amber-500' },
  { of: 'open', name: 'Open', colour: 'bg-gray-200' },
] as const

const small = 'h-[30px] rounded-md px-2.5 text-[13px]'

function Decided({ details }: { details: RunDetails }) {
  const total = DECISIONS.reduce((sum, { of }) => sum + details[of], 0)
  const decided = total - details.open
  return (
    <div className="px-[18px] py-3.5">
      <p className="text-lg font-semibold leading-6 tabular-nums text-gray-900">{decided > 0 ? `${percent(details.right, decided)}% was right` : 'Nobody has decided yet'}</p>
      <p className="mb-2.5 mt-px text-xs tabular-nums text-gray-600">{decided > 0 ? `Of the ${plural(decided, 'suggestion')} somebody decided on` : 'How often it was right shows once people accept or reject'}</p>
      <span aria-hidden="true" className="flex h-2.5 gap-px overflow-hidden rounded-sm bg-gray-200">
        {DECISIONS.map(({ of, colour }) => of !== 'open' && details[of] > 0 && <span key={of} className={colour} style={{ width: `${(details[of] / total) * 100}%` }} />)}
      </span>
      <dl className="mt-[11px] grid grid-cols-2 gap-x-7 gap-y-[7px] text-sm leading-5">
        {DECISIONS.map(({ of, name, colour }) => (
          <div key={of} className="flex items-center gap-2">
            <span aria-hidden="true" className={cn('size-[9px] shrink-0 rounded-[3px]', colour)} />
            <dt className="text-gray-900">{name}</dt>
            <dd className="ml-auto font-semibold tabular-nums text-gray-900">{details[of].toLocaleString()}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

/** Those of each label. How often it was right only shows once somebody has decided on one. */
function Labels({ details, title, count, hasRight }: { details: RunDetails; title: string; count?: number; hasRight: boolean }) {
  if (details.labels.length === 0) return null
  return (
    <ListGroup
      title={title}
      count={count}
      note={
        hasRight && (
          <span aria-hidden="true" className="flex text-right">
            <span className="w-[70px]">Right</span>
            <span className="w-[72px]">Suggested</span>
          </span>
        )
      }
    >
      <ul aria-label={title}>
        {details.labels.map(({ label_id, name, color, suggested, decided, right }) => (
          <li key={label_id} className="flex h-10 items-center border-b border-gray-200 px-[18px] text-sm tabular-nums text-gray-900">
            <span className="min-w-0 flex-1">
              <SoftTag name={name} color={color} title={name} />
            </span>
            {hasRight && <span className="w-[70px] text-right font-semibold">{decided > 0 ? <><span className="sr-only">right </span>{percent(right, decided)}%</> : <span className="sr-only">nobody has decided</span>}</span>}
            <span className="w-[70px] text-right font-medium">{suggested.toLocaleString()}<span className="sr-only"> suggested</span></span>
          </li>
        ))}
      </ul>
    </ListGroup>
  )
}

const Fact = ({ name, children }: { name: string; children: ReactNode }) => (
  <>
    <dt className="text-gray-600">{name}</dt>
    <dd className="min-w-0 break-words text-gray-900">{children}</dd>
  </>
)

const at = (moment: string) => {
  const date = new Date(moment)
  const time = date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
  return date.toDateString() === new Date().toDateString() ? `Today ${time}` : `${date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}, ${time}`
}

export function RunPanel({ projectId, run, canManage, actions, onClose, onAgain, onRemoveOpen }: RunPanelProps) {
  const isLive = run.status === 'running'
  const { data: details, error, isFetching, refetch } = useQuery(runDetailsQuery(projectId, run.id, isLive))
  const pictures = useQuery(runPicturesQuery(projectId, [run.id], 6, isLive))
  const refetchPictures = pictures.refetch
  const wasLive = useRef(isLive)
  useEffect(() => {
    // Nobody asks again after the end, and the last images are not in yet
    if (wasLive.current && !isLive) {
      void refetch()
      void refetchPictures()
    }
    wasLive.current = isLive
  }, [isLive, refetch, refetchPictures])
  const shown = pictures.data?.[run.id] ?? []
  const { total, done, failed } = run.images
  const left = imagesLeft(run)
  const isBusy = actions.busyId === run.id
  const isOver = !isActive(run)
  const hasDecided = !!details && details.accepted + details.corrected + details.rejected > 0
  // One that ended on its own is about its results. Any other is about how far it got.
  const isResult = run.status === 'done'

  const progress = (
    <div className="px-[18px] pb-3.5 pt-3">
      {(pictures.isPending || shown.length > 0) && (
        <>
          <div className="grid grid-cols-3 gap-1">
            {(pictures.isPending ? Array<undefined>(6).fill(undefined) : shown).map((picture, i) => (
              <Preview key={picture?.id ?? i} picture={picture} size="1x" isDashed strokeWidth={1.2} className="aspect-[112/78] rounded" />
            ))}
          </div>
          <p className="mb-3.5 mt-2 text-xs text-gray-600">{done > 0 ? (run.suggested > 0 ? 'The last images it found something on' : 'The last images it finished') : 'The first images it will look at'}</p>
        </>
      )}
      <p className="mb-[7px] flex justify-between gap-3 text-sm tabular-nums">
        <span className="font-semibold text-gray-900">{done.toLocaleString()} of {plural(total, 'image')}</span>
        {run.status !== 'failed' && <span className="truncate text-gray-600">{stateText(run)}</span>}
      </p>
      <ProgressBar done={done + failed} total={total} isOver={!isLive} className="h-1.5" />
      {run.status === 'failed' && (
        <p role="alert" className="mt-3 flex gap-2 rounded-lg bg-red-50 px-3 py-2.5 text-[13px] leading-[18px] text-red-800">
          <AlertTriangle className="mt-px size-4 shrink-0" />
          <span>{run.error ?? 'It could not go on'}. What it found so far stays.</span>
        </p>
      )}
      {!isOver && <p className="mt-[9px] text-xs leading-4 text-gray-600">You can close the browser, it goes on. Clicks and prompts of people who are annotating are answered in between.</p>}
    </div>
  )

  return (
    <ConfigPanel
      label={run.name}
      title={
        <>
          <span className="truncate" title={run.name}>{run.name}</span>
          <RunStatusBadge status={run.status} />
        </>
      }
      onClose={onClose}
      footer={
        <>
          {canManage && (isOver ? details && details.open > 0 : true) && (
            <Button variant="ghost" className="h-9 px-2 text-red-700 hover:bg-red-50 hover:text-red-800" disabled={isBusy} onClick={() => (isOver ? onRemoveOpen() : void actions.stop(run))}>
              {isOver ? 'Remove open ones' : run.status === 'waiting' ? 'Cancel it' : 'Stop'}
            </Button>
          )}
          <span className="ml-auto flex gap-2">
            {isOver && canManage && left > 0 ? (
              <Button className="h-9 px-[13px]" isLoading={isBusy} onClick={() => void actions.goOn(run)}>
                Continue
              </Button>
            ) : isOver && canManage ? (
              <Button variant="outline" className="h-9 px-[13px]" disabled={!details} onClick={() => details && onAgain(againFrom(run, details.choice))}>
                <RefreshCw />
                Run again
              </Button>
            ) : (
              <Link to="/dashboard/projects/$projectId" params={{ projectId: String(projectId) }} search={{ tab: 'explore', view: encodeExploreView({ filters: { has_suggestions: true } }) }} className={cn(buttonVariants({ variant: 'outline' }), 'h-9 px-[13px]')}>
                <Image />
                See them in Explore
              </Link>
            )}
          </span>
        </>
      }
    >
      {!isResult && progress}
      {!details && error ? (
        <ErrorState title="Could not load what came of it" error={error} onRetry={() => void refetch()} isRetrying={isFetching} />
      ) : !details ? (
        <div role="status" aria-label="Loading what came of it" className="space-y-3 px-[18px] py-4">
          <span className="skeleton block h-6 w-36" />
          <span className="skeleton block h-2.5 w-full" />
          <span className="skeleton block h-12 w-full" />
        </div>
      ) : (
        <>
          {run.suggested > 0 && (isResult || hasDecided) && <Decided details={details} />}
          {run.suggested === 0 && isResult && (
            <div className="px-[18px] py-3.5">
              <p className="text-base font-semibold text-gray-900">Nothing new</p>
              <p className="mt-0.5 text-xs leading-4 text-gray-600">{run.known > 0 ? `It found ${plural(run.known, 'object')} that were labelled, suggested or rejected before.` : `It was never ${run.percent}% sure of anything. A lower line finds more.`}</p>
            </div>
          )}
          <Labels details={details} title={isResult || hasDecided ? 'By label' : 'Suggested so far'} count={isResult || hasDecided ? undefined : run.suggested} hasRight={hasDecided} />
          {details.jobs.length > 0 && isOver && (
            <ListGroup title="Still to review" count={details.open}>
              <ul aria-label="Still to review">
                {details.jobs.map(({ job_id, task_name, open, image_id }) => (
                  <li key={job_id} className="flex min-h-[54px] items-center gap-3 border-b border-gray-200 px-[18px] py-2">
                    <span className="min-w-0 flex-1">
                      <span title={task_name} className="block truncate text-sm font-medium leading-5 text-gray-900">{task_name}</span>
                      <span className="block text-xs tabular-nums leading-4 text-gray-600">Job #{job_id}, {open.toLocaleString()} open</span>
                    </span>
                    <Link to="/annotation" search={{ jobId: String(job_id), imageId: image_id }} aria-label={`Review ${task_name}, job ${job_id}`} className={cn(buttonVariants({ variant: 'outline' }), small)}>
                      Review
                    </Link>
                  </li>
                ))}
              </ul>
              {details.job_count > details.jobs.length && <p className="px-[18px] py-2.5 text-xs text-gray-600">And {plural(details.job_count - details.jobs.length, 'more job', 'more jobs')} with fewer open ones</p>}
            </ListGroup>
          )}
          {failed > 0 && (
            <details className="group border-b border-gray-200 px-[18px] py-3">
              <summary className="flex cursor-pointer list-none items-center gap-2.5 rounded text-[13px] text-gray-900 [&::-webkit-details-marker]:hidden">
                <AlertTriangle className="size-4 shrink-0 text-amber-700" />
                <span className="flex-1 underline-offset-2 group-hover:underline">{plural(failed, 'image')} left out</span>
                {canManage && isOver && (
                  <Button
                    variant="outline"
                    className={small}
                    isLoading={isBusy}
                    onClick={(event) => {
                      event.preventDefault()
                      void actions.goOn(run, true)
                    }}
                  >
                    Try again
                  </Button>
                )}
              </summary>
              <ul className="mt-2 space-y-1.5 text-xs leading-4">
                {details.failures.map(({ filename, error: reason }, i) => (
                  <li key={i}>
                    <span className="block truncate font-medium text-gray-900" title={filename}>{filename}</span>
                    <span className="text-gray-600">{reason}</span>
                  </li>
                ))}
                {failed > details.failures.length && <li className="text-gray-600">And {(failed - details.failures.length).toLocaleString()} more</li>}
              </ul>
            </details>
          )}
        </>
      )}
      <dl className="grid grid-cols-[96px_minmax(0,1fr)] gap-x-3.5 gap-y-2.5 px-[18px] py-4 text-sm leading-5">
        <Fact name="Model">{run.model_name}</Fact>
        <Fact name="Images">{imagesText(run)}</Fact>
        <Fact name="Looks for">{run.names.slice(0, 30).map(({ name }) => name).join(', ')}{run.names.length > 30 && ` and ${run.names.length - 30} more`}</Fact>
        <Fact name="Keeps from">{run.percent}% sure</Fact>
        {run.known > 0 && run.suggested > 0 && <Fact name="Found again">{run.known.toLocaleString()} that were there or rejected before</Fact>}
        <Fact name="Started">{at(run.created_at)}{run.created_by && ` by ${run.created_by}`}</Fact>
        {run.finished_at && isOver && <Fact name="Ended">{at(run.finished_at)}</Fact>}
      </dl>
    </ConfigPanel>
  )
}
