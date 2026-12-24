/** The jobs of a task, with the next step of each. */

import { Link } from '@tanstack/react-router';
import { legacyCreateColumnHelper as createColumnHelper, type LegacyColumnDef } from '@tanstack/react-table/legacy';
import AssigneeDropdown from '@/components/AssigneeDropdown';
import { Button } from '@/components/ui/button';
import { Archive, ArchiveRestore, Check, Trash2 } from '@/components/ui/icons';
import { StatusBadge } from '@/components/ui/StatusBadge';
import type { Job } from '@/lib/api-client';
import { formatRelativeTime } from '@/lib/format';
import { isFinished, isReturned } from '@/lib/status';
import { DataTable, WorkProgress } from './DataTable';

const columnHelper = createColumnHelper<Job>();

export interface JobTableProps {
  jobs: Job[];
  projectId: string;
  userId?: string;
  /** Owners and maintainers: assign, accept and return work. */
  canManage: boolean;
  onJobClick: (jobId: string) => void;
  onAssigneeChange: (job: Job, assigneeId: string | null) => void;
  onComplete: (job: Job) => void;
  onAccept: (job: Job) => void;
  onReturn: (job: Job) => void;
  onReopen: (job: Job) => void;
  /** Administrators only. */
  onArchiveToggle?: (job: Job) => void;
  onDelete?: (job: Job) => void;
}

export default function JobTable({
  jobs,
  projectId,
  userId,
  canManage,
  onJobClick,
  onAssigneeChange,
  onComplete,
  onAccept,
  onReturn,
  onReopen,
  onArchiveToggle,
  onDelete,
}: JobTableProps) {
  const name = (job: Job) => (
    <div>
      <Link
        to="/annotation"
        search={{ jobId: String(job.id) }}
        className="whitespace-nowrap font-medium text-gray-900 hover:underline"
      >
        Job #{job.id}
      </Link>
      {job.is_archived && (
        <span className="ml-2 rounded bg-gray-200 px-1.5 py-0.5 text-xs text-gray-700">Archived</span>
      )}
    </div>
  );
  const status = (job: Job) =>
    isReturned(job) ? (
      <div className="max-w-56">
        <StatusBadge status="rejected" />
        <p className="mt-1 line-clamp-2 text-xs text-red-700" title={job.rejection_reason ?? undefined}>
          {job.rejection_reason}
        </p>
      </div>
    ) : (
      <StatusBadge status={job.status} />
    );
  const assignee = (job: Job) => (
    <AssigneeDropdown
      projectId={projectId}
      addMember="here"
      value={job.assignee_id}
      assignedUser={job.assignee}
      onChange={(assigneeId) => onAssigneeChange(job, assigneeId)}
      disabled={!canManage}
      // The server only takes back work that has not begun.
      showClear={['pending', 'assigned'].includes(job.status)}
      size="sm"
      label={`Assignee of job ${job.id}`}
    />
  );
  const actions = (job: Job) => (
    <div className="flex items-center justify-end gap-1.5 @max-4xl:gap-1">
      {job.status === 'in_progress' && (canManage || job.assignee_id === userId) && (
        <Button variant="outline" size="sm" onClick={() => onComplete(job)}>
          Mark as done
        </Button>
      )}
      {canManage && isFinished(job.status) && (
        <Button variant="outline" size="sm" onClick={() => onReturn(job)}>
          Return
        </Button>
      )}
      {canManage && ['completed', 'review'].includes(job.status) && (
        <Button size="sm" onClick={() => onAccept(job)}>
          <Check className="md:@max-4xl:hidden" />
          Accept
        </Button>
      )}
      {canManage && job.status === 'rejected' && (
        <Button variant="outline" size="sm" onClick={() => onReopen(job)}>
          Reopen
        </Button>
      )}
      {onArchiveToggle && (
        <Button
          variant="ghost"
          size="icon"
          onClick={() => onArchiveToggle(job)}
          aria-label={`${job.is_archived ? 'Restore' : 'Archive'} job ${job.id}`}
          title={job.is_archived ? 'Restore' : 'Archive'}
        >
          {job.is_archived ? <ArchiveRestore /> : <Archive />}
        </Button>
      )}
      {onDelete && job.is_archived && (
        <Button
          variant="ghost"
          size="icon"
          className="hover:bg-red-50 hover:text-red-700"
          onClick={() => onDelete(job)}
          aria-label={`Delete job ${job.id}`}
          title="Delete for good"
        >
          <Trash2 />
        </Button>
      )}
    </div>
  );

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const columns: LegacyColumnDef<Job, any>[] = [
    columnHelper.accessor((job) => Number(job.id), {
      id: 'job',
      header: 'Job',
      size: 110,
      cell: ({ row }) => name(row.original),
    }),
    columnHelper.accessor('status', {
      header: 'Status',
      size: 150,
      cell: ({ row }) => status(row.original),
    }),
    columnHelper.accessor((job) => job.assignee?.full_name ?? job.assignee?.username ?? '', {
      id: 'assignee',
      header: 'Assignee',
      size: 190,
      cell: ({ row }) => assignee(row.original),
    }),
    columnHelper.accessor((job) => (isFinished(job.status) ? 1 : job.annotated_images / Math.max(job.total_images, 1)), {
      id: 'progress',
      header: 'Images done',
      size: 160,
      cell: ({ row: { original: job } }) => <WorkProgress work={job} />,
    }),
    columnHelper.accessor('updated_at', {
      header: 'Updated',
      size: 100,
      cell: ({ row: { original: job } }) => (
        <span
          className="whitespace-nowrap text-gray-600"
          title={`Updated ${new Date(job.updated_at).toLocaleString()}, created ${new Date(job.created_at).toLocaleString()}`}
        >
          {formatRelativeTime(job.updated_at)}
        </span>
      ),
    }),
    columnHelper.display({
      id: 'actions',
      header: () => <span className="sr-only">Actions</span>,
      size: 200,
      cell: ({ row }) => actions(row.original),
    }),
  ];

  return (
    <DataTable
      data={jobs}
      columns={columns}
      hideOnNarrow={['updated_at']}
      renderCard={(job) => (
        <>
          <div className="flex items-start justify-between gap-3">
            {name(job)}
            {status(job)}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            {assignee(job)}
            <WorkProgress work={job} />
          </div>
          {actions(job)}
        </>
      )}
      getRowId={(job) => String(job.id)}
      isDimmed={(job) => job.is_archived}
      onRowClick={(job) => onJobClick(String(job.id))}
      label="Jobs"
    />
  );
}
