/** The tasks of one split. */

import { Link } from '@tanstack/react-router';
import { legacyCreateColumnHelper as createColumnHelper, type LegacyColumnDef } from '@tanstack/react-table/legacy';
import AssigneeDropdown from '@/components/AssigneeDropdown';
import { Button } from '@/components/ui/button';
import { Archive, ArchiveRestore, Trash2 } from '@/components/ui/icons';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { formatRelativeTime } from '@/lib/format';
import { isFinished } from '@/lib/status';
import { DataTable, WorkProgress } from './DataTable';
import SplitSelect from './SplitSelect';
import type { KanbanTaskWithStats, TaskTableProps } from './types';

const columnHelper = createColumnHelper<KanbanTaskWithStats>();

export default function TaskTable({
  tasks,
  config,
  onTaskClick,
  onSplitChange,
  onAssigneeChange,
  onArchiveToggle,
  onDelete,
  canManage,
  projectId,
}: TaskTableProps) {
  const mayArchive = !!onArchiveToggle && !!onDelete;
  const name = (task: KanbanTaskWithStats) => (
    <div className="min-w-24 @4xl:min-w-28">
      <Link
        to="/dashboard/projects/$projectId/tasks/$taskId"
        params={{ projectId, taskId: String(task.id) }}
        className="font-medium text-gray-900 hover:underline"
      >
        {task.name}
      </Link>
      {task.is_archived && (
        <span className="ml-2 rounded bg-gray-200 px-1.5 py-0.5 text-xs text-gray-700">Archived</span>
      )}
      <p className="line-clamp-1 text-xs text-gray-600">
        #{task.id}
        {task.description && `, ${task.description}`}
      </p>
    </div>
  );
  const assignee = (task: KanbanTaskWithStats) => {
    const workers = (task.job_assignees ?? []).filter(({ id }) => id !== task.assignee_id);
    const names = workers.map((person) => person.full_name || person.username).join(', ');
    return (
      <div className="min-w-0">
        <AssigneeDropdown
          projectId={projectId}
          addMember="here"
          value={task.assignee_id}
          assignedUser={task.assignee}
          onChange={(assigneeId) => void onAssigneeChange(task.id, assigneeId)}
          disabled={!canManage}
          size="sm"
          label={`Assignee of ${task.name}`}
        />
        {names && (
          <p className="mt-1 max-w-40 truncate text-xs text-gray-600 @max-4xl:max-w-28" title={`Jobs assigned to ${names}`}>
            Jobs: {names}
          </p>
        )}
      </div>
    );
  };
  const split = (task: KanbanTaskWithStats) => (
    <SplitSelect
      value={task.split}
      onChange={(split) => void onSplitChange(task.id, split)}
      disabled={!canManage}
      label={`Split of ${task.name}`}
    />
  );
  const actions = (task: KanbanTaskWithStats) => (
    <div className="flex justify-end">
      <Button
        variant="ghost"
        size="icon"
        onClick={() => onArchiveToggle?.(task)}
        aria-label={`${task.is_archived ? 'Restore' : 'Archive'} ${task.name}`}
        title={task.is_archived ? 'Restore' : 'Archive'}
      >
        {task.is_archived ? <ArchiveRestore /> : <Archive />}
      </Button>
      {task.is_archived && (
        <Button
          variant="ghost"
          size="icon"
          className="hover:bg-red-50 hover:text-red-700"
          onClick={() => onDelete?.(task)}
          aria-label={`Delete ${task.name}`}
          title="Delete for good"
        >
          <Trash2 />
        </Button>
      )}
    </div>
  );

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const columns: LegacyColumnDef<KanbanTaskWithStats, any>[] = [
    columnHelper.accessor('name', {
      header: 'Task',
      cell: ({ row }) => name(row.original),
    }),
    columnHelper.accessor('status', {
      header: 'Status',
      size: 110,
      cell: (info) => <StatusBadge status={info.getValue()} />,
    }),
    columnHelper.accessor((task) => task.assignee?.full_name ?? task.assignee?.username ?? '', {
      id: 'assignee',
      header: 'Assignee',
      size: 190,
      cell: ({ row }) => assignee(row.original),
    }),
    columnHelper.accessor('job_count', {
      header: 'Jobs',
      size: 70,
      cell: (info) =>
        info.getValue() === undefined ? (
          <span className="skeleton inline-block h-3 w-6" />
        ) : (
          <span className="tabular-nums">{info.getValue()}</span>
        ),
    }),
    columnHelper.accessor((task) => (isFinished(task.status) ? 100 : task.completion_percentage), {
      id: 'completion_percentage',
      header: 'Images done',
      size: 160,
      cell: ({ row: { original: task } }) => <WorkProgress work={task} />,
    }),
    columnHelper.accessor('updated_at', {
      header: 'Updated',
      size: 100,
      cell: ({ row: { original: task } }) => (
        <span
          className="whitespace-nowrap text-gray-600"
          title={`Updated ${new Date(task.updated_at).toLocaleString()}, created ${new Date(task.created_at).toLocaleString()}`}
        >
          {formatRelativeTime(task.updated_at)}
        </span>
      ),
    }),
    columnHelper.display({
      id: 'split',
      header: 'Split',
      size: 120,
      cell: ({ row }) => split(row.original),
    }),
  ];

  if (mayArchive) {
    columns.push(
      columnHelper.display({
        id: 'actions',
        header: () => <span className="sr-only">Actions</span>,
        size: 60,
        cell: ({ row }) => actions(row.original),
      })
    );
  }

  return (
    <DataTable
      data={tasks}
      columns={columns}
      hideOnNarrow={['job_count', 'updated_at']}
      renderCard={(task) => (
        <>
          <div className="flex items-start justify-between gap-3">
            {name(task)}
            <StatusBadge status={task.status} />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            {assignee(task)}
            <WorkProgress work={task} />
          </div>
          <div className="flex items-center justify-between gap-3">
            {split(task)}
            {mayArchive && actions(task)}
          </div>
        </>
      )}
      getRowId={(task) => String(task.id)}
      isDimmed={(task) => task.is_archived}
      onRowClick={(task) => onTaskClick(task.id)}
      label={`Tasks, split: ${config.title}`}
    />
  );
}
