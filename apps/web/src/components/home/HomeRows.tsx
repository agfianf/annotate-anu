/** The compact lists of the home page: jobs to go on with, jobs to review, and projects. No pictures: the shape of the project stands in their place. Each row is one link. */

import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { ProjectShape } from '@/components/projects/ProjectShape';
import { buttonVariants } from '@/components/ui/button-variants';
import { Count } from '@/components/ui/ListGroup';
import { ProgressBar } from '@/components/ui/ProgressBar';
import { StatusBadge } from '@/components/ui/StatusBadge';
import type { Project } from '@/lib/api-client';
import { nextStep, type WorkItem } from '@/lib/my-work';
import type { ProjectOverview } from '@/lib/previews';
import { isReturned } from '@/lib/status';
import { cn } from '@/lib/utils';
import { jobName } from './names';

const rowClass =
  'group flex items-center gap-3 border-b border-gray-100 bg-white px-4 py-2 transition-colors hover:bg-brand-50/70 focus-visible:-outline-offset-2';

const actionClass = cn(
  buttonVariants({ variant: 'outline', size: 'sm' }),
  'h-8 shrink-0 border-gray-200 group-hover:border-brand-300 group-hover:bg-white group-hover:text-accent-foreground'
);

export function SectionTitle({ id, title, count, children }: { id: string; title: string; count?: string | number; children?: ReactNode }) {
  return (
    <div className="flex min-h-11 items-center gap-2 border-b border-gray-200 bg-white px-4">
      <h2 id={id} className="truncate text-sm font-semibold text-gray-900">
        {title}
      </h2>
      {count !== undefined && <Count>{count}</Count>}
      {children && <span className="ml-auto shrink-0 text-xs text-gray-600">{children}</span>}
    </div>
  );
}

/** `isLead` keeps the button on a phone, where the bar on top has none for the job to go on with. */
export function JobRow({ item: { job, task, project }, isLead }: { item: WorkItem; isLead?: boolean }) {
  const returned = isReturned(job);
  const name = `${project.name}, ${task.name}`;
  return (
    <li>
      <Link to="/annotation" search={{ jobId: String(job.id) }} className={rowClass}>
        <ProjectShape id={project.id} className="size-11" />
        <span className="min-w-0 flex-1">
          <span title={name} className="block truncate text-sm font-medium text-gray-900">
            {name}
          </span>
          <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-gray-600">
            <span className="min-w-0 truncate">{jobName(job)}</span>
            <StatusBadge status={returned ? 'rejected' : job.status} className="px-2 py-px" />
          </span>
          {returned && (
            <span title={job.rejection_reason ?? undefined} className="mt-1 line-clamp-6 text-xs text-red-700 [overflow-wrap:anywhere] sm:line-clamp-3">
              Reviewer: “{job.rejection_reason}”
            </span>
          )}
        </span>
        <span className={cn('shrink-0 text-right sm:w-36', isLead ? 'w-16' : 'w-20')}>
          <span className="block text-xs tabular-nums text-gray-600">
            {job.annotated_images.toLocaleString()} of {job.total_images.toLocaleString()}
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
        <ProjectShape id={project.id} className="size-11" />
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

export function ProjectRow({ project, overview }: { project: Project; overview: ProjectOverview | undefined }) {
  return (
    <li>
      <Link to="/dashboard/projects/$projectId" params={{ projectId: String(project.id) }} className={rowClass}>
        <ProjectShape id={project.id} className="size-11" />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-3">
            <span title={project.name} className="truncate text-sm font-medium text-gray-900">
              {project.name}
            </span>
            {overview && (
              <span className="shrink-0 text-xs tabular-nums text-gray-600">
                {overview.total_images > 0 ? `${overview.annotated_images.toLocaleString()} of ${overview.total_images.toLocaleString()}` : 'No images yet'}
              </span>
            )}
          </span>
          {project.description && (
            <span title={project.description} className="block truncate text-xs leading-4 text-gray-600">
              {project.description}
            </span>
          )}
          {overview && overview.total_images > 0 && <ProgressBar done={overview.annotated_images} total={overview.total_images} className="mt-1.5" />}
        </span>
      </Link>
    </li>
  );
}

export function RowSkeletons({ count }: { count: number }) {
  return (
    <div role="status" aria-label="Loading">
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="flex h-16 items-center gap-3 border-b border-gray-100 bg-white px-4">
          <div className="skeleton size-11 shrink-0 rounded-md" />
          <div className="flex-1 space-y-2">
            <div className="skeleton h-4 w-40 max-w-full" />
            <div className="skeleton h-3 w-28 max-w-full" />
          </div>
        </div>
      ))}
    </div>
  );
}
