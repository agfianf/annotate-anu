/** One split on the board, and the place to drop a card into it. */

import type { PointerEvent as ReactPointerEvent } from 'react';
import { statsOf } from '@/components/tasks/task-list';
import type { TaskRowContext } from '@/components/tasks/types';
import { Button } from '@/components/ui/button';
import { Plus } from '@/components/ui/icons';
import { CountBadge } from '@/components/ui/ListGroup';
import { plural } from '@/lib/format';
import { cn } from '@/lib/utils';
import { KanbanTaskCard } from './KanbanTaskCard';
import type { ColumnConfig, KanbanTaskWithStats, Split } from './types';

interface KanbanColumnProps extends TaskRowContext {
  config: ColumnConfig;
  tasks: KanbanTaskWithStats[];
  draggedId: number | null;
  /** A card is over this column. */
  isOver: boolean;
  isFiltered: boolean;
  onGrab: (event: ReactPointerEvent<HTMLElement>, task: KanbanTaskWithStats) => void;
  onCreateTask: (split: Split) => void;
}

export function KanbanColumn({ config, tasks, draggedId, isOver, isFiltered, chosenId, batches, onGrab, onCreateTask, ...actions }: KanbanColumnProps) {
  const Icon = config.icon;
  const stats = statsOf(tasks);
  return (
    <section
      aria-label={config.title}
      data-split={config.key ?? 'null'}
      className={cn('flex min-h-0 snap-start flex-col border-r border-gray-200 transition-colors last:border-r-0', isOver ? 'bg-brand-50 ring-2 ring-inset ring-brand-400' : 'bg-white')}
    >
      <header className="border-b border-gray-200 bg-gray-100 px-3 py-1.5">
        <h2 className="flex items-center gap-2 text-[13px] font-semibold leading-5 text-gray-900">
          <Icon className={cn('size-4 shrink-0', config.iconClassName)} />
          <span className="truncate">{config.title}</span>
          <CountBadge>{stats.taskCount.toLocaleString()}</CountBadge>
        </h2>
        <p className="mt-0.5 flex min-h-4 justify-between gap-2 text-xs tabular-nums text-gray-600">
          {stats.taskCount > 0 && (
            <>
              <span className="truncate">{stats.doneCount.toLocaleString()} of {stats.imageCount.toLocaleString()} images done</span>
              {stats.jobCount !== undefined && <span className="shrink-0">{plural(stats.jobCount, 'job')}</span>}
            </>
          )}
        </p>
      </header>
      {tasks.length > 0 ? (
        <ul aria-label={`Tasks, split: ${config.title}`} className="min-h-0 flex-1 space-y-2 overflow-y-auto p-2">
          {tasks.map((task) => (
            <KanbanTaskCard
              key={task.id}
              {...actions}
              task={task}
              batch={batches.get(task.id)}
              isChosen={task.id === chosenId}
              isDragged={task.id === draggedId}
              onGrab={onGrab}
            />
          ))}
        </ul>
      ) : (
        <div className="flex flex-col items-center gap-2 px-4 py-8 text-center text-[13px] text-gray-600">
          <p>{isFiltered ? 'Nothing here matches the filter' : config.empty}</p>
          {actions.canManage && !isFiltered && (
            <>
              <p className="text-xs">Drag a task here, or add one.</p>
              <Button variant="outline" size="sm" onClick={() => onCreateTask(config.key)}>
                <Plus />
                Add a task
              </Button>
            </>
          )}
        </div>
      )}
    </section>
  );
}
