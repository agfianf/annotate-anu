import { useRef, useState } from 'react';
import { Check, ChevronDown } from '@/components/ui/icons';
import { usePopover } from '@/hooks/usePopover';
import { cn } from '@/lib/utils';

interface Task {
  id: number;
  name: string;
}

interface MultiTaskSelectProps {
  tasks: Task[];
  selectedTaskIds: number[];
  onChange: (taskIds: number[]) => void;
}

/** Limits the gallery to some tasks. */
export function MultiTaskSelect({ tasks, selectedTaskIds, onChange }: MultiTaskSelectProps) {
  const button = useRef<HTMLButtonElement>(null);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const count = selectedTaskIds.length;
  const words = count === 0 ? 'All tasks' : count === 1 ? (tasks.find(({ id }) => id === selectedTaskIds[0])?.name ?? '1 task') : `${count} tasks`;
  return (
    <span className="relative">
      <button
        ref={button}
        type="button"
        onClick={() => setAnchor(anchor ? null : button.current)}
        aria-haspopup="dialog"
        aria-expanded={anchor !== null}
        aria-label={`Tasks: ${words}`}
        className={cn('relative flex h-9 max-w-48 items-center rounded-xs border bg-white pl-3 pr-8 text-sm transition-colors hover:border-brand-300', count > 0 ? 'border-brand-600 text-brand-700' : 'border-(--control-line) text-gray-900')}
      >
        <span className="truncate">{words}</span>
        <ChevronDown className="absolute right-2.5 size-3.5 text-gray-600" />
      </button>
      {anchor && <TaskList anchor={anchor} onClose={() => setAnchor(null)} tasks={tasks} selectedTaskIds={selectedTaskIds} onChange={onChange} />}
    </span>
  );
}

function TaskList({ anchor, onClose, tasks, selectedTaskIds, onChange }: MultiTaskSelectProps & { anchor: HTMLElement; onClose: () => void }) {
  const element = usePopover(onClose, anchor);
  return (
    <div ref={element} role="dialog" aria-label="Tasks" className="absolute left-0 top-full z-50 mt-1.5 max-h-72 w-64 overflow-y-auto rounded-xs border border-rule bg-white py-1 shadow-xl">
      {tasks.length === 0 && <p className="px-3 py-2 text-sm text-gray-600">This project has no tasks</p>}
      {tasks.map(({ id, name }) => {
        const isChosen = selectedTaskIds.includes(id);
        return (
          <button
            key={id}
            type="button"
            role="checkbox"
            aria-checked={isChosen}
            onClick={() => onChange(isChosen ? selectedTaskIds.filter((other) => other !== id) : [...selectedTaskIds, id])}
            className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm text-gray-900 hover:bg-band focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-600"
          >
            <span className={cn('grid size-4 shrink-0 place-items-center rounded-xs border', isChosen ? 'border-brand-500 bg-brand-500 text-white' : 'border-(--control-line)')}>{isChosen && <Check className="size-3" />}</span>
            <span className="truncate">{name}</span>
          </button>
        );
      })}
      {selectedTaskIds.length > 0 && (
        <button type="button" onClick={() => onChange([])} className="mt-1 w-full border-t border-rule px-3 py-2 text-left text-sm font-medium text-brand-700 hover:bg-band">
          Show all tasks
        </button>
      )}
    </div>
  );
}
