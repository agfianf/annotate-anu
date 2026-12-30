/** The compact lists and cards of the home page: lead spotlight, jobs to go on with, jobs to review, QC reviews, and recently active projects. */

import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { ProjectShape } from '@/components/projects/ProjectShape';
import { buttonVariants } from '@/components/ui/button-variants';
import { AlertTriangle, ArrowRight, ClipboardCheck, Images, ListTodo, Play } from '@/components/ui/icons';
import { Count } from '@/components/ui/ListGroup';
import { ProgressBar } from '@/components/ui/ProgressBar';
import { StatusBadge } from '@/components/ui/StatusBadge';
import type { Project } from '@/lib/api-client';
import { formatRelativeTime, percent, plural } from '@/lib/format';
import { nextStep, type WorkItem } from '@/lib/my-work';
import type { ProjectOverview } from '@/lib/previews';
import type { QCSession } from '@/lib/qc-client';
import { progressOf } from '@/lib/review-list';
import { isReturned } from '@/lib/status';
import { cn } from '@/lib/utils';
import { jobName } from './names';

const rowClass =
  'group flex items-center gap-3 border-b border-gray-100 bg-white px-4 py-2.5 transition-colors hover:bg-brand-50/70 focus-visible:-outline-offset-2';

const actionClass = cn(
  buttonVariants({ variant: 'outline', size: 'sm' }),
  'h-8 shrink-0 border-gray-200 group-hover:border-brand-300 group-hover:bg-white group-hover:text-accent-foreground'
);

export function SectionTitle({ id, title, count, children }: { id: string; title: string; count?: string | number; children?: ReactNode }) {
  return (
    <div className="flex min-h-11 flex-wrap items-center gap-2 border-b border-gray-200 bg-white px-4 py-1.5">
      <h2 id={id} className="truncate text-sm font-semibold text-gray-900">
        {title}
      </h2>
      {count !== undefined && <Count>{count}</Count>}
      {children && <div className="ml-auto flex shrink-0 items-center gap-2 text-xs text-gray-600">{children}</div>}
    </div>
  );
}

/** Spotlight card for the single highest-priority job to continue or fix right away. */
export function LeadJobCard({ item: { job, task, project } }: { item: WorkItem }) {
  const returned = isReturned(job);
  const pct = percent(job.annotated_images, job.total_images);
  const remaining = Math.max(0, job.total_images - job.annotated_images);

  return (
    <div
      className={cn(
        'border-b border-gray-200 bg-white p-4',
        returned && 'bg-red-50/40'
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <ProjectShape id={project.id} className="size-12 shrink-0" />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-gray-600">
                {returned ? 'Needs your attention first' : 'Continue where you left off'}
              </span>
              <StatusBadge status={returned ? 'rejected' : job.status} className="px-2 py-px" />
            </div>
            <p className="mt-0.5 truncate text-base font-semibold text-gray-900" title={`${project.name}, ${task.name}`}>
              {project.name} <span className="font-normal text-gray-500">/</span> {task.name}
            </p>
            <p className="mt-0.5 text-xs text-gray-600">
              {jobName(job)} · Updated {formatRelativeTime(job.updated_at)}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Link
            to="/dashboard/projects/$projectId/tasks/$taskId"
            params={{ projectId: String(project.id), taskId: String(task.id) }}
            className={buttonVariants({ variant: 'outline', size: 'sm' })}
          >
            Task jobs
          </Link>
          <Link
            to="/annotation"
            search={{ jobId: String(job.id) }}
            className={buttonVariants({ size: 'sm' })}
          >
            <Play />
            {nextStep(job)} job #{job.id}
          </Link>
        </div>
      </div>

      {returned && job.rejection_reason && (
        <div className="mt-3 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-red-600" />
          <p className="min-w-0 [overflow-wrap:anywhere]">
            <span className="font-semibold">Reviewer feedback:</span> “{job.rejection_reason}”
          </p>
        </div>
      )}

      <div className="mt-3 flex items-center gap-3">
        <ProgressBar done={job.annotated_images} total={job.total_images} className="h-2 flex-1" />
        <span className="shrink-0 text-xs font-medium tabular-nums text-gray-700">
          {pct}% · {job.annotated_images.toLocaleString()} of {job.total_images.toLocaleString()}
          {remaining > 0 ? ` (${remaining.toLocaleString()} left)` : ' annotated'}
        </span>
      </div>
    </div>
  );
}

/** `isLead` keeps the button on a phone, where the bar on top has none for the job to go on with. */
export function JobRow({ item: { job, task, project }, isLead }: { item: WorkItem; isLead?: boolean }) {
  const returned = isReturned(job);
  const name = `${project.name}, ${task.name}`;
  const pct = percent(job.annotated_images, job.total_images);
  return (
    <li>
      <Link to="/annotation" search={{ jobId: String(job.id) }} className={rowClass}>
        <ProjectShape id={project.id} className="size-10" />
        <span className="min-w-0 flex-1">
          <span title={name} className="block truncate text-sm font-medium text-gray-900">
            {name}
          </span>
          <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-gray-600">
            <span className="min-w-0 truncate">{jobName(job)}</span>
            <StatusBadge status={returned ? 'rejected' : job.status} className="px-2 py-px" />
            <span className="max-sm:hidden text-gray-500">{formatRelativeTime(job.updated_at)}</span>
          </span>
          {returned && (
            <span title={job.rejection_reason ?? undefined} className="mt-1 line-clamp-6 text-xs text-red-700 [overflow-wrap:anywhere] sm:line-clamp-2">
              Reviewer: “{job.rejection_reason}”
            </span>
          )}
        </span>
        <span className={cn('shrink-0 text-right sm:w-36', isLead ? 'w-16' : 'w-20')}>
          <span className="block text-xs tabular-nums text-gray-700">
            {job.annotated_images.toLocaleString()} / {job.total_images.toLocaleString()}
            <span className="ml-1 text-gray-500 max-sm:hidden">({pct}%)</span>
          </span>
          <ProgressBar done={job.annotated_images} total={job.total_images} className="mt-1.5" />
        </span>
        <span className={cn(actionClass, 'w-20', isLead ? 'max-sm:border-primary max-sm:bg-primary max-sm:text-primary-foreground' : 'max-sm:hidden')}>{nextStep(job)}</span>
      </Link>
    </li>
  );
}

export function ReviewRow({ item: { job, task, project } }: { item: WorkItem }) {
  const name = `${project.name}, ${task.name}`;
  const person = job.assignee?.full_name || job.assignee?.username;
  return (
    <li>
      <Link
        to="/dashboard/projects/$projectId/tasks/$taskId"
        params={{ projectId: String(project.id), taskId: String(task.id) }}
        search={{ status: job.status }}
        className={rowClass}
      >
        <ProjectShape id={project.id} className="size-10" />
        <span className="min-w-0 flex-1">
          <span title={name} className="block truncate text-sm font-medium text-gray-900">
            {name}
          </span>
          <span className="block truncate text-xs leading-4 text-gray-600">
            {jobName(job)}
            {person && `, ${person}`}
          </span>
          <span className="block text-xs leading-4 tabular-nums text-gray-600">
            {job.annotated_images.toLocaleString()} of {job.total_images.toLocaleString()} with annotations
          </span>
        </span>
        <span className={actionClass}>Review</span>
      </Link>
    </li>
  );
}

export function QualityReviewRow({ session, projectName }: { session: QCSession; projectName?: string }) {
  const { judged, total } = progressOf(session);
  const pct = total !== null && total > 0 ? percent(judged, total) : 0;
  return (
    <li>
      <Link
        to="/dashboard/qc"
        search={{ sessionId: session.id }}
        className={rowClass}
      >
        <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-brand-50 text-brand-700">
          <ClipboardCheck className="size-4" />
        </span>
        <span className="min-w-0 flex-1">
          <span title={session.name} className="block truncate text-sm font-medium text-gray-900">
            {session.name}
          </span>
          <span className="mt-0.5 flex items-center gap-2 text-xs text-gray-600">
            {projectName && <span className="truncate">{projectName}</span>}
            <span className="shrink-0 tabular-nums text-gray-500">
              {total !== null && total > 0 ? `${judged.toLocaleString()} / ${total.toLocaleString()} (${pct}%)` : 'Ready'}
            </span>
          </span>
          {total !== null && total > 0 && <ProgressBar done={judged} total={total} className="mt-1.5" />}
        </span>
        <ArrowRight className="size-4 shrink-0 text-gray-400 transition-colors group-hover:text-brand-700" />
      </Link>
    </li>
  );
}

export function ProjectRow({ project, overview }: { project: Project; overview: ProjectOverview | undefined }) {
  const projectId = String(project.id);
  const total = overview?.total_images ?? 0;
  const done = overview?.annotated_images ?? 0;
  const pct = percent(done, total);
  const updated = overview?.changed_at ?? project.updated_at;

  return (
    <li className="border-b border-gray-100 bg-white transition-colors hover:bg-brand-50/40">
      <div className="flex items-start gap-3 px-4 py-2.5">
        <Link to="/dashboard/projects/$projectId" params={{ projectId }} className="shrink-0 rounded-md">
          <ProjectShape id={project.id} className="size-10" />
        </Link>
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-2">
            <Link
              to="/dashboard/projects/$projectId"
              params={{ projectId }}
              title={project.name}
              className="truncate text-sm font-medium text-gray-900 hover:text-brand-700 hover:underline"
            >
              {project.name}
            </Link>
            <span className="shrink-0 text-[11px] tabular-nums text-gray-500">
              {formatRelativeTime(updated)}
            </span>
          </div>
          {overview && (
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs tabular-nums text-gray-600">
              <span>{plural(overview.task_count, 'task')}</span>
              <span>·</span>
              <span>
                {total > 0 ? `${done.toLocaleString()} / ${total.toLocaleString()} (${pct}%)` : 'No images yet'}
              </span>
            </div>
          )}
          {overview && total > 0 && <ProgressBar done={done} total={total} className="mt-1.5" />}
          <div className="mt-2 flex items-center gap-1.5">
            <Link
              to="/dashboard/projects/$projectId"
              params={{ projectId }}
              search={{ tab: 'tasks' }}
              className="inline-flex h-6 items-center gap-1 rounded-md border border-gray-200 bg-white px-2 text-[11px] font-medium text-gray-700 transition-colors hover:border-brand-300 hover:bg-brand-50 hover:text-brand-700"
            >
              <ListTodo className="size-3" />
              Tasks
            </Link>
            <Link
              to="/dashboard/projects/$projectId"
              params={{ projectId }}
              search={{ tab: 'explore' }}
              className="inline-flex h-6 items-center gap-1 rounded-md border border-gray-200 bg-white px-2 text-[11px] font-medium text-gray-700 transition-colors hover:border-brand-300 hover:bg-brand-50 hover:text-brand-700"
            >
              <Images className="size-3" />
              Explore
            </Link>
          </div>
        </div>
      </div>
    </li>
  );
}

export function RowSkeletons({ count }: { count: number }) {
  return (
    <div role="status" aria-label="Loading">
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="flex h-16 items-center gap-3 border-b border-gray-100 bg-white px-4">
          <div className="skeleton size-10 shrink-0 rounded-md" />
          <div className="flex-1 space-y-2">
            <div className="skeleton h-4 w-40 max-w-full" />
            <div className="skeleton h-3 w-28 max-w-full" />
          </div>
        </div>
      ))}
    </div>
  );
}
