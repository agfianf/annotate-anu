/** The tasks of one split, as dense rows; on a phone each row is a compact card. */

import { Link } from '@tanstack/react-router';
import { memo, useState } from 'react';
import AssigneeDropdown from '@/components/AssigneeDropdown';
import { ImagesDone } from '@/components/tasks/ImagesDone';
import { keepUnselected, onTaskClicked } from '@/components/tasks/task-focus';
import { peopleOf, personName } from '@/components/tasks/task-list';
import { TaskMenu } from '@/components/tasks/TaskMenu';
import { TaskName } from '@/components/tasks/TaskName';
import { TaskPictures } from '@/components/tasks/TaskPictures';
import type { TaskActions, TaskRowContext } from '@/components/tasks/types';
import { Button } from '@/components/ui/button';
import { buttonVariants } from '@/components/ui/button-variants';
import { ArrowRight } from '@/components/ui/icons';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { useIsNarrow } from '@/hooks/useIsNarrow';
import type { Task } from '@/lib/api-client';
import { formatRelativeTime } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { TaskTableProps } from './types';

/** So many rows at first, and with every press of the button below them. */
const STEP = 100;

export default function TaskTable({ tasks, config, chosenId, batches, ...actions }: TaskTableProps & TaskRowContext) {
  const [limit, setLimit] = useState(STEP);
  const isNarrow = useIsNarrow();
  const hidden = tasks.length - limit;

  return (
    <>
      <ul aria-label={`Tasks, split: ${config.title}`}>
        {tasks.slice(0, limit).map((task) => (
          <TaskRow
            key={task.id}
            {...actions}
            task={task}
            batch={batches.get(task.id)}
            pictures={isNarrow ? 2 : 4}
            isChosen={task.id === chosenId}
          />
        ))}
      </ul>
      {hidden > 0 && (
        <div className="flex justify-center border-b border-gray-200 py-2">
          <Button variant="ghost" size="sm" onClick={() => setLimit(limit + STEP)}>
            Show {Math.min(hidden, STEP)} more of {hidden.toLocaleString()}
          </Button>
        </div>
      )}
    </>
  );
}

interface TaskRowProps extends TaskActions {
  task: Task;
  batch?: number[];
  pictures: number;
  isChosen: boolean;
  onChoose: (taskId: number) => void;
}

const TaskRow = memo(function TaskRow({
  task,
  batch,
  pictures,
  isChosen,
  projectId,
  canManage,
  onChoose,
  onTaskClick,
  onSplitChange,
  onAssigneeChange,
  onArchiveToggle,
  onDelete,
}: TaskRowProps) {
  const others = peopleOf(task)
    .filter(({ id }) => id !== task.assignee_id)
    .map(personName)
    .join(', ');

  return (
    <li
      onMouseDown={keepUnselected}
      onClick={(event) => onTaskClicked(event, () => onChoose(task.id), () => onTaskClick(task.id))}
      className={cn(
        'relative flex cursor-pointer flex-col gap-2 border-b border-l-[3px] border-b-gray-200 py-2 pl-[13px] pr-2 transition-colors',
        '@min-[600px]:grid @min-[600px]:min-h-[58px] @min-[600px]:grid-cols-[minmax(0,1fr)_92px_124px_104px_auto] @min-[600px]:items-center @min-[600px]:gap-x-2.5 @min-[600px]:py-[7px]',
        '@4xl:grid-cols-[minmax(0,1fr)_92px_164px_140px_74px_auto] @4xl:gap-x-3',
        isChosen ? 'border-l-brand-500 bg-brand-50' : task.is_archived ? 'border-l-transparent bg-gray-50 hover:bg-gray-100' : 'border-l-transparent bg-white hover:bg-gray-50'
      )}
    >
      <div className="flex min-w-0 items-center gap-2.5 @max-[600px]:pr-20">
        {batch && <TaskPictures taskId={task.id} batch={batch} count={pictures} className="@max-4xl:nth-[n+3]:hidden" />}
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-2">
            <TaskName task={task} isChosen={isChosen} />
            {task.is_archived && <span className="shrink-0 rounded bg-gray-200 px-1.5 py-0.5 text-[11px] leading-4 text-gray-700">Archived</span>}
          </div>
          <p className="truncate text-xs text-gray-600" title={task.description ?? undefined}>
            #{task.id}
            {task.description && `, ${task.description}`}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-[92px_minmax(0,1fr)_minmax(0,1fr)] items-center gap-2.5 @min-[600px]:contents">
        <span className="flex">
          <StatusBadge status={task.status} />
        </span>
        <div className="min-w-0">
          <div className="-ml-1.5 [&_button]:h-9 [&_button]:px-1.5 [&_button]:text-[13px] [&_button:not(:hover,:focus-visible,[aria-expanded=true])]:border-transparent [&_button:not(:hover,:focus-visible,[aria-expanded=true])]:bg-transparent @min-[600px]:[&_button]:h-7">
            <AssigneeDropdown
              projectId={projectId}
              addMember="here"
              value={task.assignee_id}
              assignedUser={task.assignee}
              onChange={(assigneeId) => void onAssigneeChange(task.id, assigneeId)}
              disabled={!canManage}
              showClear={false}
              size="sm"
              label={`Assignee of ${task.name}`}
            />
          </div>
          {others && (
            <p className="truncate text-[11px] leading-[14px] text-gray-600" title={`Jobs assigned to ${others}`}>
              Jobs: {others}
            </p>
          )}
        </div>
        <ImagesDone work={task} />
        <span
          className="hidden whitespace-nowrap text-xs text-gray-600 @4xl:block"
          title={`Updated ${new Date(task.updated_at).toLocaleString()}, created ${new Date(task.created_at).toLocaleString()}`}
        >
          {formatRelativeTime(task.updated_at)}
        </span>
      </div>

      <div className="flex items-center justify-end @max-[600px]:absolute @max-[600px]:right-2 @max-[600px]:top-3">
        <Link
          to="/dashboard/projects/$projectId/tasks/$taskId"
          params={{ projectId, taskId: String(task.id) }}
          aria-label={`Open the jobs of ${task.name}`}
          title="Open the jobs"
          className={cn(buttonVariants({ variant: 'ghost', size: 'icon' }), 'size-8')}
        >
          <ArrowRight />
        </Link>
        <TaskMenu task={task} canManage={canManage} onSplitChange={onSplitChange} onArchiveToggle={onArchiveToggle} onDelete={onDelete} />
      </div>
    </li>
  );
});
