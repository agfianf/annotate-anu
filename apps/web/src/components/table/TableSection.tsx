/** The tasks of one split under a strip, which folds them away and names the columns. */

import { useState } from 'react';
import { TASK_COLUMNS } from '@/components/tasks/columns';
import type { TaskRowContext } from '@/components/tasks/types';
import { ChevronDown } from '@/components/ui/icons';
import { Count } from '@/components/ui/ListGroup';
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

export default function TableSection({ config, tasks, isFirst, isOnly, ...table }: TableSectionProps & TaskRowContext) {
  const section = config.key ?? 'null';
  const storageKey = `tableExpandedSections-${table.projectId}`;
  const [isExpanded, setIsExpanded] = useState(() => readExpanded(storageKey, section));

  return (
    <section aria-label={config.title}>
      <div className={cn(TASK_COLUMNS, 'type-column h-10 border-b border-rule bg-band text-gray-600', isOnly && '@max-[760px]:hidden')}>
        {isOnly ? (
          // A title that everything stands under says nothing.
          <span>Task</span>
        ) : (
          <h2 className="h-full min-w-0">
            <button
              type="button"
              aria-expanded={isExpanded}
              onClick={() => {
                setIsExpanded(!isExpanded);
                writeExpanded(storageKey, section, !isExpanded);
              }}
              className="flex h-full items-center gap-2 uppercase hover:text-gray-900 focus-visible:-outline-offset-2"
            >
              <ChevronDown className={cn('size-3.5 transition-transform duration-150 motion-reduce:transition-none', !isExpanded && '-rotate-90')} />
              {config.title}
              <Count>{tasks.length.toLocaleString()}</Count>
            </button>
          </h2>
        )}
        {isFirst && (
          <>
            <span className="@max-[760px]:hidden">Status</span>
            <span className="@max-[760px]:hidden">Images done</span>
          </>
        )}
      </div>
      {(isOnly || isExpanded) && <TaskTable {...table} tasks={tasks} config={config} />}
    </section>
  );
}
