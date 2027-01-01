/** Types of the task tables. */

import type { Task } from '@/lib/api-client';
import type { ColumnConfig, KanbanTaskWithStats, Split } from '../kanban/types';

export type { ColumnConfig, KanbanTaskWithStats, Split };

interface TaskActions {
  projectId: string;
  /** Owners and maintainers: assign, change the split, create. */
  canManage: boolean;
  onSplitChange: (taskId: number, split: Split) => Promise<void>;
  onAssigneeChange: (taskId: number, assigneeId: string | null) => Promise<void>;
  /** Who may annotate. */
  onSimplify?: (task: Task) => void;
  /** Administrators only. */
  onArchiveToggle?: (task: Task) => void;
  onDelete?: (task: Task) => void;
}

export interface TableViewProps extends TaskActions {
  tasks: Task[];
}

export interface TableSectionProps extends TaskActions {
  config: ColumnConfig;
  tasks: KanbanTaskWithStats[];
  /** The strip on top of the list names the columns. */
  isFirst: boolean;
  /** There is no other group, so this one needs no title. */
  isOnly: boolean;
}

export interface TaskTableProps extends TaskActions {
  config: ColumnConfig;
  tasks: KanbanTaskWithStats[];
}
