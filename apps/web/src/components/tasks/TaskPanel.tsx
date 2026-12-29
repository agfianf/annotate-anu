import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useEffect, useRef, type ReactNode } from 'react'
import AssigneeDropdown from '@/components/AssigneeDropdown'
import { COLUMN_CONFIGS } from '@/components/kanban/types'
import SplitSelect from '@/components/table/SplitSelect'
import { Button } from '@/components/ui/button'
import { buttonVariants } from '@/components/ui/button-variants'
import { ListGroup } from '@/components/ui/ListGroup'
import { Preview } from '@/components/ui/Preview'
import { SidePanel } from '@/components/ui/SidePanel'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { useDialog } from '@/hooks/useDialog'
import { encodeExploreView } from '@/hooks/useExploreUrlSync'
import type { Job, Task } from '@/lib/api-client'
import { describeError } from '@/lib/api-error'
import { formatDate, formatRelativeTime, plural } from '@/lib/format'
import { nextStep, openJobs } from '@/lib/my-work'
import { previewsQuery } from '@/lib/previews'
import { jobsQuery } from '@/lib/queries'
import { isFinished, isReturned } from '@/lib/status'
import { cn } from '@/lib/utils'
import { useDetailsCover } from './details-cover'
import { DETAILS_ID } from './task-focus'
import { personName } from './task-list'
import type { TaskActions } from './types'

const PICTURES = 6
/** A task can have a hundred jobs. The rest are on their own page. */
const JOBS = 10

type TaskPanelProps = { task: Task; userId?: string; onClose: () => void } & Pick<TaskActions, 'projectId' | 'canManage' | 'onSplitChange' | 'onAssigneeChange'>

/** The details of the chosen task: its pictures, its jobs, and what can be changed. */
export function TaskPanel({ task, userId, projectId, canManage, onClose, onSplitChange, onAssigneeChange }: TaskPanelProps) {
  const element = useRef<HTMLDivElement>(null)
  const isCovering = useDetailsCover()
  // Over the page it is a dialog: the focus moves in and stays in.
  useDialog(element, isCovering, onClose)
  // Next to the page it takes the focus as well, unless the arrow keys are going through the tasks.
  useEffect(() => {
    if (!document.activeElement?.matches('[data-task]')) document.getElementById(DETAILS_ID)?.focus({ preventScroll: true })
  }, [])
  const split = COLUMN_CONFIGS[task.split ?? 'null'].title

  return (
    <div ref={element} className="contents" {...(isCovering && { role: 'dialog', 'aria-modal': true, 'aria-labelledby': DETAILS_ID })}>
      <SidePanel
        label={`Details of ${task.name}`}
        title={<span id={DETAILS_ID} tabIndex={-1} data-autofocus title={task.name} className="line-clamp-3 whitespace-normal leading-5 outline-none wrap-anywhere">{task.name}</span>}
        badge={<StatusBadge status={task.status} className="shrink-0" />}
        onClose={onClose}
        className="overscroll-contain"
      >
        <Pictures task={task} projectId={projectId} />
        <ListGroup title="Details">
          <dl className="grid grid-cols-[96px_minmax(0,1fr)] items-center gap-x-4 gap-y-2.5 px-[18px] py-4 text-[13px] text-gray-900 [&>dt]:text-gray-600">
            <dt>Split</dt>
            <dd>{canManage ? <SplitSelect value={task.split} onChange={(next) => void onSplitChange(task.id, next)} label={`Split of ${task.name}, in the details`} /> : split}</dd>
            <dt>Assigned to</dt>
            <dd>
              {canManage ? (
                <AssigneeDropdown
                  projectId={projectId}
                  addMember="here"
                  value={task.assignee_id}
                  assignedUser={task.assignee}
                  onChange={(assigneeId) => void onAssigneeChange(task.id, assigneeId)}
                  size="sm"
                  label={`Assignee of ${task.name}, in the details`}
                />
              ) : (
                personName(task.assignee) || 'Nobody'
              )}
            </dd>
            {task.description && (
              <>
                <dt className="self-start">Description</dt>
                <dd className="whitespace-pre-line wrap-anywhere">{task.description}</dd>
              </>
            )}
            <dt>Created</dt>
            <dd title={new Date(task.created_at).toLocaleString()}>{formatDate(task.created_at)}</dd>
            <dt>Last change</dt>
            <dd title={new Date(task.updated_at).toLocaleString()}>{formatRelativeTime(task.updated_at)}</dd>
          </dl>
        </ListGroup>
        {/* Below what can be changed, which many jobs would push out of sight */}
        <Jobs task={task} projectId={projectId} userId={userId} />
      </SidePanel>
    </div>
  )
}

function Pictures({ task, projectId }: { task: Task; projectId: string }) {
  const { data, isError } = useQuery({ ...previewsQuery('tasks', [task.id], PICTURES), enabled: task.total_images > 0 })
  const pictures = data?.[task.id] ?? []
  const count = data ? pictures.length : isError ? 0 : Math.min(task.total_images, PICTURES)
  const done = task.annotated_images.toLocaleString()

  if (task.total_images === 0) return <p className="px-[18px] py-4 text-[13px] text-gray-600">This task has no images.</p>
  return (
    <div className="px-[18px] py-3">
      {count > 0 && (
        <div className="mb-3 grid grid-cols-3 gap-1">
          {Array.from({ length: count }, (_, index) => (
            <Preview key={pictures[index]?.id ?? index} size="1x" picture={pictures[index]} className="aspect-[112/78] rounded" />
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-x-3 text-xs">
        <span className="tabular-nums text-gray-600">
          {done} of {plural(task.total_images, 'image')} {isFinished(task.status) && task.annotated_images < task.total_images ? 'with annotations' : 'done'}
        </span>
        <Link
          to="/dashboard/projects/$projectId"
          params={{ projectId }}
          search={{ tab: 'explore', view: encodeExploreView({ filters: { task_ids: [task.id] } }) }}
          className="rounded py-0.5 font-medium text-brand-700 hover:underline"
        >
          See all in Explore
        </Link>
      </div>
    </div>
  )
}

function Jobs({ task, projectId, userId }: { task: Task; projectId: string; userId?: string }) {
  const { data: jobs, error, isFetching, refetch } = useQuery(jobsQuery(task.id))
  // One's own next job is the main thing to do here, so it comes first.
  const next = jobs && openJobs(jobs).find((job) => job.assignee_id === userId)
  const shown = jobs && (next ? [next, ...jobs.filter((job) => job !== next)] : jobs).slice(0, JOBS)
  const allJobs = (text: ReactNode, className?: string) => (
    <Link to="/dashboard/projects/$projectId/tasks/$taskId" params={{ projectId, taskId: String(task.id) }} className={cn('rounded font-medium text-brand-700 hover:underline', className)}>
      {text}
    </Link>
  )

  return (
    <ListGroup title="Jobs" count={jobs?.length} note={allJobs('All jobs')}>
      {error && !jobs ? (
        <div role="alert" className="px-[18px] py-4 text-[13px] text-gray-700">
          Could not load the jobs. {describeError(error)}
          <Button variant="outline" size="sm" className="mt-2 flex" onClick={() => void refetch()} isLoading={isFetching}>
            Try again
          </Button>
        </div>
      ) : !shown ? (
        <div role="status" aria-label="Loading the jobs">
          {[0, 1].map((index) => (
            <div key={index} className="flex h-[66px] flex-col justify-center gap-2 border-b border-gray-200 px-[18px]">
              <span className="skeleton h-4 w-40" />
              <span className="skeleton h-3 w-28" />
            </div>
          ))}
        </div>
      ) : shown.length === 0 ? (
        <p className="border-b border-gray-200 px-[18px] py-4 text-[13px] text-gray-600">This task has no jobs.</p>
      ) : (
        <ul aria-label={`Jobs of ${task.name}`}>
          {shown.map((job) => (
            <JobRow key={job.id} job={job} isNext={job === next} />
          ))}
          {jobs.length > shown.length && <li className="border-b border-gray-200 px-[18px] py-3 text-[13px]">{allJobs(`See all ${jobs.length.toLocaleString()} jobs`)}</li>}
        </ul>
      )}
    </ListGroup>
  )
}

function JobRow({ job, isNext }: { job: Job; isNext: boolean }) {
  const isBack = isReturned(job)
  const step = isNext ? nextStep(job) : 'Open'
  const count = `${job.annotated_images.toLocaleString()} of ${job.total_images.toLocaleString()}`
  return (
    <li className="flex min-h-[66px] items-center gap-3 border-b border-gray-200 px-[18px] py-2.5">
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-2 text-sm font-semibold text-gray-900">
          Job #{job.id}
          <StatusBadge status={isBack ? 'rejected' : job.status} />
        </p>
        <p className="mt-[3px] flex text-xs text-gray-600">
          <span className="truncate">{personName(job.assignee) || (job.assignee_id ? 'Assigned' : 'Nobody')}</span>
          <span className="shrink-0 whitespace-pre tabular-nums">, {count}{isFinished(job.status) && job.annotated_images < job.total_images && ' with annotations'}</span>
        </p>
        {isBack && (
          <p className="mt-1 line-clamp-2 text-xs text-red-700" title={job.rejection_reason ?? undefined}>
            {job.rejection_reason}
          </p>
        )}
      </div>
      <Link to="/annotation" search={{ jobId: String(job.id) }} aria-label={`${step} job ${job.id}`} className={cn(buttonVariants({ variant: isNext ? 'default' : 'outline', size: 'sm' }), 'h-8 text-[13px]')}>
        {step}
      </Link>
    </li>
  )
}
