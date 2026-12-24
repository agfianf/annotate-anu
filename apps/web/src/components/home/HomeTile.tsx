/** A large picture with the words on it: the name, how far it is, and what to do next. It is one link as a whole. */

import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { buttonVariants } from '@/components/ui/button-variants';
import { Image } from '@/components/ui/icons';
import { Preview } from '@/components/ui/Preview';
import { ProgressBar } from '@/components/ui/ProgressBar';
import { StatusBadge } from '@/components/ui/StatusBadge';
import type { Project } from '@/lib/api-client';
import { nextStep, type WorkItem } from '@/lib/my-work';
import type { PreviewPicture, ProjectOverview } from '@/lib/previews';
import { isReturned } from '@/lib/status';
import { cn } from '@/lib/utils';
import { jobName } from './names';

const tileClass = 'group relative block size-full overflow-hidden rounded bg-gray-200 ring-1 ring-gray-200';

interface FaceProps {
  picture: PreviewPicture | null | undefined;
  size: '2x' | '3x' | '4x';
  name: string;
  detail?: string | null;
  progress?: { done: number; total: number };
  /** Above the bar, on the left. */
  children?: ReactNode;
  action?: ReactNode;
}

function Face({ picture, size, name, detail, progress, children, action }: FaceProps) {
  return (
    <>
      <span aria-hidden="true">
        <Preview picture={picture} size={size} className="absolute inset-0" />
        {picture === null && <Image className="absolute left-1/2 top-1/2 size-8 -translate-x-1/2 -translate-y-1/2 text-gray-400" />}
      </span>
      <span className="absolute inset-x-1.5 top-1.5 flex items-start justify-between gap-2">
        <span className="min-w-0 rounded-[3px] bg-chip/90 px-2 py-0.5 text-white">
          <span title={name} className="block truncate text-[13px] font-medium leading-5">
            {name}
          </span>
          {detail && (
            <span title={detail} className="block truncate text-xs leading-4 text-gray-200">
              {detail}
            </span>
          )}
        </span>
        {progress && (
          <span className="shrink-0 rounded-full bg-chip px-2 py-px text-[11px] font-semibold leading-[18px] tabular-nums text-white">
            {progress.done.toLocaleString()} / {progress.total.toLocaleString()}
            <span className="sr-only"> images done</span>
          </span>
        )}
      </span>
      {(children || action) && (
        <span className="absolute inset-x-1.5 bottom-3 flex items-end justify-between gap-2">
          <span className="flex min-w-0 flex-col items-start gap-1.5">{children}</span>
          {action}
        </span>
      )}
      {progress && <ProgressBar {...progress} className="absolute inset-x-0 bottom-0 rounded-none bg-white/60 [&>span]:rounded-none" />}
    </>
  );
}

interface JobTileProps {
  item: WorkItem;
  picture: PreviewPicture | null | undefined;
  /** The job to go on with: its button is black where the bar on top has no button for it. */
  isLead?: boolean;
  /** Fills the width of the page. */
  isWide?: boolean;
}

export function JobTile({ item: { job, task, project }, picture, isLead, isWide }: JobTileProps) {
  const returned = isReturned(job);
  return (
    <Link to="/annotation" search={{ jobId: String(job.id) }} className={tileClass}>
      <Face
        picture={picture}
        size={isWide ? '4x' : '3x'}
        name={`${project.name}, ${task.name}`}
        detail={jobName(job)}
        progress={{ done: job.annotated_images, total: job.total_images }}
        action={
          <span
            className={cn(
              buttonVariants({ variant: 'outline', size: 'sm' }),
              'h-8 shrink-0 border-gray-200 group-hover:border-brand-300 group-hover:bg-accent group-hover:text-accent-foreground',
              isLead && 'max-sm:border-primary max-sm:bg-primary max-sm:text-primary-foreground'
            )}
          >
            {nextStep(job)}
          </span>
        }
      >
        {returned && (
          <span title={job.rejection_reason ?? undefined} className={cn('rounded-[3px] bg-chip/90 px-2 py-0.5 text-xs font-medium leading-5 text-white [overflow-wrap:anywhere]', isLead ? 'line-clamp-3' : 'line-clamp-2')}>
            Reviewer: “{job.rejection_reason}”
          </span>
        )}
        <StatusBadge status={returned ? 'rejected' : job.status} />
      </Face>
    </Link>
  );
}

interface ProjectTileProps {
  project: Project;
  overview: ProjectOverview | undefined;
  picture: PreviewPicture | null | undefined;
}

export function ProjectTile({ project, overview, picture }: ProjectTileProps) {
  return (
    <Link to="/dashboard/projects/$projectId" params={{ projectId: String(project.id) }} className={tileClass}>
      <Face
        picture={picture}
        size="3x"
        name={project.name}
        detail={project.description}
        progress={overview?.total_images ? { done: overview.annotated_images, total: overview.total_images } : undefined}
      />
    </Link>
  );
}
