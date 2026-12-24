/** One task on the board: click for its details, drag it to another split. */

import { Link } from '@tanstack/react-router';
import { memo, type PointerEvent as ReactPointerEvent } from 'react';
import { ImagesDone } from '@/components/tasks/ImagesDone';
import { keepUnselected, onTaskClicked } from '@/components/tasks/task-focus';
import { peopleOf, personName } from '@/components/tasks/task-list';
import { TaskMenu } from '@/components/tasks/TaskMenu';
import { TaskName } from '@/components/tasks/TaskName';
import { TaskPictures } from '@/components/tasks/TaskPictures';
import type { TaskActions } from '@/components/tasks/types';
import { Avatar } from '@/components/ui/Avatar';
import { buttonVariants } from '@/components/ui/button-variants';
import { ArrowRight, GripVertical } from '@/components/ui/icons';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { formatRelativeTime, plural } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { KanbanTaskWithStats } from './types';

const PEOPLE = 3;

interface KanbanTaskCardProps extends TaskActions {
  task: KanbanTaskWithStats;
  batch?: number[];
  isChosen: boolean;
  isDragged: boolean;
  onChoose: (taskId: number) => void;
  onGrab: (event: ReactPointerEvent<HTMLElement>, task: KanbanTaskWithStats) => void;
}

export const KanbanTaskCard = memo(function KanbanTaskCard({
  task,
  batch,
  isChosen,
  isDragged,
  projectId,
  canManage,
  onChoose,
  onTaskClick,
  onSplitChange,
  onArchiveToggle,
  onDelete,
  onGrab,
}: KanbanTaskCardProps) {
  return (
    <li
      onPointerDown={canManage ? (event) => onGrab(event, task) : undefined}
      onMouseDown={keepUnselected}
      onClick={(event) => onTaskClicked(event, () => onChoose(task.id), () => onTaskClick(task.id))}
      className={cn(
        'cursor-pointer rounded-lg border p-2.5 transition-colors',
        isChosen ? 'border-brand-500 bg-brand-50' : task.is_archived ? 'border-gray-200 bg-gray-50 hover:border-brand-300' : 'border-gray-200 bg-white hover:border-brand-300',
        isDragged && 'border-dashed opacity-40'
      )}
    >
      {batch && <TaskPictures taskId={task.id} batch={batch} count={3} className="mb-1.5 h-12 w-auto flex-1" />}
      <div className="flex items-center gap-0.5">
        {canManage && (
          // On a touch screen a card moves by its handle, so that a finger on the rest of it scrolls.
          <span data-grip aria-hidden="true" title="Drag to another split" className="-ml-1.5 cursor-grab touch-none py-1 text-gray-400">
            <GripVertical className="size-4" />
          </span>
        )}
        <div className="min-w-0 flex-1">
          <TaskName task={task} isChosen={isChosen} className="block w-full" />
        </div>
        <Link
          to="/dashboard/projects/$projectId/tasks/$taskId"
          params={{ projectId, taskId: String(task.id) }}
          aria-label={`Open the jobs of ${task.name}`}
          title="Open the jobs"
          draggable={false}
          className={cn(buttonVariants({ variant: 'ghost', size: 'icon' }), 'size-7')}
        >
          <ArrowRight />
        </Link>
        <span className="-mr-1.5">
          <TaskMenu task={task} canManage={canManage} onSplitChange={onSplitChange} onArchiveToggle={onArchiveToggle} onDelete={onDelete} />
        </span>
      </div>
      <CardFace task={task} />
    </li>
  );
});

/** What a card says about its task. */
export function CardFace({ task }: { task: KanbanTaskWithStats }) {
  const people = peopleOf(task);
  return (
    <>
      <p className="truncate text-xs text-gray-600" title={task.description ?? undefined}>
        #{task.id}, {task.job_count === undefined ? '… jobs' : plural(task.job_count, 'job')}
        {task.description && `, ${task.description}`}
      </p>
      <div className="mb-2 mt-2 flex h-6 items-center gap-1.5">
        <StatusBadge status={task.status} />
        {task.is_archived && <span className="rounded bg-gray-200 px-1.5 py-0.5 text-[11px] leading-4 text-gray-700">Archived</span>}
        <span className="ml-auto flex shrink-0 gap-0.5">
          {people.slice(0, PEOPLE).map((person) => (
            <Avatar key={person.id} name={personName(person)} isNamed />
          ))}
          {people.length > PEOPLE && (
            <span title={people.slice(PEOPLE).map(personName).join(', ')} className="inline-flex size-6 items-center justify-center rounded-full bg-gray-100 text-[10px] font-semibold text-gray-700">
              +{people.length - PEOPLE}
            </span>
          )}
        </span>
      </div>
      <ImagesDone work={task} />
      <p className="mt-1.5 truncate text-xs text-gray-600" title={`Updated ${new Date(task.updated_at).toLocaleString()}, created ${new Date(task.created_at).toLocaleString()}`}>
        Changed {formatRelativeTime(task.updated_at)}, created {formatRelativeTime(task.created_at)}
      </p>
    </>
  );
}
