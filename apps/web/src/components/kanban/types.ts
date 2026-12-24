/** Types and splits of the task board, which the task list shares. */

import type { ComponentType } from 'react';
import type { TaskRowContext } from '@/components/tasks/types';
import type { TaskSort } from '@/components/tasks/task-list';
import { FlaskConical, GraduationCap, Inbox, TestTube2 } from '@/components/ui/icons';
import type { Task } from '@/lib/api-client';

export type Split = Task['split'];

/** The columns of the board, new work first. */
export const SPLIT_ORDER: Split[] = [null, 'train', 'val', 'test'];

export interface KanbanTaskWithStats extends Task {
  /** Unknown until the task's job list has loaded. */
  job_count?: number;
}

export interface ColumnStats {
  taskCount: number;
  /** Unknown until every job list has loaded. */
  jobCount?: number;
  imageCount: number;
  doneCount: number;
}

export interface ColumnConfig {
  key: Split;
  title: string;
  /** Shown when no task has this split. */
  empty: string;
  icon: ComponentType<{ className?: string }>;
  iconClassName: string;
}

export const COLUMN_CONFIGS: Record<'train' | 'val' | 'test' | 'null', ColumnConfig> = {
  null: { key: null, title: 'No split', empty: 'No tasks without a split', icon: Inbox, iconClassName: 'text-gray-600' },
  train: { key: 'train', title: 'Train', empty: 'No tasks in Train', icon: GraduationCap, iconClassName: 'text-brand-600' },
  val: { key: 'val', title: 'Validation', empty: 'No tasks in Validation', icon: FlaskConical, iconClassName: 'text-orange-700' },
  test: { key: 'test', title: 'Test', empty: 'No tasks in Test', icon: TestTube2, iconClassName: 'text-purple-700' },
};

export interface KanbanBoardProps extends TaskRowContext {
  tasks: Task[];
  sort: TaskSort;
  /** Some tasks are left out by a filter, so an empty column says nothing about its split. */
  isFiltered: boolean;
  onCreateTask: (split: Split) => void;
}
