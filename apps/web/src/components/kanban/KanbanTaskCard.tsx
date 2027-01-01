/** One task on the board: click for its jobs, drag it to another split. */

import { memo, type PointerEvent as ReactPointerEvent } from 'react';
import { ArchivedTag } from '@/components/tasks/ArchivedTag';
import { ImagesDone } from '@/components/tasks/ImagesDone';
import { peopleOf, personName } from '@/components/tasks/task-list';
import { TaskMenu } from '@/components/tasks/TaskMenu';
import { TaskName } from '@/components/tasks/TaskName';
import { TaskPictures } from '@/components/tasks/TaskPictures';
import type { TaskActions } from '@/components/tasks/types';
import { Avatar } from '@/components/ui/Avatar';
import { buttonVariants } from '@/components/ui/button-variants';
import { GripVertical } from '@/components/ui/icons';
import { StatusDot } from '@/components/ui/StatusDot';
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
  onSplitChange,
  onSimplify,
  onArchiveToggle,
  onDelete,
  onGrab,
}: KanbanTaskCardProps) {
  return (
    <li
      onPointerDown={canManage ? (event) => onGrab(event, task) : undefined}
      className={cn(
        'group relative rounded-xs border p-3 outline-2 outline-transparent transition-colors duration-150 has-[a[data-task]:focus-visible]:outline-brand-600',
        isChosen ? 'border-brand-500 bg-brand-50' : 'border-rule bg-white hover:border-brand-300',
        isDragged && 'border-dashed opacity-40'
      )}
    >
      {batch && task.total_images > 0 && <TaskPictures taskId={task.id} batch={batch} count={3} className={cn('h-12 w-auto flex-1', task.is_archived && 'opacity-60')} />}
      <div className="mt-1.5 flex items-center gap-1 first:mt-0">
        <TaskName task={task} projectId={projectId} isChosen={isChosen} />
        {task.is_archived && <ArchivedTag />}
        <span className="relative z-[2] -mr-2 ml-auto flex shrink-0 items-center">
          {canManage && (
            // On a touch screen a card moves by its handle, so that a finger on the rest of it scrolls. A mouse can take it anywhere.
            <span data-grip aria-hidden="true" title="Drag to another split" className="cursor-grab touch-none py-1 text-gray-400 pointer-fine:opacity-0 pointer-fine:group-hover:opacity-100">
              <GripVertical className="size-4" />
            </span>
          )}
          <TaskMenu task={task} onDetails={onChoose} canManage={canManage} onSplitChange={onSplitChange} onSimplify={onSimplify} onArchiveToggle={onArchiveToggle} onDelete={onDelete} />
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
      <p className="truncate text-xs text-gray-600">
        {task.job_count === undefined ? '… jobs' : plural(task.job_count, 'job')}, updated {formatRelativeTime(task.updated_at)}
      </p>
      <div className="mb-2.5 mt-2 flex h-6 items-center gap-1.5">
        <StatusDot status={task.status} />
        <span className="ml-auto flex shrink-0 items-center gap-0.5">
          {people.slice(0, PEOPLE).map((person) => (
            <Avatar key={person.id} name={personName(person)} isNamed />
          ))}
          {people.length > PEOPLE && (
            <span title={people.slice(PEOPLE).map(personName).join(', ')} className="type-figure ml-0.5 text-gray-600">
              +{people.length - PEOPLE}
            </span>
          )}
        </span>
      </div>
      <div className="flex items-end gap-4">
        <div className="min-w-0 flex-1">
          <ImagesDone work={task} />
        </div>
        {/* A press on it reaches the link that covers the card */}
        <span aria-hidden="true" className={cn(buttonVariants({ variant: 'open' }), 'group-hover:bg-brand-50')}>
          Open
        </span>
      </div>
    </>
  );
}
