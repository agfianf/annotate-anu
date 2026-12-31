import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useEffect, useRef } from 'react'
import { ConfigPanel } from '@/components/project-config/ConfigPanel'
import { Button } from '@/components/ui/button'
import { buttonVariants } from '@/components/ui/button-variants'
import { ErrorState } from '@/components/ui/PageState'
import { Preview } from '@/components/ui/Preview'
import { ProgressBar } from '@/components/ui/ProgressBar'
import { SoftTag } from '@/components/ui/SoftTag'
import { Remark } from '@/components/versions/Remark'
import { Fact, Facts, Section } from '@/components/versions/Section'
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
  { of: 'open', name: 'Open', colour: 'bg-track' },
] as const

/** What came of the suggestions, first as a sentence. */
function Decided({ details }: { details: RunDetails }) {
  const total = DECISIONS.reduce((sum, { of }) => sum + details[of], 0)
  const decided = total - details.open
  return (
    <Section title="Found" end={total.toLocaleString()}>
      <p className="type-finding text-gray-900">{decided > 0 ? `${decided.toLocaleString()} decided, ${percent(details.right, decided)}% of them right` : 'Nobody has decided yet'}</p>
      <span aria-hidden="true" className="mt-3 flex h-2.5 gap-0.5">
        {DECISIONS.map(({ of, colour }) => details[of] > 0 && <span key={of} className={cn('min-w-0.5 rounded-xs', colour)} style={{ flexGrow: details[of] }} />)}
      </span>
      <dl className="mt-3 grid grid-cols-2 gap-x-8 gap-y-1.5 text-sm">
        {DECISIONS.map(({ of, name, colour }) => (
          <div key={of} className="flex items-center gap-2">
            <span aria-hidden="true" className={cn('size-2.5 shrink-0 rounded-xs', colour)} />
            <dt className="text-gray-900">{name}</dt>
            <dd className="type-figure ml-auto text-gray-900">{details[of].toLocaleString()}</dd>
          </div>
        ))}
      </dl>
    </Section>
  )
}

/** Those of each label. How often it was right only shows once somebody has decided on one. */
function Labels({ details, title, count, hasRight }: { details: RunDetails; title: string; count?: number; hasRight: boolean }) {
  if (details.labels.length === 0) return null
  return (
    <Section
      title={title}
      end={
        hasRight ? (
          <span aria-hidden="true" className="flex text-right">
            <span className="w-16">Right</span>
            <span className="w-16">Found</span>
          </span>
        ) : (
          count?.toLocaleString()
        )
      }
    >
      <ul aria-label={title} className="-my-2 divide-y divide-rule">
        {details.labels.map(({ label_id, name, color, suggested, decided, right }) => (
          <li key={label_id} className="flex h-9 items-center text-gray-900">
            <span className="flex min-w-0 flex-1">
              <SoftTag name={name} color={color} title={name} />
            </span>
            {hasRight && <span className="type-figure w-16 text-right">{decided > 0 ? <><span className="sr-only">right </span>{percent(right, decided)}%</> : <span className="sr-only">nobody has decided</span>}</span>}
            <span className="type-figure w-16 text-right">{suggested.toLocaleString()}<span className="sr-only"> suggested</span></span>
          </li>
        ))}
      </ul>
    </Section>
  )
}

const at = (moment: string) => {
  const date = new Date(moment)
  const time = date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
  return date.toDateString() === new Date().toDateString() ? `Today ${time}` : `${date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}, ${time}`
}

const lower = (text: string) => text.charAt(0).toLowerCase() + text.slice(1)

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
    <div className="border-b border-rule px-6 py-4">
      <p className="type-figure mb-1.5 text-gray-900">
        {done.toLocaleString()} <span className="text-gray-600">/ {total.toLocaleString()}{run.status !== 'failed' && `, ${lower(stateText(run))}`}</span>
      </p>
      <ProgressBar done={done + failed} total={total} isOver={isOver} />
      {run.status === 'failed' && (
        <Remark tone="bad" role="alert" className="mt-3">
          {run.error ?? 'It could not go on'}. What it found so far stays.
        </Remark>
      )}
      {!isOver && <p className="mt-2 text-xs text-gray-600">You can close the browser, it goes on. Clicks and prompts of people who are annotating are answered in between.</p>}
      {(pictures.isPending || shown.length > 0) && (
        <>
          <div className="mt-4 grid grid-cols-3 gap-1">
            {(pictures.isPending ? Array<undefined>(6).fill(undefined) : shown).map((picture, i) => (
              <Preview key={picture?.id ?? i} picture={picture} size="1x" isDashed strokeWidth={1.2} className="aspect-[112/78] rounded-xs" />
            ))}
          </div>
          <p className="mt-2 text-xs text-gray-600">{done > 0 ? (run.suggested > 0 ? 'The last images it found something on' : 'The last images it finished') : 'The first images it will look at'}</p>
        </>
      )}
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
            <Button variant="ghost-danger" className="-ml-4" disabled={isBusy} onClick={() => (isOver ? onRemoveOpen() : void actions.stop(run))}>
              {isOver ? 'Remove open ones' : run.status === 'waiting' ? 'Cancel it' : 'Stop'}
            </Button>
          )}
          <span className="ml-auto flex gap-2">
            {isOver && canManage && left > 0 ? (
              <Button isLoading={isBusy} onClick={() => void actions.goOn(run)}>
                Continue
              </Button>
            ) : isOver && canManage ? (
              <Button variant="outline" disabled={!details} onClick={() => details && onAgain(againFrom(run, details.choice))}>
                Run again
              </Button>
            ) : (
              <Link to="/dashboard/projects/$projectId" params={{ projectId: String(projectId) }} search={{ tab: 'explore', view: encodeExploreView({ filters: { has_suggestions: true } }) }} className={buttonVariants({ variant: 'outline' })}>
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
        <div role="status" aria-label="Loading what came of it" className="space-y-3 border-b border-rule px-6 py-4">
          <span className="skeleton block h-6 w-36" />
          <span className="skeleton block h-2.5 w-full" />
          <span className="skeleton block h-12 w-full" />
        </div>
      ) : (
        <>
          {run.suggested > 0 && (isResult || hasDecided) && <Decided details={details} />}
          {run.suggested === 0 && isResult && (
            <div className="border-b border-rule px-6 py-4">
              <p className="type-finding text-gray-900">Nothing new</p>
              <p className="mt-1 text-sm text-gray-600">{run.known > 0 ? `It found ${plural(run.known, 'object')} that were labelled, suggested or rejected before.` : `It was never ${run.percent}% sure of anything. A lower line finds more.`}</p>
            </div>
          )}
          <Labels details={details} title={isResult || hasDecided ? 'By label' : 'Suggested so far'} count={isResult || hasDecided ? undefined : run.suggested} hasRight={hasDecided} />
          {details.jobs.length > 0 && isOver && (
            <Section title="Still to review" end={details.open.toLocaleString()}>
              <ul aria-label="Still to review" className="-my-3 divide-y divide-rule">
                {details.jobs.map(({ job_id, task_name, open, image_id }) => (
                  <li key={job_id} className="flex items-center gap-4 py-3">
                    <span className="min-w-0 flex-1">
                      <span title={task_name} className="type-name block truncate text-gray-900">{task_name}</span>
                      <span className="block text-xs text-gray-600">Job {job_id}, {open.toLocaleString()} open</span>
                    </span>
                    <Link to="/annotation" search={{ jobId: String(job_id), imageId: image_id }} aria-label={`Review ${task_name}, job ${job_id}`} className={cn(buttonVariants({ variant: 'open', size: 'sm' }), 'min-w-22')}>
                      Review
                    </Link>
                  </li>
                ))}
              </ul>
              {details.job_count > details.jobs.length && <p className="mt-4 text-xs text-gray-600">And {plural(details.job_count - details.jobs.length, 'more job', 'more jobs')} with fewer open ones</p>}
            </Section>
          )}
          {failed > 0 && (
            <details className="group border-b border-rule px-6 py-3">
              <summary className="flex cursor-pointer list-none items-center gap-3 rounded-xs [&::-webkit-details-marker]:hidden">
                <Remark tone="warning" className="flex-1">
                  <span className="underline-offset-2 group-hover:underline">{plural(failed, 'image')} left out</span>
                </Remark>
                {canManage && isOver && (
                  <Button
                    variant="outline"
                    size="sm"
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
              <ul className="mt-2 space-y-2 text-xs">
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
      <Section title="Details">
        <Facts>
          <Fact name="Model">{run.model_name}</Fact>
          <Fact name="Images">{imagesText(run)}</Fact>
          <Fact name="Looks for">{run.names.slice(0, 30).map(({ name }) => name).join(', ')}{run.names.length > 30 && ` and ${run.names.length - 30} more`}</Fact>
          <Fact name="Keeps from">{run.percent}% sure</Fact>
          {run.known > 0 && run.suggested > 0 && <Fact name="Found again">{run.known.toLocaleString()} that were there or rejected before</Fact>}
          <Fact name="Started">{at(run.created_at)}{run.created_by && ` by ${run.created_by}`}</Fact>
          {run.finished_at && isOver && <Fact name="Ended">{at(run.finished_at)}</Fact>}
        </Facts>
      </Section>
    </ConfigPanel>
  )
}
