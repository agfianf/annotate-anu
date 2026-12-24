/** The tasks of one split, under a header that folds them away. */

import { useState } from 'react';
import type { TaskRowContext } from '@/components/tasks/types';
import { Button } from '@/components/ui/button';
import { Plus } from '@/components/ui/icons';
import { ListGroup } from '@/components/ui/ListGroup';
import TaskTable from './TaskTable';
import type { TableSectionProps } from './types';

function readExpanded(storageKey: string, section: string): boolean {
  try {
    return JSON.parse(localStorage.getItem(storageKey) ?? '{}')[section] !== false;
  } catch {
    return true;
  }
}

function writeExpanded(storageKey: string, section: string, isExpanded: boolean) {
  try {
    const stored = JSON.parse(localStorage.getItem(storageKey) ?? '{}');
    localStorage.setItem(storageKey, JSON.stringify({ ...stored, [section]: isExpanded }));
  } catch {
    // Private mode or a full store: the section just opens expanded next time.
  }
}

export default function TableSection({ config, tasks, stats, onCreateTask, ...table }: TableSectionProps & TaskRowContext) {
  const Icon = config.icon;
  const section = config.key ?? 'null';
  const storageKey = `tableExpandedSections-${table.projectId}`;
  const [isExpanded, setIsExpanded] = useState(() => readExpanded(storageKey, section));

  // A split without tasks takes one line, so that the tasks there are stay on the screen.
  if (tasks.length === 0) {
    return (
      <div className="flex h-11 items-center gap-2 border-b border-gray-200 bg-white pl-4 pr-2 text-[13px] text-gray-600">
        <Icon className="size-4 shrink-0" />
        {config.empty}
        {table.canManage && onCreateTask && (
          <Button variant="ghost" size="sm" className="ml-auto h-8 text-[13px] text-brand-700" onClick={() => onCreateTask(config.key)}>
            <Plus />
            Add a task
          </Button>
        )}
      </div>
    );
  }

  return (
    <ListGroup
      title={config.title}
      count={stats.taskCount}
      icon={Icon}
      iconClassName={config.iconClassName}
      note={`${stats.doneCount.toLocaleString()} of ${stats.imageCount.toLocaleString()} images done`}
      isOpen={isExpanded}
      onToggle={() => {
        setIsExpanded(!isExpanded);
        writeExpanded(storageKey, section, !isExpanded);
      }}
    >
      <TaskTable {...table} tasks={tasks} config={config} />
    </ListGroup>
  );
}
