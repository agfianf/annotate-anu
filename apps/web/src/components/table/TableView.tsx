/** The tasks as a list, one group per split. */

import { COLUMN_CONFIGS } from '../kanban/types';
import { groupBySplit, sortTasks, statsOf, type TaskSort } from '../tasks/task-list';
import type { TaskRowContext } from '../tasks/types';
import TableSection from './TableSection';
import type { TableViewProps } from './types';

interface TaskListProps extends TableViewProps, TaskRowContext {
  sort: TaskSort;
  /** Some tasks are left out by a filter, so an empty group says nothing about its split. */
  isFiltered: boolean;
}

const GROUPS = ['train', 'val', 'test', 'null'] as const;

export default function TableView({ tasks, sort, isFiltered, ...section }: TaskListProps) {
  const groups = groupBySplit(sortTasks(tasks, sort));
  return GROUPS.filter((key) => !isFiltered || groups[key].length > 0).map((key) => (
    <TableSection key={key} {...section} config={COLUMN_CONFIGS[key]} tasks={groups[key]} stats={statsOf(groups[key])} />
  ));
}
