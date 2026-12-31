import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useEffect, useRef } from 'react'
import AssigneeDropdown from '@/components/AssigneeDropdown'
import { stepOf } from '@/components/jobs/job-list'
import { COLUMN_CONFIGS } from '@/components/kanban/types'
import SplitSelect from '@/components/table/SplitSelect'
import { Button } from '@/components/ui/button'
import { buttonVariants } from '@/components/ui/button-variants'
import { Panel, rowClass } from '@/components/ui/Panel'
import { Preview } from '@/components/ui/Preview'
import { SidePanel } from '@/components/ui/SidePanel'
import { StatusDot } from '@/components/ui/StatusDot'
import { useDialog } from '@/hooks/useDialog'
import { encodeExploreView } from '@/hooks/useExploreUrlSync'
import type { Job, Task } from '@/lib/api-client'
import { describeError } from '@/lib/api-error'
import { formatDate, formatRelativeTime } from '@/lib/format'
import { openJobs } from '@/lib/my-work'
import { previewsQuery } from '@/lib/previews'
import { jobsQuery } from '@/lib/queries'
import { isReturned } from '@/lib/status'
import { cn } from '@/lib/utils'
import { useDetailsCover } from './details-cover'
import { DETAILS_ID } from './task-focus'
import { imagesNote, personName } from './task-list'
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
        title={<span id={DETAILS_ID} tabIndex={-1} data-autofocus title={task.name} className="line-clamp-3 whitespace-normal outline-none wrap-anywhere">{task.name}</span>}
        badge={<StatusDot status={task.status} className="ml-1 shrink-0" />}
        onClose={onClose}
        className="overscroll-contain"
      >
        <Images task={task} projectId={projectId} />
        <Panel id="task-facts" title="Details">
          <dl className="grid grid-cols-[96px_minmax(0,1fr)] items-center gap-x-4 gap-y-2.5 px-4 py-4 text-sm text-gray-900 sm:px-6 [&>dt]:text-gray-600">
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
            <dt>Number</dt>
            <dd className="type-figure">#{task.id}</dd>
            <dt>Created</dt>
            <dd className="type-figure" title={new Date(task.created_at).toLocaleString()}>{formatDate(task.created_at)}</dd>
            <dt>Updated</dt>
            <dd className="type-figure" title={new Date(task.updated_at).toLocaleString()}>{formatRelativeTime(task.updated_at)}</dd>
          </dl>
        </Panel>
        {/* Below what can be changed, which many jobs would push out of sight */}
        <Jobs task={task} projectId={projectId} userId={userId} canManage={canManage} />
      </SidePanel>
    </div>
  )
}

function Images({ task, projectId }: { task: Task; projectId: string }) {
  const { data, isError } = useQuery({ ...previewsQuery('tasks', [task.id], PICTURES), enabled: task.total_images > 0 })
  const pictures = data?.[task.id] ?? []
  const count = data ? pictures.length : isError ? 0 : Math.min(task.total_images, PICTURES)

  if (task.total_images === 0) return <p className="border-b border-rule px-4 py-4 text-sm text-gray-600 sm:px-6">This task has no images.</p>
  return (
    <Panel
      id="task-images"
      title={<>Images <span className="ml-1 text-gray-900" title={imagesNote(task) ?? undefined}>{task.annotated_images.toLocaleString()}</span> / {task.total_images.toLocaleString()}</>}
      end={
        <Link
          to="/dashboard/projects/$projectId"
          params={{ projectId }}
          search={{ tab: 'explore', view: encodeExploreView({ filters: { task_ids: [task.id] } }) }}
          className="hover:underline"
        >
          See all in Explore
        </Link>
      }
    >
      {count > 0 && (
        <div className="grid grid-cols-3 gap-1 border-b border-rule px-4 py-4 sm:px-6">
          {Array.from({ length: count }, (_, index) => (
            <Preview key={pictures[index]?.id ?? index} size="1x" picture={pictures[index]} className="aspect-[112/78] rounded-xs" />
          ))}
        </div>
      )}
    </Panel>
  )
}

function Jobs({ task, projectId, userId, canManage }: { task: Task; projectId: string; userId?: string; canManage: boolean }) {
  const { data: jobs, error, isFetching, refetch } = useQuery(jobsQuery(task.id))
  // One's own next job is the main thing to do here, so it comes first.
  const next = jobs && openJobs(jobs).find((job) => job.assignee_id === userId)
  const shown = jobs && (next ? [next, ...jobs.filter((job) => job !== next)] : jobs).slice(0, JOBS)

  return (
    <Panel
      id="task-jobs"
      title="Jobs"
      className="border-y border-rule"
      end={
        <Link to="/dashboard/projects/$projectId/tasks/$taskId" params={{ projectId, taskId: String(task.id) }} className="hover:underline">
          {jobs && jobs.length > 1 ? `All ${jobs.length.toLocaleString()} jobs` : 'All jobs'}
        </Link>
      }
    >
      {error && !jobs ? (
        <div role="alert" className="px-4 py-4 text-sm text-gray-700 sm:px-6">
          Could not load the jobs. {describeError(error)}
          <Button variant="outline" size="sm" className="mt-2 flex" onClick={() => void refetch()} isLoading={isFetching}>
            Try again
          </Button>
        </div>
      ) : !shown ? (
        <div role="status" aria-label="Loading the jobs">
          {[0, 1].map((index) => (
            <div key={index} className={cn(rowClass, 'h-[61px]')}>
              <span className="flex-1 space-y-2">
                <span className="skeleton block h-4 w-20" />
                <span className="skeleton block h-3 w-28" />
              </span>
              <span className="skeleton h-9 w-[88px]" />
            </div>
          ))}
        </div>
      ) : shown.length === 0 ? (
        <p className="px-4 py-4 text-sm text-gray-600 sm:px-6">This task has no jobs.</p>
      ) : (
        <ul aria-label={`Jobs of ${task.name}`}>
          {shown.map((job) => (
            <JobRow key={job.id} job={job} step={stepOf(job, userId, canManage)} />
          ))}
        </ul>
      )}
    </Panel>
  )
}

function JobRow({ job, step }: { job: Job; step: string }) {
  const isBack = isReturned(job)
  return (
    <li className={cn(rowClass, 'flex-wrap gap-y-1')}>
      <div className="min-w-0 flex-1">
        <p className="type-name text-gray-900">Job #{job.id}</p>
        <p className="truncate text-xs text-gray-600">{personName(job.assignee) || (job.assignee_id ? 'Assigned' : 'Nobody yet')}</p>
      </div>
      <div className="w-[92px] shrink-0">
        <StatusDot status={isBack ? 'rejected' : job.status} />
        <p className="type-figure text-gray-900" title={imagesNote(job) ?? undefined}>
          {job.annotated_images.toLocaleString()} <span className="text-gray-600">/ {job.total_images.toLocaleString()}</span>
        </p>
      </div>
      <Link to="/annotation" search={{ jobId: String(job.id) }} aria-label={`${step} job ${job.id}`} className={cn(buttonVariants({ variant: 'open' }), 'min-w-22')}>
        {step}
      </Link>
      {isBack && (
        <p className="line-clamp-2 w-full text-xs text-gray-700 wrap-anywhere" title={job.rejection_reason ?? undefined}>
          “{job.rejection_reason}”
        </p>
      )}
    </li>
  )
}
