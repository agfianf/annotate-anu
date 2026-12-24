/**
 * Multi-select dropdown for filtering by multiple tasks
 */

import { useState, useRef, useEffect } from 'react';
import { Check, ChevronDown, X } from '@/components/ui/icons';

interface Task {
  id: number;
  name: string;
}

interface MultiTaskSelectProps {
  tasks: Task[];
  selectedTaskIds: number[];
  onChange: (taskIds: number[]) => void;
  placeholder?: string;
}

export function MultiTaskSelect({
  tasks,
  selectedTaskIds,
  onChange,
  placeholder = 'All tasks',
}: MultiTaskSelectProps) {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  // Close on a click outside and on Escape.
  useEffect(() => {
    if (!isOpen) return;
    function handleClickOutside(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      setIsOpen(false);
      containerRef.current?.querySelector('button')?.focus();
    }

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  const handleToggleTask = (taskId: number) => {
    if (selectedTaskIds.includes(taskId)) {
      onChange(selectedTaskIds.filter((id) => id !== taskId));
    } else {
      onChange([...selectedTaskIds, taskId]);
    }
  };

  const handleClearAll = () => {
    onChange([]);
    setIsOpen(false);
  };

  const getDisplayText = () => {
    if (selectedTaskIds.length === 0) return placeholder;
    if (selectedTaskIds.length === 1) {
      const task = tasks.find((t) => t.id === selectedTaskIds[0]);
      return task?.name || '1 task';
    }
    return `${selectedTaskIds.length} tasks`;
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        aria-expanded={isOpen}
        aria-label={`Tasks: ${getDisplayText()}`}
        className="field relative text-sm flex w-auto max-w-48 items-center pr-8 text-left"
      >
        <span className="truncate">{getDisplayText()}</span>
        <ChevronDown
          className={`absolute right-2 w-4 h-4 text-gray-400 transition-transform ${
            isOpen ? 'rotate-180' : ''
          }`}
        />
      </button>

      {isOpen && (
        <div className="absolute top-full mt-1 left-0 bg-white rounded-lg shadow-lg border border-gray-200 z-50 min-w-[220px] py-1 max-h-64 overflow-y-auto">
          {/* All Tasks option */}
          <button
            type="button"
            onClick={handleClearAll}
            className={`w-full px-3 py-2 text-left text-sm hover:bg-gray-50 flex items-center gap-2 ${
              selectedTaskIds.length === 0 ? 'text-brand-600 font-medium' : 'text-gray-700'
            }`}
          >
            <div
              className={`w-4 h-4 rounded border flex items-center justify-center ${
                selectedTaskIds.length === 0
                  ? 'bg-brand-500 border-brand-500'
                  : 'border-gray-300 dark:border-control!'
              }`}
            >
              {selectedTaskIds.length === 0 && <Check className="w-3 h-3 text-white" />}
            </div>
            {placeholder}
          </button>

          {tasks.length > 0 && <hr className="my-1 border-gray-100" />}

          {/* Task list */}
          {tasks.map((task) => (
            <button
              key={task.id}
              type="button"
              role="checkbox"
              aria-checked={selectedTaskIds.includes(task.id)}
              onClick={() => handleToggleTask(task.id)}
              className="w-full px-3 py-2 text-left text-sm hover:bg-gray-50 flex items-center gap-2 text-gray-700"
            >
              <div
                className={`w-4 h-4 rounded border flex items-center justify-center transition-colors ${
                  selectedTaskIds.includes(task.id)
                    ? 'bg-brand-500 border-brand-500'
                    : 'border-gray-300 dark:border-control!'
                }`}
              >
                {selectedTaskIds.includes(task.id) && <Check className="w-3 h-3 text-white" />}
              </div>
              <span className="truncate">{task.name}</span>
            </button>
          ))}

          {tasks.length === 0 && (
            <div className="px-3 py-2 text-sm text-gray-600">This project has no tasks</div>
          )}

          {/* Clear selection footer */}
          {selectedTaskIds.length > 0 && (
            <>
              <hr className="my-1 border-gray-100" />
              <button
                type="button"
                onClick={handleClearAll}
                className="w-full px-3 py-2 text-left text-sm text-gray-500 hover:text-gray-700 hover:bg-gray-50 flex items-center gap-2"
              >
                <X className="w-4 h-4" />
                Clear selection
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
