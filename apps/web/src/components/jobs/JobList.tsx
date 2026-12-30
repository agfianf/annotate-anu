/** The jobs of a task as compact rows. Every row ends with the way into the job, what else can be done with it is in its menu. */

import { Link } from '@tanstack/react-router';
import AssigneeDropdown from '@/components/AssigneeDropdown';
import { ImagesDone } from '@/components/tasks/ImagesDone';
import { ActionsMenu, type ActionItem } from '@/components/ui/ActionsMenu';
import { Button } from '@/components/ui/button';
import { buttonVariants } from '@/components/ui/button-variants';
import { Archive, ArchiveRestore, Check, RotateCcw, Trash2, Undo } from '@/components/ui/icons';
import { StatusDot } from '@/components/ui/StatusDot';
import type { Job } from '@/lib/api-client';
import { formatRelativeTime } from '@/lib/format';
import { nextStep, openJobs } from '@/lib/my-work';
import { isReturned } from '@/lib/status';
import { cn } from '@/lib/utils';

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
  /** Administrators only. */
  onArchiveToggle?: (job: Job) => void;
  onDelete?: (job: Job) => void;
}

export function JobList({ jobs, ...row }: JobListProps) {
  return (
    <div className="@container">
      {/* The rows share the columns, so that everything stands in line however long a name or a button is. */}
      <ul aria-label="Jobs" className="grid grid-cols-1 @min-[760px]:grid-cols-[minmax(0,2fr)_auto_minmax(120px,1fr)_minmax(150px,1.2fr)_auto]">
        {jobs.map((job) => (
          <JobRow key={job.id} job={job} {...row} />
        ))}
      </ul>
    </div>
  );
}

/** Above the link that covers the row. */
const ON_TOP = 'relative z-[2]';

function JobRow({ job, projectId, userId, canManage, onAssigneeChange, onComplete, onAccept, onReturn, onReopen, onArchiveToggle, onDelete }: { job: Job } & Omit<JobListProps, 'jobs'>) {
  const isMine = !!userId && job.assignee_id === userId;
  const isBack = isReturned(job);
  const step = isMine && openJobs([job]).length > 0 ? nextStep(job) : 'Open';
  const isToReview = canManage && ['completed', 'review'].includes(job.status);

  const items: ActionItem[] = [];
  if (job.status === 'in_progress' && (canManage || isMine)) items.push({ icon: <Check />, name: 'Mark as done', onClick: () => onComplete(job) });
  if (canManage && job.status === 'approved') items.push({ icon: <Undo />, name: 'Return', onClick: () => onReturn(job) });
  if (canManage && job.status === 'rejected') items.push({ icon: <RotateCcw />, name: 'Reopen', onClick: () => onReopen(job) });
  if (onArchiveToggle) items.push({ icon: job.is_archived ? <ArchiveRestore /> : <Archive />, name: job.is_archived ? 'Restore' : 'Archive', onClick: () => onArchiveToggle(job) });
  if (onDelete && job.is_archived) items.push({ icon: <Trash2 />, name: 'Delete for good', isDanger: true, onClick: () => onDelete(job) });

  return (
    <li
      className={cn(
        'group relative col-span-full grid grid-cols-2 items-center gap-x-4 gap-y-2 border-b border-gray-200 px-4 py-3 transition-colors last:border-b-0 @min-[760px]:min-h-[60px] @min-[760px]:grid-cols-subgrid @min-[760px]:gap-x-6 @min-[760px]:py-2',
        '-outline-offset-2 has-[a:focus-visible]:outline-2 has-[a:focus-visible]:outline-brand-600',
        job.is_archived ? 'bg-gray-50 hover:bg-gray-100' : 'hover:bg-gray-50'
      )}
    >
      <div className="min-w-0">
        <p className="flex items-center gap-2">
          <Link
            to="/annotation"
            search={{ jobId: String(job.id) }}
            // The link covers the row, so its title is the only one that shows
            title={[isBack && job.rejection_reason, `Updated ${formatRelativeTime(job.updated_at)}, created ${new Date(job.created_at).toLocaleString()}`].filter(Boolean).join('\n')}
            className="whitespace-nowrap text-sm font-semibold leading-5 text-gray-900 after:absolute after:inset-0 after:z-[1] focus-visible:outline-none"
          >
            Job #{job.id}
          </Link>
          {job.is_archived && <span className="rounded bg-gray-200 px-1.5 text-xs leading-5 text-gray-700">Archived</span>}
        </p>
        {isBack && (
          <p className="line-clamp-2 text-[13px] leading-[18px] text-red-700">{job.rejection_reason}</p>
        )}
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
          size="sm"
          label={`Assignee of job ${job.id}`}
        />
      </div>
      <ImagesDone work={job} />
      <div className="flex items-center justify-end gap-1 @max-[760px]:col-span-2">
        {isToReview && (
          <span className={cn(ON_TOP, 'flex')}>
            <Button variant="ghost" size="sm" className="px-2.5 text-[13px]" onClick={() => onReturn(job)}>
              Return
            </Button>
            <Button variant="ghost" size="sm" className="mr-1 px-2.5 text-[13px]" onClick={() => onAccept(job)}>
              Accept
            </Button>
          </span>
        )}
        {/* A press on it reaches the link that covers the row */}
        <span aria-hidden="true" className={cn(buttonVariants({ variant: step === 'Fix' ? 'default' : 'open', size: 'sm' }), 'min-w-[72px] px-4', step === 'Fix' ? 'group-hover:bg-primary-hover' : 'group-hover:bg-brand-50')}>
          {step}
        </span>
        {items.length > 0 ? <ActionsMenu name={`job #${job.id}`} items={items} className={cn(ON_TOP, '-mr-2 size-8')} /> : <span className="-mr-2 w-8" />}
      </div>
    </li>
  );
}
