/** Types of the task tables. */

import type { Task } from '@/lib/api-client';
import type { ColumnConfig, ColumnStats, KanbanTaskWithStats, Split } from '../kanban/types';

export type { ColumnConfig, ColumnStats, KanbanTaskWithStats, Split };

interface TaskActions {
  projectId: string;
  /** Owners and maintainers: assign, change the split, create. */
  canManage: boolean;
  onSplitChange: (taskId: number, split: Split) => Promise<void>;
  onAssigneeChange: (taskId: number, assigneeId: string | null) => Promise<void>;
  onTaskClick: (taskId: number) => void;
  /** Administrators only. */
  onArchiveToggle?: (task: Task) => void;
  onDelete?: (task: Task) => void;
}

export interface TableViewProps extends TaskActions {
  tasks: Task[];
  onCreateTask?: (split: Split) => void;
}

export interface TableSectionProps extends TaskActions {
  config: ColumnConfig;
  tasks: KanbanTaskWithStats[];
  stats: ColumnStats;
  onCreateTask?: (split: Split) => void;
}

export interface TaskTableProps extends TaskActions {
  config: ColumnConfig;
  tasks: KanbanTaskWithStats[];
}
