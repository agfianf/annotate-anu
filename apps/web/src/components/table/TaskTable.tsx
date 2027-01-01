/** The tasks of one split, one row each, with the way to its jobs. */

import { memo, useState } from 'react';
import { ArchivedTag } from '@/components/tasks/ArchivedTag';
import { TASK_COLUMNS } from '@/components/tasks/columns';
import { ImagesDone } from '@/components/tasks/ImagesDone';
import { assigneesOf } from '@/components/tasks/task-list';
import { TaskMenu } from '@/components/tasks/TaskMenu';
import { TaskName } from '@/components/tasks/TaskName';
import { TaskPicture } from '@/components/tasks/TaskPicture';
import type { TaskActions, TaskRowContext } from '@/components/tasks/types';
import { Button } from '@/components/ui/button';
import { buttonVariants } from '@/components/ui/button-variants';
import { StatusDot } from '@/components/ui/StatusDot';
import type { Task } from '@/lib/api-client';
import { formatRelativeTime } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { TaskTableProps } from './types';

/** So many rows at first, and with every press of the button below them. */
const STEP = 100;

export default function TaskTable({ tasks, config, chosenId, batches, ...actions }: TaskTableProps & TaskRowContext) {
  const [limit, setLimit] = useState(STEP);
  const hidden = tasks.length - limit;

  return (
    <>
      <ul aria-label={`Tasks, split: ${config.title}`}>
        {tasks.slice(0, limit).map((task) => (
          <TaskRow key={task.id} {...actions} task={task} batch={batches.get(task.id)} isChosen={task.id === chosenId} />
        ))}
      </ul>
      {hidden > 0 && (
        <div className="flex justify-center border-b border-rule py-2">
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
  isChosen: boolean;
  onChoose: (taskId: number) => void;
}

const TaskRow = memo(function TaskRow({ task, batch, isChosen, projectId, canManage, onChoose, onSplitChange, onSimplify, onArchiveToggle, onDelete }: TaskRowProps) {
  return (
    <li
      className={cn(
        TASK_COLUMNS,
        'group relative gap-y-3 border-b border-rule py-3 -outline-offset-2 transition-colors duration-150 has-[a[data-task]:focus-visible]:outline-2 has-[a[data-task]:focus-visible]:outline-brand-600',
        isChosen ? 'bg-brand-50' : 'hover:bg-band'
      )}
    >
      <div className="flex min-w-0 items-center gap-4 @max-[760px]:col-span-2">
        <TaskPicture taskId={task.id} batch={batch} className={cn('h-[50px] w-20 @min-[760px]:h-20 @min-[760px]:w-32', task.is_archived && 'opacity-60')} />
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-2">
            <TaskName task={task} projectId={projectId} isChosen={isChosen} />
            {task.is_archived && <ArchivedTag />}
          </div>
          <p className="flex text-xs text-gray-600">
            <span className="truncate">{assigneesOf(task)}</span>
            <span className="shrink-0 whitespace-pre">, updated {formatRelativeTime(task.updated_at)}</span>
          </p>
        </div>
      </div>

      {/* In a narrow list, on a line below the name, next to the way in */}
      <div className="min-w-0 max-w-[260px] @min-[760px]:contents">
        <StatusDot status={task.status} className="@max-[760px]:mb-1.5" />
        <ImagesDone work={task} />
      </div>

      <div className="flex items-center justify-end gap-1">
        {/* A press on it reaches the link that covers the row */}
        <span aria-hidden="true" className={cn(buttonVariants({ variant: 'open' }), 'min-w-22 group-hover:bg-brand-50')}>
          Open
        </span>
        <span className="relative z-[2] -mr-2">
          <TaskMenu task={task} canManage={canManage} onDetails={onChoose} onSplitChange={onSplitChange} onSimplify={onSimplify} onArchiveToggle={onArchiveToggle} onDelete={onDelete} />
        </span>
      </div>
    </li>
  );
});
