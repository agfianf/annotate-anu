/** The tasks of one split, under a title that folds them away. */

import { useState } from 'react';
import type { TaskRowContext } from '@/components/tasks/types';
import { ChevronDown } from '@/components/ui/icons';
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

export default function TableSection({ config, tasks, isOnly, ...table }: TableSectionProps & TaskRowContext) {
  const section = config.key ?? 'null';
  const storageKey = `tableExpandedSections-${table.projectId}`;
  const [isExpanded, setIsExpanded] = useState(() => readExpanded(storageKey, section));

  // A title that everything stands under says nothing.
  if (isOnly) return <TaskTable {...table} tasks={tasks} config={config} />;

  return (
    <section aria-label={config.title} className="not-first:mt-5">
      <h2 className="mb-1.5">
        <button
          type="button"
          aria-expanded={isExpanded}
          onClick={() => {
            setIsExpanded(!isExpanded);
            writeExpanded(storageKey, section, !isExpanded);
          }}
          className="-ml-1.5 flex h-8 items-center gap-1.5 rounded-md px-1.5 text-[13px] font-semibold text-gray-900 hover:bg-tint/5"
        >
          <ChevronDown className={cn('size-3.5 text-gray-600 transition-transform duration-150 motion-reduce:transition-none', !isExpanded && '-rotate-90')} />
          {config.title}
          <span className="ml-1 font-normal tabular-nums text-gray-600">{plural(tasks.length, 'task')}</span>
        </button>
      </h2>
      {isExpanded && <TaskTable {...table} tasks={tasks} config={config} />}
    </section>
  );
}
