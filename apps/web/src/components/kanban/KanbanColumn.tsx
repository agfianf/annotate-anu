/** One split on the board, and the place to drop a card into it. */

import type { PointerEvent as ReactPointerEvent } from 'react';
import type { TaskRowContext } from '@/components/tasks/types';
import { Button } from '@/components/ui/button';
import { Plus } from '@/components/ui/icons';
import { Count } from '@/components/ui/ListGroup';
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
  const images = tasks.reduce((sum, task) => sum + task.total_images, 0);
  return (
    <section
      aria-label={config.title}
      data-split={config.key ?? 'null'}
      className={cn('group/column flex min-h-0 snap-start flex-col border-r border-rule transition-colors duration-150 last:border-r-0', isOver ? 'bg-brand-50 ring-2 ring-inset ring-brand-400' : 'bg-white')}
    >
      <header className="flex h-10 shrink-0 items-center gap-2 border-b border-rule bg-band px-4 sm:group-first/column:pl-6">
        <h2 className="flex min-w-0 items-center gap-2">
          <span className="type-column truncate text-gray-600">{config.title}</span>
          <Count>{tasks.length.toLocaleString()}</Count>
        </h2>
        {images > 0 && <span className="type-figure ml-auto shrink-0 text-gray-600">{plural(images, 'image')}</span>}
      </header>
      {tasks.length > 0 ? (
        <ul aria-label={`Tasks, split: ${config.title}`} className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3 sm:group-first/column:pl-6">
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
        <div className="flex flex-col items-center gap-3 px-4 py-8 text-center text-sm text-gray-600">
          <p>{isFiltered ? 'Nothing here matches the filter' : actions.canManage ? 'Drag a task here, or add one.' : config.empty}</p>
          {actions.canManage && !isFiltered && (
            <Button variant="outline" size="sm" onClick={() => onCreateTask(config.key)}>
              <Plus />
              Add a task
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
