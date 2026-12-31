/** Types and splits of the task board, which the task list shares. */

import type { TaskRowContext } from '@/components/tasks/types';
import type { TaskSort } from '@/components/tasks/task-list';
import type { Task } from '@/lib/api-client';

export type Split = Task['split'];

/** The columns of the board, new work first. */
export const SPLIT_ORDER: Split[] = [null, 'train', 'val', 'test'];

export interface KanbanTaskWithStats extends Task {
  /** Unknown until the task's job list has loaded. */
  job_count?: number;
}

export interface ColumnConfig {
  key: Split;
  title: string;
  /** Shown when no task has this split. */
  empty: string;
}

export const COLUMN_CONFIGS: Record<'train' | 'val' | 'test' | 'null', ColumnConfig> = {
  null: { key: null, title: 'No split', empty: 'No tasks without a split' },
  train: { key: 'train', title: 'Train', empty: 'No tasks in Train' },
  val: { key: 'val', title: 'Validation', empty: 'No tasks in Validation' },
  test: { key: 'test', title: 'Test', empty: 'No tasks in Test' },
};

export interface KanbanBoardProps extends TaskRowContext {
  tasks: Task[];
  sort: TaskSort;
  /** Some tasks are left out by a filter, so an empty column says nothing about its split. */
  isFiltered: boolean;
  onCreateTask: (split: Split) => void;
}
