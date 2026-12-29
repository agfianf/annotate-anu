/** The tasks of one split, one card a row, each with the way to its jobs. */

import { memo, useState } from 'react';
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
      <ul aria-label={`Tasks, split: ${config.title}`} className="space-y-2.5">
        {tasks.slice(0, limit).map((task) => (
          <TaskRow key={task.id} {...actions} task={task} batch={batches.get(task.id)} isChosen={task.id === chosenId} />
        ))}
      </ul>
      {hidden > 0 && (
        <div className="flex justify-center py-3">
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

const TaskRow = memo(function TaskRow({ task, batch, isChosen, projectId, canManage, onChoose, onSplitChange, onArchiveToggle, onDelete }: TaskRowProps) {
  return (
    <li
      className={cn(
        'group relative grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-3 rounded-xl border p-4 outline-2 outline-offset-2 outline-transparent transition-[border-color,box-shadow] duration-150 hover:shadow-sm has-[a[data-task]:focus-visible]:outline-brand-600 motion-reduce:transition-none',
        '@min-[760px]:grid-cols-[minmax(0,3fr)_minmax(170px,2fr)_auto] @min-[760px]:gap-x-6',
        isChosen ? 'border-brand-500 bg-brand-50' : task.is_archived ? 'border-gray-200 bg-gray-50 hover:border-brand-400' : 'border-gray-200 bg-white hover:border-brand-400'
      )}
    >
      <div className="flex min-w-0 items-center gap-4 @max-[760px]:col-span-2 @min-[760px]:gap-5">
        <TaskPicture taskId={task.id} batch={batch} className="h-14 w-20 @min-[760px]:h-[76px] @min-[760px]:w-32" />
        <div className="min-w-0 flex-1 text-[13px] leading-5 text-gray-600">
          <div className="flex min-w-0 items-center gap-2">
            <TaskName task={task} projectId={projectId} isChosen={isChosen} className="text-[15px]" />
            {task.is_archived && <span className="shrink-0 rounded bg-gray-200 px-1.5 text-xs leading-5 text-gray-700">Archived</span>}
          </div>
          <p className="mt-0.5 line-clamp-2 @min-[760px]:line-clamp-1">
            #{task.id}, {assigneesOf(task)}
          </p>
          <p className="mt-0.5 truncate" title={`Updated ${new Date(task.updated_at).toLocaleString()}, created ${new Date(task.created_at).toLocaleString()}`}>
            Updated {formatRelativeTime(task.updated_at)}
          </p>
        </div>
      </div>

      {/* In a narrow list, on a line below the name, next to the way in */}
      <div className="min-w-0">
        <StatusDot status={task.status} className="mb-1.5" />
        <ImagesDone work={task} />
      </div>

      <div className="flex items-center gap-1">
        {/* A press on it reaches the link that covers the row */}
        <span aria-hidden="true" className={cn(buttonVariants({ variant: 'open', size: 'sm' }), 'px-4 group-hover:bg-brand-50')}>
          Open
        </span>
        <span className="relative z-[2] -mr-1.5">
          <TaskMenu task={task} canManage={canManage} onDetails={onChoose} onSplitChange={onSplitChange} onArchiveToggle={onArchiveToggle} onDelete={onDelete} />
        </span>
      </div>
    </li>
  );
});
