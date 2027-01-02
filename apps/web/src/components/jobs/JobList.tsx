/** The jobs of a task as compact rows. Every row ends with the way into the job, what else can be done with it is in its menu. */

import { Link } from '@tanstack/react-router';
import AssigneeDropdown from '@/components/AssigneeDropdown';
import { ArchivedTag } from '@/components/tasks/ArchivedTag';
import { ImagesDone } from '@/components/tasks/ImagesDone';
import { imagesNote } from '@/components/tasks/task-list';
import { ActionsMenu, type ActionItem } from '@/components/ui/ActionsMenu';
import { buttonVariants } from '@/components/ui/button-variants';
import { Archive, ArchiveRestore, Check, Pentagon, RotateCcw, Trash2, Undo } from '@/components/ui/icons';
import { StatusDot } from '@/components/ui/StatusDot';
import type { Job } from '@/lib/api-client';
import { formatRelativeTime } from '@/lib/format';
import { isReturned } from '@/lib/status';
import { cn } from '@/lib/utils';
import { isToReview, stepOf } from './job-list';

export interface JobListProps {
  jobs: Job[];
  projectId: string;
  userId?: string;
  /** Owners and maintainers: assign, accept and return work. */
  canManage: boolean;
  onAssigneeChange: (job: Job, assigneeId: string | null) => void;
  onComplete: (job: Job) => void;
  onAccept: (job: Job) => void;
  onReturn: (job: Job) => void;
  onReopen: (job: Job) => void;
  /** Who may annotate. */
  onSimplify?: (job: Job) => void;
  /** Administrators only. */
  onArchiveToggle?: (job: Job) => void;
  onDelete?: (job: Job) => void;
}

/** The strip with the names and every row use the same columns. Below 760 px a row puts them under each other. */
const COLUMNS =
  'grid items-center gap-x-4 px-4 sm:px-6 grid-cols-2 @min-[760px]:grid-cols-[minmax(0,1fr)_112px_140px_160px_116px] @min-[1080px]:grid-cols-[minmax(0,1fr)_120px_200px_260px_116px] @min-[1080px]:gap-x-6';

export function JobList({ jobs, ...row }: JobListProps) {
  return (
    <div className="@container">
      <div className={cn(COLUMNS, 'type-column h-10 border-b border-rule bg-band text-gray-600 @max-[760px]:hidden')}>
        <span>Job</span>
        <span>Status</span>
        <span>Person</span>
        <span>Images</span>
      </div>
      <ul aria-label="Jobs">
        {jobs.map((job) => (
          <JobRow key={job.id} job={job} {...row} />
        ))}
      </ul>
    </div>
  );
}

/** Above the link that covers the row. */
const ON_TOP = 'relative z-[2]';

function JobRow({ job, projectId, userId, canManage, onAssigneeChange, onComplete, onAccept, onReturn, onReopen, onSimplify, onArchiveToggle, onDelete }: { job: Job } & Omit<JobListProps, 'jobs'>) {
  const isMine = !!userId && job.assignee_id === userId;
  const isBack = isReturned(job);

  const items: ActionItem[] = [];
  // Not in the row: who reviews opens the job, looks, and finds both in the bar there. Here one slip next to the way in would accept unseen work.
  if (canManage && isToReview(job)) items.push({ icon: <Check />, name: 'Accept', onClick: () => onAccept(job) }, { icon: <Undo />, name: 'Return', onClick: () => onReturn(job) });
  if (job.status === 'in_progress' && (canManage || isMine)) items.push({ icon: <Check />, name: 'Mark as done', onClick: () => onComplete(job) });
  if (canManage && job.status === 'approved') items.push({ icon: <Undo />, name: 'Return', onClick: () => onReturn(job) });
  if (canManage && job.status === 'rejected') items.push({ icon: <RotateCcw />, name: 'Reopen', onClick: () => onReopen(job) });
  if (onSimplify) items.push({ icon: <Pentagon />, name: 'Simplify polygons', onClick: () => onSimplify(job) });
  if (onArchiveToggle) items.push({ icon: job.is_archived ? <ArchiveRestore /> : <Archive />, name: job.is_archived ? 'Restore' : 'Archive', onClick: () => onArchiveToggle(job) });
  if (onDelete && job.is_archived) items.push({ icon: <Trash2 />, name: 'Delete for good', isDanger: true, onClick: () => onDelete(job) });

  return (
    <li
      className={cn(
        COLUMNS,
        'group relative min-h-14 gap-y-1 border-b border-rule py-3 transition-colors duration-150 hover:bg-band @min-[760px]:py-2',
        '-outline-offset-2 has-[a:focus-visible]:outline-2 has-[a:focus-visible]:outline-brand-600'
      )}
    >
      <div className="min-w-0 @max-[760px]:col-span-2">
        <p className="flex items-center gap-2">
          <Link
            to="/annotation"
            search={{ jobId: String(job.id) }}
            // The link covers the row, so its title is the only one that shows
            title={[isBack && job.rejection_reason, imagesNote(job), `Updated ${formatRelativeTime(job.updated_at)}, created ${new Date(job.created_at).toLocaleString()}`].filter(Boolean).join('\n')}
            className="type-name whitespace-nowrap text-gray-900 after:absolute after:inset-0 after:z-[1] focus-visible:outline-none"
          >
            Job #{job.id}
          </Link>
          {job.is_archived && <ArchivedTag />}
        </p>
        {isBack && <p className="line-clamp-2 text-xs text-gray-700 wrap-anywhere">“{job.rejection_reason}”</p>}
      </div>
      <StatusDot status={isBack ? 'rejected' : job.status} />
      <div className={cn(canManage && ON_TOP, 'min-w-0')}>
        <AssigneeDropdown
          isQuiet
          projectId={projectId}
          addMember="here"
          value={job.assignee_id}
          assignedUser={job.assignee}
          onChange={(assigneeId) => onAssigneeChange(job, assigneeId)}
          disabled={!canManage}
          showClear={false}
          placeholder="Nobody yet"
          noneLabel="Nobody"
          label={`Assignee of job ${job.id}`}
        />
      </div>
      <ImagesDone work={job} />
      <div className="flex items-center justify-end gap-1">
        {/* A press on it reaches the link that covers the row */}
        <span aria-hidden="true" className={cn(buttonVariants({ variant: 'open' }), 'min-w-22 group-hover:bg-brand-50')}>
          {stepOf(job, userId, canManage)}
        </span>
        {items.length > 0 ? <ActionsMenu label={`Actions for job #${job.id}`} items={items} className={cn(ON_TOP, '-mr-2 size-8')} /> : <span className="-mr-2 w-8" />}
      </div>
    </li>
  );
}
