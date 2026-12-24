/** The tasks of one split, under a header that folds them away. */

import { useState } from 'react';
import { ChevronDown, Plus } from '@/components/ui/icons';
import { Button } from '@/components/ui/button';
import { plural } from '@/lib/format';
import { cn } from '@/lib/utils';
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

export default function TableSection({ config, tasks, stats, onCreateTask, canManage, projectId, ...table }: TableSectionProps) {
  const Icon = config.icon;
  const section = config.key ?? 'null';
  const storageKey = `tableExpandedSections-${projectId}`;
  const [isExpanded, setIsExpanded] = useState(() => readExpanded(storageKey, section));
  const isEmpty = tasks.length === 0;
  const isOpen = isExpanded && !isEmpty;
  const contentId = `tasks-${section}`;

  const title = (
    <>
      <span className={cn('rounded-lg p-1.5', config.colors.bg)}>
        <Icon className={cn('h-4 w-4', config.colors.text)} />
      </span>
      <span className="font-semibold text-gray-900">{config.key === null ? 'No split' : config.title}</span>
    </>
  );

  // A split without tasks takes one line, so that the tasks there are stay on the screen.
  if (isEmpty) {
    return (
      <div className="surface flex items-center gap-3 px-5 py-2.5">
        {title}
        <span className="text-sm text-gray-600">No tasks</span>
        {canManage && onCreateTask && (
          <Button variant="ghost" size="sm" className="ml-auto text-emerald-600" onClick={() => onCreateTask(config.key)}>
            <Plus />
            Add a task
          </Button>
        )}
      </div>
    );
  }

  return (
    <section className="surface overflow-hidden">
      <h3>
        <button
          type="button"
          onClick={() => {
            setIsExpanded(!isExpanded);
            writeExpanded(storageKey, section, !isExpanded);
          }}
          aria-expanded={isOpen}
          aria-controls={contentId}
          className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-5 py-3 text-left transition-colors hover:bg-gray-50 focus-visible:-outline-offset-2"
        >
          {title}
          <span className="text-sm font-normal text-gray-600">
            {plural(stats.taskCount, 'task')}, {plural(stats.imageCount, 'image')}, {stats.completionPercentage}% done
          </span>
          <ChevronDown
            className={cn(
              'ml-auto h-5 w-5 text-gray-500 transition-transform duration-200 motion-reduce:transition-none',
              isOpen && 'rotate-180'
            )}
          />
        </button>
      </h3>
      {isOpen && (
        <div id={contentId} className="border-t border-gray-200">
          <TaskTable {...table} tasks={tasks} config={config} canManage={canManage} projectId={projectId} />
        </div>
      )}
    </section>
  );
}
