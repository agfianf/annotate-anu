import { useRef, useState } from 'react';
import { Floating } from '@/components/ui/Floating';
import { ChevronDown } from '@/components/ui/icons';
import { OptionList } from '@/components/ui/OptionList';
import { triggerClass } from '@/components/ui/dropdown-class';
import { LONG_LIST } from '@/lib/options';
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
  const close = () => setAnchor(null);
  const count = selectedTaskIds.length;
  const words = count === 0 ? 'All tasks' : count === 1 ? (tasks.find(({ id }) => id === selectedTaskIds[0])?.name ?? '1 task') : `${count} tasks`;
  const toggle = (value: string) => {
    const id = Number(value);
    onChange(selectedTaskIds.includes(id) ? selectedTaskIds.filter((other) => other !== id) : [...selectedTaskIds, id]);
  };
  return (
    <>
      <button
        ref={button}
        type="button"
        onClick={() => setAnchor(anchor ? null : button.current)}
        aria-haspopup="listbox"
        aria-expanded={anchor !== null}
        aria-label={`Tasks: ${words}`}
        className={cn(triggerClass({ isOpen: anchor !== null, isOn: count > 0 }), 'max-w-48')}
      >
        <span className="min-w-0 flex-1 truncate">{words}</span>
        <ChevronDown className="size-3.5 shrink-0 text-gray-600" />
      </button>
      {anchor && (
        <Floating anchor={anchor} onClose={close} className="w-64">
          <OptionList
            label="Tasks"
            search={tasks.length >= LONG_LIST ? 'Find a task' : undefined}
            options={tasks.map(({ id, name }) => ({ value: String(id), name }))}
            chosen={selectedTaskIds.map(String)}
            onChoose={toggle}
            onClose={close}
            empty="This project has no tasks"
            footer={
              count > 0 && (
                <button type="button" onClick={() => onChange([])} className="h-9 w-full px-3 text-left text-sm font-medium text-brand-700 hover:bg-band focus-visible:-outline-offset-2">
                  Show all tasks
                </button>
              )
            }
          />
        </Floating>
      )}
    </>
  );
}
