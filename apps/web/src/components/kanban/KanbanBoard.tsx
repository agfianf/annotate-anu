/**
 * KanbanBoard Component
 * Main 4-column Kanban board for task classification
 * Optimized to avoid re-renders during drag
 */

import { useRef, useState, useCallback, useEffect } from 'react';
import toast from 'react-hot-toast';
import { useKanbanStats, type SortField, type SortOrder } from './useKanbanStats';
import { KanbanColumn } from './KanbanColumn';
import { DragOverlay, type DragOverlayHandle } from './DragOverlay';
import { KanbanSortControls } from './KanbanSortControls';
import { SPLIT_ORDER, getColumnConfig, type Split, type KanbanBoardProps, type KanbanTaskWithStats, type ColumnConfig } from './types';

export function KanbanBoard({
  tasks,
  canManage,
  onSplitChange,
  onTaskClick,
  onCreateTask,
}: KanbanBoardProps) {
  const [isDragging, setIsDragging] = useState(false);
  const [draggingTaskId, setDraggingTaskId] = useState<number | null>(null);

  // Sorting state with localStorage persistence
  const [sortField, setSortField] = useState<SortField>(() => {
    try {
      const stored = localStorage.getItem('kanban-sort-field');
      return (stored === 'updated_at' ? 'updated_at' : 'created_at') as SortField;
    } catch {
      return 'created_at';
    }
  });

  const [sortOrder, setSortOrder] = useState<SortOrder>(() => {
    try {
      const stored = localStorage.getItem('kanban-sort-order');
      return (stored === 'asc' ? 'asc' : 'desc') as SortOrder;
    } catch {
      return 'desc';
    }
  });

  // Persist sorting preferences to localStorage
  useEffect(() => {
    try {
      localStorage.setItem('kanban-sort-field', sortField);
    } catch {
      // Ignore localStorage errors
    }
  }, [sortField]);

  useEffect(() => {
    try {
      localStorage.setItem('kanban-sort-order', sortOrder);
    } catch {
      // Ignore localStorage errors
    }
  }, [sortOrder]);

  const dragOverlayRef = useRef<DragOverlayHandle>(null);
  const boardRef = useRef<HTMLDivElement>(null);
  const columnRefs = useRef<Record<string, HTMLDivElement | null>>({
    null: null,
    train: null,
    val: null,
    test: null,
  });

  const { tasksBySplit, columnStats } = useKanbanStats(tasks, sortField, sortOrder);

  // Use ref to avoid re-creating callback on every render
  const handleDragStart = useCallback((taskId: number, task: KanbanTaskWithStats, config: ColumnConfig, x: number, y: number) => {
    setIsDragging(true);
    setDraggingTaskId(taskId);
    dragOverlayRef.current?.show(task, config, x, y);
  }, []);

  // This is called frequently - uses ref, no state updates
  const handleDragMove = useCallback((x: number, y: number) => {
    dragOverlayRef.current?.updatePosition(x, y);
  }, []);

  const handleDragEnd = useCallback(
    async (taskId: number, targetSplit: Split | undefined) => {
      setIsDragging(false);
      setDraggingTaskId(null);
      dragOverlayRef.current?.hide();

      if (targetSplit === undefined || !canManage) {
        return;
      }

      const task = tasks.find((t) => t.id === taskId);
      if (!task) return;

      if (task.split === targetSplit) {
        return;
      }

      try {
        await onSplitChange(taskId, targetSplit);
      } catch (err) {
        console.error('Failed to update task split:', err);
        toast.error('Failed to move task');
      }
    },
    [tasks, onSplitChange, canManage]
  );

  return (
    <>
      {/* Sort Controls */}
      <div className="flex justify-end mb-3">
        <KanbanSortControls
          sortField={sortField}
          sortOrder={sortOrder}
          onSortFieldChange={setSortField}
          onSortOrderChange={setSortOrder}
        />
      </div>

      {/* Kanban Board */}
      <div ref={boardRef} className="grid min-h-[500px] auto-cols-[minmax(15rem,1fr)] grid-flow-col gap-4 overflow-x-auto pb-2">
        {SPLIT_ORDER.map((split, index) => {
          const config = getColumnConfig(split);
          const key = split === null ? 'null' : split;

          return (
            <KanbanColumn
              key={key}
              config={config}
              tasks={tasksBySplit[key]}
              stats={columnStats[key]}
              onTaskClick={onTaskClick}
              isDragging={isDragging}
              draggingTaskId={draggingTaskId}
              columnIndex={index}
              columnRefs={columnRefs}
              onDragStart={handleDragStart}
              onDragMove={handleDragMove}
              onDragEnd={handleDragEnd}
              onCreateTask={onCreateTask}
              canCreate={canManage}
            />
          );
        })}
      </div>
      <DragOverlay ref={dragOverlayRef} />
    </>
  );
}
